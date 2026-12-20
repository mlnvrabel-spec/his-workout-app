import { icon } from './Icons.js';

// Keep one announcement in the viewport, even when the exercise list rerenders.
let active, expiry;

// Keep Finish and Undo reachable when the end of the list scrolls above the dock.
export function positionNotice() {
    if (!active || document.body.dataset.view !== 'workout') return;
    const actions = document.getElementById('workout-actions');
    if (actions) active.style.setProperty('--actions-top', `${actions.getBoundingClientRect().top}px`);
}

export function dismissNotice(kind) {
    if (!active || (kind && active.dataset.kind !== kind)) return;
    clearTimeout(expiry);
    active.querySelector('.notice-close').onblur = null;
    active.hidden = true;
    active = null;
}

export function showNotice(message, kind = 'success') {
    const notice = document.getElementById('session-notice');
    if (!notice || !message) return;
    // A failed reorder can also return a generic "position unavailable" result.
    if (kind === 'info' && !notice.hidden && notice.dataset.kind === 'error') return;
    clearTimeout(expiry);
    active = notice;
    const [title, detail = ''] = message.split(/(?:\. | · )(.+)/s);
    notice.dataset.kind = kind;
    notice.querySelector('.notice-symbol').innerHTML = icon(
        kind === 'success' ? 'check' : kind === 'drag' ? 'move' : kind === 'error' ? 'alert' : 'info'
    );
    notice.hidden = false;
    notice.querySelector('.notice-title').textContent = title.replace(/\.$/, '');
    notice.querySelector('.notice-detail').textContent = detail;
    notice.querySelector('.notice-copy').scrollTop = 0;
    requestAnimationFrame(positionNotice);
    const schedule = () => {
        clearTimeout(expiry);
        if (active === notice && kind !== 'error' && kind !== 'drag') {
            expiry = setTimeout(() => dismissNotice(), Math.max(3500, message.length * 60));
        }
    };
    const close = notice.querySelector('.notice-close');
    close.onfocus = () => clearTimeout(expiry);
    close.onblur = schedule;
    schedule();
}
