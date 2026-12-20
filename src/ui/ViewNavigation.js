import { triggerHaptic } from './Haptics.js';
// Both docks use the same rebound and short directional entrance.
export function animateSelection(active, content, direction, reduced) {
    if (reduced) return;
    const pressed = active?.getAnimations?.().some(effect => effect.id === 'control-press');
    const press = pressed ? null : active?.animate?.([{scale:'1'}, {scale:'.84',offset:.2}, {scale:'1.09',offset:.59}, {scale:'1'}],
        { id: 'control-press', duration: 385, easing: 'ease-out' });
    const entrance = content?.animate?.([
        { opacity: .85, transform: `translateX(${direction * 6}px)` },
        { opacity: 1, transform: 'translateX(0)' }
    ], { duration: 180, easing: 'cubic-bezier(.2,.8,.2,1)' });
    return () => { press?.cancel(); entrance?.cancel(); };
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
        this.cancelMotion = animateSelection(this.buttons[view], content, direction, this.reducedMotion());
    }
}
