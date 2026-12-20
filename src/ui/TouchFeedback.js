// Observe input without taking pointer capture or delaying the underlying action.
export function bindTouchFeedback(app, cards) {
    const reduced = matchMedia('(prefers-reduced-motion: reduce)');
    const passive = { capture: true, passive: true };
    let held;

    function release(tapped = false) {
        if (!held) return;
        const { target, animation, origin, compressed } = held;
        held = null;
        const quick = tapped && animation.currentTime < 45;
        const scale = getComputedStyle(target).scale;
        animation.cancel();
        if (reduced.matches || !target.isConnected) return;

        // Finish a very short tap even if down and up arrived in the same frame.
        const spring = 'cubic-bezier(.22,1.58,.36,1)';
        const frames = [{ scale, easing: quick ? 'ease-out' : spring }];
        if (quick) frames.push({ scale: compressed, offset: .13, easing: spring });
        // Return to the underlying scale, including the raised state during reorder.
        frames.push({});
        target.animate(frames.map(frame => ({ ...frame, transformOrigin: origin })), {
            id: 'control-press', duration: tapped ? 340 : 140
        });
    }

    document.addEventListener('pointerdown', event => {
        release();
        if (reduced.matches || event.button !== 0 || !event.isPrimary) return;
        const control = event.target.closest('button, summary, .card-head');
        if (!control || control.matches(':disabled, [aria-disabled=true]')) return;
        // The title presses the entire exercise. Small nested controls keep their own hit areas.
        const target = control.matches('.ex-info, .card-head') ? control.closest('.card')
            : control.querySelector('.check-box, .ex-number') || control;
        const { width, height, left, top } = target.getBoundingClientRect();
        const origin = target === control || target.matches('.card')
            ? `${event.clientX - left}px ${event.clientY - top}px` : 'center';
        const compressed = `${1 - Math.min(.09, 8 / width)} ${1 - Math.min(.13, 5 / height)}`;
        const scale = getComputedStyle(target).scale;
        for (const effect of target.getAnimations()) if (effect.id === 'control-press') effect.cancel();
        const animation = target.animate([
            { scale, transformOrigin: origin }, { scale: compressed, transformOrigin: origin }
        ], { id: 'control-press', duration: 120, easing: 'cubic-bezier(.2,.8,.2,1)', fill: 'forwards' });
        held = { target, animation, origin, compressed, id: event.pointerId, x: event.clientX, y: event.clientY };
    }, passive);
    document.addEventListener('pointermove', event => {
        if (held?.id === event.pointerId && Math.hypot(event.clientX - held.x, event.clientY - held.y) > 10) release();
    }, passive);
    document.addEventListener('pointerup', event => {
        if (held?.id === event.pointerId) release(true);
    }, passive);
    document.addEventListener('pointercancel', () => release(), passive);

    const resetScroll = bindWorkoutScroll(app, cards, reduced);
    function reset() {
        held?.animation.cancel();
        held = null;
        resetScroll();
    }
    cards.addEventListener('exercise:reorder_started', () => {
        release();
        resetScroll();
    });
    cards.addEventListener('exercise:gesture_cancel', reset);
    window.addEventListener('blur', reset);
    document.addEventListener('visibilitychange', reset);
    reduced.addEventListener('change', () => {
        reset();
        if (reduced.matches) {
            for (const effect of document.getAnimations()) if (effect.id === 'control-press') effect.cancel();
        }
    });
}

// Keep the browser's scroll position and momentum. Rows further from the finger
// trail it slightly, so the gaps stretch without distorting exercise text.
function bindWorkoutScroll(app, cards, reduced) {
    let rows, touch, wheel, frame, lastTime, maxTop, releasedAt;
    let lastTop = app.scrollTop, lag = 0, pull = 0;
    function reset() {
        cancelAnimationFrame(frame);
        for (const { row } of rows || []) row.style.translate = '';
        rows = touch = wheel = frame = null;
        lag = pull = 0;
    }

    function enabled(event) {
        return !reduced.matches && document.body.dataset.view === 'workout' &&
            !event.target.closest('dialog, input, textarea, select') && !cards.querySelector('.is-reordering, .dragging');
    }

    function measure(y) {
        // Measure once when a scroll starts, never on a tap or inside the frame loop.
        const height = app.clientHeight;
        maxTop = app.scrollHeight - height;
        lastTime = performance.now();
        rows = Array.from(app.querySelectorAll('.workout-session-nav, #cards > *'), row => {
            const rect = row.getBoundingClientRect();
            const distance = Math.abs(rect.top + rect.height / 2 - y);
            return { row, weight: Math.min(1, distance / (height * .65)) };
        });
    }

    function schedule() {
        if (rows && !frame) frame = requestAnimationFrame(step);
    }
    function step(now) {
        frame = null;
        const top = app.scrollTop;
        if (top < 0 || top > maxTop + .5) return reset(); // The platform is already bouncing.
        const decay = Math.exp(-Math.max(0, now - lastTime) / 48);
        lag = lag * decay + (top - lastTop) * .32;
        lastTop = top;
        lastTime = now;
        const trail = 17 * Math.tanh(lag / 17);
        // A damped spring, starting at lift-off even if the last move was seconds ago.
        const t = !touch && pull ? Math.max(0, now - releasedAt) / 45 : 0;
        const stretch = 36 * Math.tanh(pull / 100) * Math.exp(-t) * (Math.cos(t) + Math.sin(t));
        if (!touch && Math.abs(trail) < .1 && (!pull || t > 6)) return reset();
        for (const { row, weight } of rows) {
            const offset = trail * weight + stretch * (1 - weight * .45);
            row.style.translate = Math.abs(offset) < .1 ? '' : `0 ${offset.toFixed(2)}px`;
        }
        if (Math.abs(trail) >= .1 || !touch) schedule();
    }

    app.addEventListener('touchstart', event => {
        reset();
        if (event.touches.length !== 1 || !enabled(event)) return;
        const { clientX: x, clientY: y } = event.touches[0];
        lastTop = app.scrollTop;
        touch = { x, y, lastY: y };
    }, { passive: true });
    app.addEventListener('touchmove', event => {
        if (!touch) return;
        const { clientX: x, clientY: y } = event.touches[0];
        if (!rows) {
            if (Math.abs(x - touch.x) > Math.abs(y - touch.y)) return reset();
            measure(touch.y);
        }
        const dy = y - touch.lastY;
        touch.lastY = y;
        // Add resistance only at clamped edges. Leave native rubber-banding alone.
        const top = app.scrollTop;
        if (top === 0 && (dy > 0 || pull > 0)) pull = Math.max(0, pull + dy);
        else if (Math.abs(top - maxTop) < .5) pull = Math.min(0, pull + dy);
        else pull = 0;
        schedule();
    }, { passive: true });
    app.addEventListener('touchend', () => {
        touch = null;
        releasedAt = performance.now();
        schedule();
    }, { passive: true });
    app.addEventListener('touchcancel', reset, { passive: true });
    app.addEventListener('wheel', event => {
        if (!rows && !touch && event.deltaY && !event.ctrlKey && enabled(event)) {
            wheel = { y: event.clientY, time: performance.now() };
        }
    }, { passive: true });
    app.addEventListener('scroll', () => {
        // A passive wheel event can land either side of the scrollTop update.
        // Use the last observed position and let the actual scroll start the motion.
        if (wheel && performance.now() - wheel.time < 100) measure(wheel.y);
        wheel = null;
        if (!rows && !touch) lastTop = app.scrollTop;
        else schedule();
    }, { passive: true });
    return reset;
}
