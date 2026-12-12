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
        const order = ['home','agenda','workout'];
        if (!order.includes(view) || !this.buttons[view]) return;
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
        const content = this.app.querySelector(view === 'home' ? '#overview' : view === 'agenda' ? '#training-agenda' : '#cards');
        const direction = Math.sign(order.indexOf(view) - order.indexOf(previous));
        const active = this.buttons[view];
        if (!this.reducedMotion() && active.animate) {
            this.press?.cancel();
            this.press = active.animate([{scale:'1'}, {scale:'.84',offset:.2}, {scale:'1.09',offset:.59}, {scale:'1'}],
                { duration: 385, easing: 'ease-out' });
        }
        this.animation = !this.reducedMotion() && content?.animate
            ? content.animate([{ opacity: .38, transform: `translateX(${direction * 26}px) scale(.972)` }, { opacity: 1, transform: 'translateX(0) scale(1)' }],
                { duration: 330, easing: 'cubic-bezier(.2,.8,.2,1)' }) : null;
    }
}
