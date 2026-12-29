import assert from 'node:assert/strict';
import { ViewNavigation, animateSelection } from './src/ui/ViewNavigation.js';
import { bindTouchFeedback } from './src/ui/TouchFeedback.js';
const calls = [], attributes = new Map();
const button = name => ({ setAttribute: (key, value) => attributes.set(`${name}:${key}`, value), removeAttribute: key => attributes.delete(`${name}:${key}`) });
let canceled = 0, reduced = false;
const app = { scrollTop: 320, querySelector: () => ({ animate: (...args) => { calls.push(args); return { cancel: () => canceled++ }; } }) };
const body = { dataset: { view: 'workout' } };
const navigation = new ViewNavigation(app, body, { workout: button('workout'), agenda: button('agenda') }, () => reduced);
navigation.show('agenda');
assert.equal(calls[0][0][0].transform, 'translateX(-6px)');
assert.equal(calls[0][0][0].opacity, .85);
assert.equal(calls[0][1].duration, 180);
assert.equal(app.scrollTop, 0);
assert.equal(attributes.get('agenda:aria-current'), 'page');
app.scrollTop = 460;
navigation.show('workout');
assert.equal(calls[1][0][0].transform, 'translateX(6px)');
assert.equal(app.scrollTop, 320);
assert.equal(attributes.has('agenda:aria-current'), false);
assert.equal(canceled, 1);
navigation.show('agenda');
assert.equal(app.scrollTop, 460);
const count = calls.length;
navigation.show('agenda');
assert.equal(calls.length, count, 'reselecting a destination must not restart motion or scroll');
reduced = true;
navigation.show('workout', { reset: true });
assert.equal(app.scrollTop, 0);
assert.equal(calls.length, count, 'reduced motion must not start animations');
navigation.show('unknown');
assert.equal(body.dataset.view, 'workout');

navigation.buttons.home = button('home');
navigation.show('home');
assert.equal(attributes.get('home:aria-current'), 'page');
app.scrollTop = 218;
navigation.show('agenda');
navigation.show('home');
assert.equal(app.scrollTop,218);
assert.equal(calls.length,count);

const effects = [];
const target = { animate(frames, options) {
    const effect = { frames, options, canceled: false };
    effects.push(effect);
    return { cancel() { effect.canceled = true; } };
} };
const cancel = animateSelection(target, -1, false);
assert.equal(effects.length, 1, 'Only the entering view moves');
assert.equal(effects[0].frames[0].transform, 'translateX(-6px)');
cancel();
assert.ok(effects.every(effect => effect.canceled));
animateSelection(target, 1, true);
assert.equal(effects.length, 1);
animateSelection(target, 1, false);
assert.equal(effects.length, 2);
assert.equal(effects.at(-1).frames[0].transform, 'translateX(6px)');

// Feed the real passive listeners synthetic gestures and a deterministic frame clock.
globalThis.window = new EventTarget();
globalThis.document = Object.assign(new EventTarget(), { body, closest: () => null });
const preference = Object.assign(new EventTarget(), { matches: false });
globalThis.matchMedia = () => preference;
let frame, now = 0;
globalThis.performance = { now: () => now };
globalThis.requestAnimationFrame = fn => { frame = fn; return 1; };
globalThis.cancelAnimationFrame = () => { frame = null; };
function tick(ms) {
    now += ms;
    const fn = frame;
    frame = null;
    fn?.(now);
}
const rows = [150, 450].map(top => ({ style: {}, getBoundingClientRect: () => ({ top, height: 100 }) }));
const scroller = Object.assign(new EventTarget(), {
    clientHeight: 600, scrollHeight: 960, scrollTop: 0, closest: () => null, querySelectorAll: () => rows
});
const cards = Object.assign(new EventTarget(), { querySelector: () => null });
bindTouchFeedback(scroller, cards);
function touch(type, y, x = 180) {
    const event = new Event('touch' + type, { cancelable: true });
    event.touches = y == null ? [] : [{ clientX: x, clientY: y }];
    assert.ok(scroller.dispatchEvent(event), 'native scrolling must stay available');
}
const shift = i => parseFloat(rows[i].style.translate?.split(' ')[1]) || 0;
body.dataset.view = 'workout';
touch('start', 200);
touch('move', 360);
tick(16);
const held = shift(0);
assert.ok(held > 0 && held < 40, 'edge stretch has resistance');
tick(500);
touch('end');
tick(32);
assert.ok(shift(0) > 0 && shift(0) < held, 'release must spring back even after a stationary hold');
tick(500);
assert.equal(shift(0), 0);
assert.equal(frame, null);
touch('start', 500);
touch('move', 450);
scroller.scrollTop = 42;
scroller.dispatchEvent(new Event('scroll'));
tick(16);
assert.ok(shift(0) > shift(1), 'the row under the finger follows native scrolling most closely');
cards.dispatchEvent(new Event('exercise:reorder_started'));
assert.equal(shift(0), 0);
assert.equal(frame, null);
// A passive wheel event can arrive after the compositor has changed scrollTop.
scroller.scrollTop = 90;
scroller.dispatchEvent(Object.assign(new Event('wheel'), { deltaY: 48, clientY: 500 }));
scroller.dispatchEvent(new Event('scroll'));
tick(16);
assert.ok(shift(0) > 0, 'single wheel steps also have follow-through');
tick(500);
assert.equal(shift(0), 0);
scroller.dispatchEvent(Object.assign(new Event('wheel'), { deltaY: -30, clientY: 500 }));
tick(16);
scroller.scrollTop = 60;
scroller.dispatchEvent(new Event('scroll'));
tick(16);
assert.ok(shift(0) < 0, 'a wheel step can also precede the native scroll by a frame');
tick(500);
scroller.scrollTop = 0;
for (const [view, reduce] of [['agenda', false], ['home', false], ['workout', true]]) {
    body.dataset.view = view;
    preference.matches = reduce;
    touch('start', 200);
    touch('move', 300);
    tick(16);
    assert.equal(shift(0), 0);
    touch('end');
}

