import { triggerHaptic } from './Haptics.js';
// The dock tracks selection with CSS, including a change of destination mid-flight.
export function animateSelection(content, direction, reduced) {
    if (reduced || !direction) return;
    for (const effect of content?.getAnimations?.() || []) if (effect.id === 'view-entry') effect.cancel();
    const entrance = content?.animate?.([
        { opacity: .85, transform: `translateX(${direction * 6}px)` },
        { opacity: 1, transform: 'translateX(0)' }
    ], { id: 'view-entry', duration: 180, easing: 'cubic-bezier(.2,.8,.2,1)' });
    return () => entrance?.cancel();
}

/** Presentation-only navigation: engine state stays in WorkoutEngine. */
export class ViewNavigation {
    constructor(app, body, buttons, reducedMotion = () => matchMedia('(prefers-reduced-motion: reduce)').matches) {
        this.app = app;
        this.body = body;
        this.buttons = buttons;
        this.reducedMotion = reducedMotion;
        this.positions = new Map();
    }

    show(view, { reset = false } = {}) {
        const order = ['home','agenda','workout'];
        if (!order.includes(view) || !this.buttons[view]) return;
        const previous = this.body.dataset.view;
        if (previous === view && !reset) return;
        if (previous === 'workout') this.app.querySelector('#cards')?.dispatchEvent?.(new CustomEvent('exercise:gesture_cancel'));
        this.positions.set(previous, this.app.scrollTop);
        this.cancelMotion?.();
        this.body.dataset.view = view;
        if (!reset && previous && previous !== view) triggerHaptic('selection');
        this.app.scrollTop = reset ? 0 : (this.positions.get(view) || 0);
        for (const [name, button] of Object.entries(this.buttons)) {
            if (name === view) button.setAttribute('aria-current', 'page');
            else button.removeAttribute('aria-current');
        }
        // Animate the entering content only; the dock and page header stay anchored.
        const content = this.app.querySelector(view === 'home' ? '#overview' : view === 'agenda' ? '#training-agenda' : '#cards');
        const direction = Math.sign(order.indexOf(view) - order.indexOf(previous));
        this.cancelMotion = animateSelection(content, direction, reset || this.reducedMotion());
    }
}
