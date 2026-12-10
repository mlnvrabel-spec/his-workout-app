/** Presentation-only navigation: engine state stays in WorkoutEngine. */
export class ViewNavigation {
    constructor(app, body, buttons, reducedMotion = () => matchMedia('(prefers-reduced-motion: reduce)').matches) {
        this.app = app;
        this.body = body;
        this.buttons = buttons;
        this.reducedMotion = reducedMotion;
        this.positions = new Map();
        this.animation = null;
    }

    show(view, { reset = false } = {}) {
        if (!['workout', 'agenda'].includes(view)) return;
        const previous = this.body.dataset.view;
        if (previous === view && !reset) return;
        this.positions.set(previous, this.app.scrollTop);
        this.animation?.cancel();
        this.body.dataset.view = view;
        this.app.scrollTop = reset ? 0 : (this.positions.get(view) || 0);
        for (const [name, button] of Object.entries(this.buttons)) {
            if (name === view) button.setAttribute('aria-current', 'page');
            else button.removeAttribute('aria-current');
        }
        // Animate the entering content only; the dock and page header stay anchored.
        const content = this.app.querySelector(view === 'agenda' ? '#training-agenda' : '#cards');
        this.animation = !this.reducedMotion() && content?.animate
            ? content.animate([{ opacity: .35, transform: 'translateY(6px)' }, { opacity: 1, transform: 'translateY(0)' }],
                { duration: 180, easing: 'cubic-bezier(.2,.8,.2,1)' }) : null;
    }
}
