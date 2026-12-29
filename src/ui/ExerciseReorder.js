import { triggerHaptic } from './Haptics.js';
import { dismissNotice } from './Notices.js';

function capturePositions(cards) {
    if (globalThis.matchMedia?.('(prefers-reduced-motion: reduce)').matches) return () => {};
    // Measure the visible surface, including any horizontal swipe or drag offset.
    const positions = new Map(Array.from(cards.querySelectorAll('.card-wrapper'), card =>
        [card.id, (card.querySelector('.card') || card).getBoundingClientRect()]));
    // Keep an armed swipe at its release point while local storage commits.
    const swiped = cards.querySelector('.dragging > .card');
    const hold = swiped?.animate?.([{transform:swiped.style.transform}], {duration:0, fill:'forwards'});
    return (saved = true) => {
        hold?.cancel();
        if (!saved || globalThis.matchMedia?.('(prefers-reduced-motion: reduce)').matches) return;
        const offsets = Array.from(cards.querySelectorAll('.card-wrapper'), card => {
            const from = positions.get(card.id), to = card.getBoundingClientRect();
            return [card, from?.left - to.left, from?.top - to.top];
        });
        for (const [card, x, y] of offsets) if (x || y) card.animate?.([
            { transform: `translate(${x}px,${y}px)` }, { transform: 'none' }
        ], {id:'exercise-move', duration:240, easing:'cubic-bezier(.18,.8,.24,1)'});
    };
}

// Buttons and keyboard shortcuts must agree on which positions are available.
export function moveDestination(engine, day, slot, direction) {
    const order = engine.getExerciseOrder(day);
    const locked = value => engine.state.done[day]?.[`ex-${day}-${value}`] || engine.isSkipped(day, value);
    if (locked(slot)) return -1;
    for (let i = order.indexOf(slot) + direction; i >= 0 && i < order.length; i += direction) {
        if (!locked(order[i])) return i;
    }
    return -1;
}