const buttonEffects = [];
const control = {
    isConnected: true, matches: () => false, querySelector: () => null,
    getBoundingClientRect: () => ({ top: 10, left: 20, width: 90, height: 48 }),
    getAnimations: () => buttonEffects.filter(e => !e.canceled),
    animate(frames, options) {
        const effect = { frames, ...options, currentTime: 0, cancel() { this.canceled = true; } };
        buttonEffects.push(effect);
        return effect;
    }
};
document.closest = () => control;
document.getAnimations = () => control.getAnimations();
globalThis.getComputedStyle = () => ({ opacity: '1' });
function pointer(type) {
    const event = Object.assign(new Event('pointer' + type, { cancelable: true }),
        { button: 0, isPrimary: true, pointerId: 1, clientX: 48, clientY: 41 });
    assert.ok(document.dispatchEvent(event));
}
pointer('down');
assert.equal(buttonEffects.length, 0, 'no press motion when reduced');
preference.matches = false;
pointer('down');
const press = buttonEffects[0];
assert.equal(press.fill, 'forwards', 'hold the tint until release');
assert.ok(press.frames.at(-1).opacity < 1);
pointer('up');
assert.ok(press.canceled);
assert.equal(buttonEffects[1].frames[0].opacity, press.frames.at(-1).opacity, 'even a same-frame tap gets feedback');
assert.ok(buttonEffects.every(effect => effect.frames.every(frame => !frame.scale && !frame.transform)), 'hit areas never shrink');
pointer('down');
assert.ok(buttonEffects[1].canceled, 'a new press interrupts the previous release');
pointer('cancel');
assert.ok(buttonEffects[2].canceled, 'native scroll cancels contact feedback');
control.animate([],effects.at(-1).options);
control.animate([],{id:'workout-confirmation'});
control.animate([],{id:'exercise-move'});
pointer('down');
preference.matches = true;
preference.dispatchEvent(new Event('change'));
assert.equal(control.getAnimations().length, 0);
console.log('Navigation, press and hold, native scrolling, edge release and reduced motion OK');

const { bindPullToRefresh } = await import('./src/ui/PullToRefresh.js');
const indicator = { dataset:{}, textContent:'' };
let refreshes = 0, finishRefresh;
const refresh = bindPullToRefresh(scroller, indicator, () => {
    refreshes++;
    return new Promise(resolve => { finishRefresh = resolve; });
});
function pull(distance = 110) {
    touch('start', 150);
    touch('move', 150 + distance);
    touch('end');
}
pull(32);
scroller.scrollTop = 90;
touch('start', 150);
scroller.scrollTop = 0;
touch('move', 300);
touch('end');
touch('start', 150);
touch('move', 170, 260);
touch('move', 300);
touch('end');
touch('start', 150);
touch('move', 300);
touch('move', 170);
touch('end');
touch('start', 150);
touch('move', 300);
touch('cancel');
touch('end');
touch('start', 150);
const drag = Object.assign(new Event('touchmove', { cancelable:true }), { touches:[{clientX:180, clientY:260}] });
drag.preventDefault();
scroller.dispatchEvent(drag);
touch('end');
scroller.closest = () => ({});
pull();
scroller.closest = () => null;
touch('start', 150);
scroller.dispatchEvent(Object.assign(new Event('touchstart'), { touches:[{},{}] }));
touch('move', 300);
touch('end');
assert.equal(refreshes, 0, 'Ignore short, mid-scroll, horizontal, reversed, cancelled, excluded and multi-touch pulls');
touch('start', 150);
touch('move', 260);
assert.match(indicator.textContent, /Release/);
assert.equal(refreshes, 0);
touch('end');
pull();
await refresh();
assert.equal(refreshes, 1, 'Touch and button share one refresh at a time');
finishRefresh('No new activities.');
await Promise.resolve();
assert.match(indicator.textContent, /No new activities/);
touch('start', 150);
touch('move', 200);
touch('cancel');
assert.equal(indicator.textContent, '');
console.log('Pull-to-refresh intent, cancellation and single-flight checks passed.');
