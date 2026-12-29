// A pull must start at the top of every scroll container up to the sheet.
function atTop(target, sheet) {
    for (let node = target; node && node !== sheet; node = node.parentElement) {
        if (node.scrollTop > 0) return false;
    }
    return sheet.scrollTop <= 0;
}

export function bindSheetDismiss(element, close) {
    let drag, frame;
    const resistance = .12;
    function reset() {
        if (!drag) return;
        cancelAnimationFrame(frame);
        drag.sheet.style.translate = '';
        drag.backdrop.style.removeProperty('--sheet-dim');
        if (drag.dock) {
            drag.sheet.classList.remove('sheet-pulling');
            drag.dock.forEach(node => node.style.removeProperty('--dock-reveal'));
        }
        drag = null;
    }
    function paint(y) {
        drag.y = y;
        drag.sheet.style.translate = `0 ${y}px`;
        const dim = Math.max(0, Math.min(1, 1 - y / drag.height));
        drag.backdrop.style.setProperty('--sheet-dim', `${dim * 100}%`);
        // The dock starts returning once the sheet is a third of the way down.
        drag.dock?.forEach(node => node.style.setProperty('--dock-reveal', Math.max(0, 1 - dim / .65)));
    }
    function settle(dismiss) {
        const { sheet, y, height, motion } = drag;
        drag.settling = true;
        const finish = () => {
            reset();
            if (dismiss && sheet.isConnected && !element.hidden && sheet.open !== false) close();
        };
        if (motion.matches || (!dismiss && !y)) return finish();
        const target = dismiss ? height + 12 : 0;
        const duration = dismiss ? Math.max(95, 220 * (1 - y / height)) : 240;
        const start = performance.now();
        function step(now) {
            if (!sheet.isConnected || element.hidden) return reset();
            const progress = Math.max(0, Math.min(1, (now - start) / duration));
            if (motion.matches || progress === 1) return finish();
            paint(target + (y - target) * (1 - progress) ** 3);
            frame = requestAnimationFrame(step);
        }
        frame = requestAnimationFrame(step);
    }
    element.addEventListener('touchstart', event => {
        if (event.touches.length !== 1) return reset();
        const sheet = event.target.closest('.exercise-sheet,.agenda-dialog-panel,.set-editor-form,.history-panel,#settings-panel,.auth-card');
        if (!sheet || !matchMedia('(max-width:760px)').matches || !atTop(event.target,sheet)) return;
        if (event.target.closest('input[type="range"],textarea,[contenteditable]')) return;
        const {clientX:x, clientY:y} = event.touches[0];
        const rect = sheet.getBoundingClientRect();
        if (x < rect.left || x > rect.right || y < rect.top || y > rect.top + rect.height) return;
        const handle = y <= rect.top + 48 && !event.target.closest('button,input,select,a,summary');
        const offset = drag?.y || 0;
        if (drag) cancelAnimationFrame(frame);
        const backdrop = sheet.id === 'settings-panel' ? document.getElementById('settings-backdrop') : element;
        drag = {sheet, backdrop, dock:drag?.dock, handle, x, start:y, offset, y:offset, height:rect.height,
            lastY:y, lastTime:event.timeStamp, velocity:0, motion:matchMedia('(prefers-reduced-motion: reduce)')};
    }, {passive:true});
    element.addEventListener('touchmove', event => {
        if (!drag || drag.settling) return;
        if (event.touches.length !== 1 || !event.cancelable) return reset();
        const {clientX:x, clientY:y} = event.touches[0];
        const delta = y - drag.start;
        if (!drag.active) {
            const dx = Math.abs(x - drag.x);
            if (Math.max(dx, Math.abs(delta)) < 4) return;
            if (!atTop(event.target,drag.sheet) || dx >= Math.abs(delta) || (!drag.handle && delta < 0)) return reset();
            if (!drag.motion.matches && drag.sheet.matches?.('.card-details.exercise-sheet')) {
                drag.dock = document.querySelectorAll('.nav-wrap, .dock-veil');
                drag.sheet.classList.add('sheet-pulling');
            }
        }
        event.preventDefault();
        drag.active = true;
        const elapsed = event.timeStamp - drag.lastTime;
        if (elapsed > 0) drag.velocity = (y - drag.lastY) / elapsed;
        drag.lastY = y;
        drag.lastTime = event.timeStamp;
        // A caught sheet already includes resistance. Apply it only to new travel.
        const distance = delta + (drag.offset < 0 ? drag.offset / resistance : drag.offset);
        if (!drag.motion.matches) paint(distance < 0 ? Math.max(-12, distance * resistance) : distance);
        else if (drag.y) paint(0);
    }, {passive:false});
    element.addEventListener('touchcancel', reset);
    element.addEventListener('close', reset);
    element.addEventListener('touchend', event => {
        if (!drag || drag.settling) return;
        const end = event.changedTouches[0];
        const dy = end.clientY - drag.start;
        const speed = event.timeStamp - drag.lastTime < 85 ? drag.velocity : 0;
        const threshold = Math.min(120, Math.max(68, drag.height * .25));
        const vertical = Math.abs(end.clientX - drag.x) < Math.abs(dy);
        settle(drag.active && vertical && speed > -.4 && (drag.offset + dy >= threshold || (dy > 24 && speed > .65)));
    }, {passive:true});
    return reset;
}