export class ExerciseReorder {
    constructor(cards, engine, feedback) {
        this.cards = cards;
        this.engine = engine;
        this.feedback = feedback;
        cards.addEventListener('click', event => {
            if (!this.suppressClick) return;
            this.suppressClick = false;
            event.preventDefault();
            event.stopImmediatePropagation();
        }, true);
        cards.addEventListener('click', async event => {
            const handle = event.target.closest('.reorder-handle');
            if (handle) {
                const options = handle.closest('.card-wrapper').querySelector('.reorder-options');
                cards.querySelectorAll('.reorder-options').forEach(other => { if (other !== options) other.hidden = true; });
                cards.querySelectorAll('.reorder-handle').forEach(other => { if (other !== handle) other.setAttribute('aria-expanded', 'false'); });
                options.hidden = !options.hidden;
                handle.setAttribute('aria-expanded', String(!options.hidden));
                if (!options.hidden) {
                    if (event.detail === 0) options.querySelector('button:not([disabled]):not([hidden])')?.focus({preventScroll:true});
                    options.scrollIntoView({block:'nearest'});
                }
            }
            const skip = event.target.closest('[data-skip]');
            if (skip) {
                const slot = Number(skip.closest('.card-wrapper').dataset.idx);
                const day = engine.state.day;
                const animate = capturePositions(cards);
                const saved = await engine.toggleSkip(day, slot);
                animate(saved);
                feedback(saved ? (engine.isSkipped(day,slot) ? 'Skipped today. Swipe left to restore.' : 'Exercise restored') : 'Only unstarted exercises can be skipped', saved ? 'success' : 'info');
                cards.querySelector(`#ex-${day}-${slot} .reorder-handle`)?.focus({preventScroll:true});
                return;
            }
            const busy = event.target.closest('[data-busy]');
            if (busy) {
                const day = engine.state.day;
                const slot = Number(busy.closest('.card-wrapper').dataset.idx);
                const position = engine.getExerciseOrder(day).indexOf(slot);
                const animate = capturePositions(cards);
                const saved = await engine.reorderExercise(day, slot, 'busy');
                animate(saved);
                if (saved && event.detail) triggerHaptic('light');
                feedback(saved ? engine.state.orderNotice : 'No later unstarted exercise available', saved ? 'success' : 'info');
                if (saved) cards.querySelector(`#ex-${day}-${engine.getExerciseOrder(day)[position]} .reorder-handle`)?.focus({ preventScroll: true });
                return;
            }
            const button = event.target.closest('[data-move]');
            if (button) await this.move(button.closest('.card-wrapper'), Number(button.dataset.move));
            if (event.target.closest('.undo-order-btn')) {
                const animate = capturePositions(cards);
                const saved = await engine.undoExerciseOrder();
                animate(saved);
                feedback(saved ? 'Exercise order restored' : 'Order cannot be restored after new checks or sets', saved ? 'success' : 'info');
            }
        });
        cards.addEventListener('keydown', event => {
            const handle = event.target.closest('.reorder-handle');
            if (event.key === 'Escape' && !event.target.closest('dialog')) {
                this.cancel();
                event.target.closest('.reorder-options')?.closest('.card-wrapper').querySelector('.reorder-handle')?.focus({preventScroll:true});
                cards.querySelectorAll('.reorder-options').forEach(options => { options.hidden = true; });
                cards.querySelectorAll('.reorder-handle').forEach(button => button.setAttribute('aria-expanded', 'false'));
            }
            if (handle && ['ArrowUp', 'ArrowDown'].includes(event.key)) {
                event.preventDefault();
                this.move(handle.closest('.card-wrapper'), event.key === 'ArrowUp' ? -1 : 1);
            }
        });
        cards.addEventListener('pointerdown', event => {
            const surface = event.target.closest('.card');
            const card = surface?.closest('.card-wrapper');
            const control = event.target.closest('input, textarea, select, a, button, summary, [contenteditable], .reorder-options');
            if (!card || (control && !control.matches('.ex-info, .reorder-handle')) || event.button !== 0 || event.isPrimary === false || this.engine.pending) return;
            if (card.classList.contains('done') || card.classList.contains('is-skipped') || engine.isDaySealed?.(engine.state.day)) return;
            this.cancel();
            this.suppressClick = false;
            this.drag = { card, handle: surface, day: engine.state.day, cycle: engine.cycleId, slot: Number(card.dataset.idx), pointer: event.pointerId, startX: event.clientX, start: event.clientY, y: event.clientY, active: false };
            this.timer = setTimeout(() => {
                if (!this.drag) return;
                cards.dispatchEvent(new CustomEvent('exercise:reorder_started'));
                this.drag.active = true;
                surface.setPointerCapture(event.pointerId);
                triggerHaptic('impact');
                this.drag.surface = surface;
                this.drag.transition = this.drag.surface.style.transition;
                this.drag.surface.style.transition = 'none';
                this.drag.previews = new Map();
                this.drag.rows = [...cards.querySelectorAll('.card-wrapper')];
                this.drag.origin = card.getBoundingClientRect().top;
                cards.querySelectorAll('.reorder-options').forEach(options => { options.hidden = true; });
                cards.querySelectorAll('.reorder-handle').forEach(button => button.setAttribute('aria-expanded', 'false'));
                card.classList.add('is-reordering');
                this.feedback('Drag to reorder. Release to place the exercise.', 'drag');
                this.frame = requestAnimationFrame(() => this.tick());
            }, 350);
        });
        cards.addEventListener('pointermove', event => {
            if (!this.drag || this.drag.pointer !== event.pointerId) return;
            this.drag.y = event.clientY;
            if (!this.drag.active && (Math.abs(this.drag.y - this.drag.start) > 10 || Math.abs(event.clientX - this.drag.startX) > 10)) this.cancel();
            else if (this.drag.active) event.preventDefault();
        });
        // Keep native scrolling before pickup; a held touch owns movement afterward.
        cards.addEventListener('touchmove', event => {
            if (this.drag?.active && event.cancelable) event.preventDefault();
        }, { passive: false });
        cards.addEventListener('contextmenu', event => {
            if (this.drag) event.preventDefault();
        });
        cards.addEventListener('pointerup', async event => {
            const drag = this.drag;
            if (!drag || drag.pointer !== event.pointerId) return;
            if (!drag.active) return this.cancel();
            const destination = this.getDestination(event.clientY, drag.rows);
            dismissNotice('drag');
            const animate = capturePositions(cards);
            // Hold the preview in place until the engine replaces the DOM or rejects the drop.
            this.drag = null;
            cancelAnimationFrame(this.frame);
            if (drag.handle.hasPointerCapture(drag.pointer)) drag.handle.releasePointerCapture(drag.pointer);
            this.suppressClick = true;
            setTimeout(() => { this.suppressClick = false; }, 400);
            try {
                if (engine.state.day === drag.day && engine.cycleId === drag.cycle) {
                    await this.save(drag.day, drag.slot, destination, animate);
                }
            } finally {
                if (drag.card.isConnected && !this.drag) this.clearPreview(drag);
            }
        });
        cards.addEventListener('pointercancel', () => this.cancel());
        cards.addEventListener('lostpointercapture', event => {
            if (event.target === this.drag?.handle && event.pointerId === this.drag.pointer) this.cancel();
        });
        cards.addEventListener('exercise:gesture_cancel', () => this.cancel());
        window.addEventListener('engine:state_updated', () => this.cancel());
        window.addEventListener('blur', () => this.cancel());
    }

