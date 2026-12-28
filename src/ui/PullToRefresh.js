// Observe the app scroller without taking scrolling or pinch zoom away from the browser.
export function bindPullToRefresh(app, indicator, refresh) {
    let start, busy = false, expiry;
    function show(state, text) {
        if (indicator.dataset.state === state && indicator.textContent === text) return;
        clearTimeout(expiry);
        indicator.dataset.state = state;
        indicator.textContent = text;
    }

    function cancel() {
        start = null;
        if (['pull', 'ready'].includes(indicator.dataset.state)) show('', '');
    }

    async function run() {
        if (busy) return;
        cancel();
        busy = true;
        show('busy', 'Refreshing…');
        try {
            show('result', await refresh());
        } catch {
            show('result', 'Could not refresh. Try again.');
        } finally {
            busy = false;
            expiry = setTimeout(() => show('', ''), 4000);
        }
    }

    app.addEventListener('touchstart', event => {
        cancel();
        if (busy || app.inert || app.scrollTop > 0 || event.touches.length !== 1 ||
            event.target.closest('dialog, [role=dialog], input, textarea, select, [contenteditable], .notice, .reorder-handle, .network-description')) return;
        start = event.touches[0];
    }, { passive: true });

    app.addEventListener('touchmove', event => {
        if (!start) return;
        if (event.defaultPrevented || app.scrollTop > 0 || event.touches.length !== 1) return cancel();
        const { clientX, clientY } = event.touches[0];
        const down = clientY - start.clientY;
        const across = Math.abs(clientX - start.clientX);
        if (Math.max(Math.abs(down), across) < 10) {
            if (indicator.dataset.state === 'ready' || indicator.dataset.state === 'pull') cancel();
            return;
        }
        if (down <= across) return cancel();
        if (down >= 88) show('ready', 'Release to refresh');
        else show('pull', 'Pull to refresh');
    }, { passive: true });

    app.addEventListener('touchend', event => {
        const ready = start && indicator.dataset.state === 'ready' && !app.inert &&
            app.scrollTop <= 0 && !event.touches.length && !event.defaultPrevented;
        cancel();
        if (ready) run();
    }, { passive: true });
    app.addEventListener('touchcancel', cancel, { passive: true });
    window.addEventListener('blur', cancel);
    document.addEventListener('visibilitychange', cancel);
    return run;
}