// Shared focus and visibility behavior for the existing overlay surfaces.
export class Modal {
    constructor(element, onClose, label, onReopen = null) {
        this.element = element;
        this.resetSheet = bindSheetDismiss(element,onClose);
        this.onClose = onClose;
        this.onReopen = onReopen || (() => this.open());
        this.historyId = `${Date.now()}-${Math.random()}`;
        Modal.connectHistory();
        Modal.instances.set(this.historyId, this);
        element.hidden = true;
        element.inert = true;
        element.setAttribute('role', 'dialog');
        element.setAttribute('aria-modal', 'true');
        element.setAttribute('aria-label', label);
        element.addEventListener('keydown', event => {
            if (event.key === 'Escape') { event.preventDefault(); onClose(); }
            if (event.key !== 'Tab') return;
            const controls = [...element.querySelectorAll('button, input, select, textarea, summary, a[href], [tabindex="0"]')]
                .filter(node => !node.disabled && node.getClientRects().length && !node.closest('[hidden]'));
            const first = controls[0], last = controls.at(-1);
            if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last?.focus({ preventScroll: true }); }
            else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first?.focus({ preventScroll: true }); }
        });
    }
    static connectHistory() {
        if (Modal.historyWindow === window) return;
        Modal.historyWindow = window;
        Modal.instances = new Map();
        Modal.active = null;
        Modal.pendingBack = false;
        Modal.queuedOpen = null;
        Modal.navigating = false;
        window.addEventListener('popstate', event => {
            Modal.navigating = true;
            Modal.pendingBack = false;
            const target = Modal.instances.get(event.state?.hypertrophyDialog);
            if (Modal.active && Modal.active !== target) Modal.active.onClose();
            if (Modal.queuedOpen) {
                const queued = Modal.queuedOpen;
                Modal.queuedOpen = null;
                Modal.navigating = false;
                queued.onReopen();
                return;
            }
            if (target && target !== Modal.active) target.onReopen();
            Modal.navigating = false;
        });
    }
    open() {
        if (Modal.pendingBack) { Modal.queuedOpen = this; return; }
        if (Modal.active === this && !this.element.hidden) return;
        if (Modal.active && Modal.active !== this) {
            const navigating = Modal.navigating;
            Modal.navigating = true;
            Modal.active.onClose();
            Modal.navigating = navigating;
        }
        this.previousFocus = document.activeElement;
        Modal.active = this;
        if (!Modal.navigating && window.history && window.history.state?.hypertrophyDialog !== this.historyId) {
            window.history.pushState({ ...window.history.state, hypertrophyDialog: this.historyId }, '');
        }
        this.element.hidden = false;
        this.element.inert = false;
        document.querySelectorAll('#app, .nav-wrap').forEach(node => node.inert = true);
        this.element.querySelector('button, input, [tabindex="0"]')?.focus({ preventScroll: true });
    }
    close() {
        this.resetSheet();
        if (Modal.queuedOpen === this) Modal.queuedOpen = null;
        const wasOpen = !this.element.hidden;
        this.element.hidden = true;
        this.element.inert = true;
        if (Modal.active === this) Modal.active = null;
        document.querySelectorAll('#app, .nav-wrap').forEach(node => node.inert = false);
        if (this.previousFocus?.isConnected) this.previousFocus.focus({ preventScroll: true });
        if (wasOpen && !Modal.navigating && window.history?.state?.hypertrophyDialog === this.historyId) {
            Modal.pendingBack = true;
            window.history.back();
        }
    }
}