    getDestination(y, rows) {
        const index = rows.findIndex(row => y < row.getBoundingClientRect().bottom);
        return index < 0 ? rows.length - 1 : index;
    }

    tick() {
        const drag = this.drag;
        if (!drag?.active) return;
        // Measure the stationary wrappers, never the moving cards inside them.
        const destination = this.getDestination(drag.y, drag.rows);
        const app = document.getElementById('app');
        const bounds = app.getBoundingClientRect();
        const origin = drag.card.getBoundingClientRect().top;
        if (destination !== drag.previewAt) this.preview(destination, drag.rows.map(row => row.getBoundingClientRect()));
        drag.surface.style.transform = `translateY(${drag.y - drag.start + drag.origin - origin}px)`;
        if (drag.y < bounds.top + 80) app.scrollTop -= 9;
        else if (drag.y > bounds.bottom - 110) app.scrollTop += 9;
        this.frame = requestAnimationFrame(() => this.tick());
    }

    preview(destination, rects) {
        const drag = this.drag;
        drag.previewAt = destination;
        if (!drag.previews.has(destination)) {
            const result = this.engine.previewExerciseOrder(drag.day, drag.slot, destination);
            drag.previews.set(destination, result?.next);
        }
        const order = drag.previews.get(destination);
        const slots = drag.rows.map(row => Number(row.dataset.idx));
        const position = (order || slots).indexOf(drag.slot);
        if (position !== (drag.position ?? slots.indexOf(drag.slot))) triggerHaptic('selection');
        drag.position = position;
        const gap = rects.length > 1 ? rects[1].top - rects[0].bottom : 0;
        let top = rects[0].top;
        // Preserve the actual heights of wrapped exercise names when opening the gap.
        (order || slots).forEach((slot, position) => {
            const index = slots.indexOf(slot);
            const row = drag.rows[index];
            const target = drag.rows[position];
            const marker = !!order && slot === drag.slot;
            target.classList.toggle('reorder-target', marker);
            if (marker) {
                target.style.setProperty('--drop-y', `${top - rects[position].top}px`);
                target.style.setProperty('--drop-height', `${rects[index].height}px`);
            }
            if (row !== drag.card) row.querySelector('.card').style.transform = `translateY(${top - rects[index].top}px)`;
            top += rects[index].height + gap;
        });
    }

    clearPreview(drag) {
        drag.surface.style.transition = drag.transition;
        for (const row of drag.rows) {
            row.classList.remove('is-reordering', 'reorder-target');
            row.style.removeProperty('--drop-y');
            row.style.removeProperty('--drop-height');
            row.querySelector('.card').style.transform = '';
        }
    }

    cancel() {
        clearTimeout(this.timer);
        cancelAnimationFrame(this.frame);
        const drag = this.drag;
        this.drag = null;
        if (drag?.active) dismissNotice('drag');
        if (drag?.surface) this.clearPreview(drag);
        if (drag?.active && drag.handle.hasPointerCapture(drag.pointer)) drag.handle.releasePointerCapture(drag.pointer);
    }

    async move(card, direction) {
        const day = this.engine.state.day, slot = Number(card.dataset.idx);
        const destination = moveDestination(this.engine, day, slot, direction);
        if (destination !== -1) await this.save(day, slot, destination);
    }

    async save(day, slot, destination, animate = capturePositions(this.cards)) {
        const saved = await this.engine.reorderExercise(day, slot, destination);
        animate(saved);
        if (saved) triggerHaptic('light');
        this.feedback(saved ? this.engine.state.orderNotice : 'Choose another unfinished position', saved ? 'success' : 'info');
        this.cards.querySelector(`#ex-${day}-${slot} .reorder-handle`)?.focus({ preventScroll: true });
    }
}
