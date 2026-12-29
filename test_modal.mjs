import assert from 'node:assert/strict';
import { Modal, bindSheetDismiss } from './src/ui/Modal.js';

globalThis.window = new EventTarget();
let index = 0;
const entries = [{ route: 'workout' }];
const travel = delta => {
    index += delta;
    const event = new Event('popstate');
    event.state = entries[index];
    window.dispatchEvent(event);
};
window.history = {
    get state() { return entries[index]; },
    pushState(state) { entries.splice(++index); entries[index] = state; },
    back() { queueMicrotask(() => travel(-1)); }
};
const background = [{ inert: false }, { inert: false }];
const trigger = { isConnected: true, focus() { document.activeElement = this; } };
globalThis.document = { activeElement: trigger, querySelectorAll: () => background };
const makeElement = () => {
    const element = new EventTarget();
    element.hidden = false;
    element.setAttribute = () => {};
    element.querySelector = () => ({ focus() { document.activeElement = this; } });
    return element;
};
let closes = 0, opens = 0;
const element = makeElement();
const modal = new Modal(element, () => { closes++; modal.close(); }, 'Test', () => { opens++; modal.open(); });
modal.open();
assert.equal(index, 1);
assert.equal(entries[0].route, 'workout');
assert.equal(background[0].inert, true);
travel(-1);
assert.equal(closes, 1);
assert.equal(element.hidden, true);
assert.equal(document.activeElement, trigger);
assert.equal(background[0].inert, false);
travel(1);
assert.equal(opens, 1);
assert.equal(element.hidden, false);
assert.equal(index, 1, 'Forward does not add another entry');
modal.close();
await Promise.resolve();
assert.equal(index, 0);
assert.equal(element.hidden, true);

// A new dialog opened before close's asynchronous Back must not be lost.
modal.open();
modal.close();
const nextElement = makeElement();
const next = new Modal(nextElement, () => next.close(), 'Next');
next.open();
assert.equal(nextElement.hidden, true);
await Promise.resolve();
assert.equal(nextElement.hidden, false);
assert.equal(window.history.state.hypertrophyDialog, next.historyId);
travel(-1);
assert.equal(nextElement.hidden, true);
console.log('Dialogs: Back, Forward, close, focus, inert background and rapid replacement OK');

// Run actual sheet handlers with a deterministic clock and synthetic touches.
let frame, reduced = false, dismissed = 0, onSlider = false;
globalThis.requestAnimationFrame = callback => { frame = callback; return 1; };
globalThis.cancelAnimationFrame = () => { frame = null; };
globalThis.matchMedia = query => ({ get matches() { return query.includes('max-width') || reduced; } });
const sheet = Object.assign(new EventTarget(), {
    isConnected: true, scrollTop: 0,
    closest: selector => selector.startsWith('.') ? sheet : selector.includes('[type="range"]') && onSlider ? sheet : null,
    getBoundingClientRect: () => ({ top:100, left:0, right:390, height:400 }),
    style: { setProperty(key,value){this[key]=value;}, removeProperty(key){delete this[key];} }
});
const reset = bindSheetDismiss(sheet, () => dismissed++);
function touch(type, y, time, x = 170) {
    const event = new Event('touch'+type, {cancelable:true});
    const point = {clientX:x,clientY:y};
    Object.defineProperty(event,'timeStamp',{value:time});
    event.touches = event.changedTouches = [point];
    sheet.dispatchEvent(event);
    return event.defaultPrevented;
}
const finish = () => frame(performance.now()+500);
touch('start',120,0);
assert.ok(touch('move',170,200));
assert.equal(sheet.style.translate,'0 50px');
assert.equal(sheet.style['--sheet-dim'],'87.5%');
touch('end',170,210);
finish();
assert.equal(sheet.style.translate,'');
assert.equal(dismissed,0,'Short slow pulls settle back');
touch('start',120,0); touch('move',152,35); touch('end',152,40);
finish();
assert.equal(dismissed,1,'A short, fast downward flick closes once');
touch('start',120,0); touch('move',250,400); touch('end',250,415);
reset();
assert.equal(frame,null,'Back cancels an outstanding dismissal');
assert.equal(sheet.style['--sheet-dim'],undefined);
touch('start',120,0); touch('move',20,120);
assert.equal(sheet.style.translate,'0 -12px','Upward overdrag is bounded');
touch('cancel',20,130);
assert.equal(sheet.style.translate,'');
sheet.scrollTop=20;
touch('start',120,0); assert.equal(touch('move',240,40),false);
sheet.scrollTop=0;
onSlider=true;
touch('start',120,0); assert.equal(touch('move',240,40),false);
onSlider=false;
touch('start',220,0); assert.equal(touch('move',150,40),false,'Upward content scrolling stays native');
touch('start',220,0); assert.equal(touch('move',240,40,215),false,'Horizontal motion stays native');
sheet.scrollTop=30;
touch('start',220,0); sheet.scrollTop=0;
assert.equal(touch('move',340,40),false,'Returning to the top does not dismiss in the same gesture');
touch('start',120,0); assert.equal(touch('move',122,40,205),false);
assert.equal(dismissed,1);
reduced=true;
touch('start',120,0); touch('move',260,400);
assert.equal(sheet.style.translate,'');
touch('end',260,410);
assert.equal(dismissed,2);
assert.equal(frame,null);
touch('start',260,0);
assert.equal(touch('move',262,10),false,'Small tap movement stays native');
assert.ok(touch('move',380,240),'Pull from the middle at the top');
touch('end',380,250);
assert.equal(dismissed,3);
const body = Object.assign(new EventTarget(),{scrollTop:30,parentElement:sheet,closest:sheet.closest,style:sheet.style});
const nested = bindSheetDismiss(body,()=>dismissed++);
function pullBody() {
    for (const [type,y] of [['start',240],['move',380],['end',380]]) {
        const event = new Event('touch'+type,{cancelable:true});
        event.touches = event.changedTouches = [{clientX:160,clientY:y}];
        body.dispatchEvent(event);
    }
}
pullBody();
assert.equal(dismissed,3,'Nested Preferences body can still scroll back');
body.scrollTop=0;
pullBody();
assert.equal(dismissed,4,'Nested content can dismiss at its top');
nested();
console.log('Sheets: tracking, resistance, flick, cancellation, scroll boundaries and reduced motion OK');

// Only the active exercise drives the floating dock and its background veil.
reduced = false;
let exercise = true;
const pulling = new Set();
sheet.classList = { add: name => pulling.add(name), remove: name => pulling.delete(name) };
sheet.matches = selector => exercise && selector === '.card-details.exercise-sheet';
for (const node of background) node.style = Object.create(sheet.style);
document.querySelectorAll = selector => {
    assert.equal(selector, '.nav-wrap, .dock-veil');
    return background;
};
const reveal = () => background.map(node => node.style['--dock-reveal']);
const position = () => parseFloat(sheet.style.translate.split(' ')[1]);
for (const distance of [72, -80]) {
    touch('start',120,0);
    touch('move',120+distance,250);
    touch('end',120+distance,380);
    frame(performance.now()+24);
    const offset = position();
    touch('start',120,400);
    assert.equal(frame,null,'Catching a returning sheet stops its old clock');
    assert.equal(position(),offset);
    touch('move',115,450);
    assert.ok(Math.abs(position() - (offset - (distance < 0 ? .6 : 5))) < .01,
        'An interrupted pull continues from the painted offset, including upward resistance');
    touch('cancel',115,490);
}
touch('start',120,0);
touch('move',180,200);
touch('end',180,300);
reduced = true;
frame(performance.now()+16);
assert.equal(frame,null,'A change to reduced motion ends an ongoing return');
assert.equal(sheet.style.translate,'');
assert.deepEqual(reveal(),[undefined,undefined]);
reduced = false;
touch('start',120,0);
touch('move',390,100);
assert.ok(pulling.has('sheet-pulling'));
assert.ok(reveal().every(value => Math.abs(value - .5) < 1e-6), 'Both layers track a partial pull');
touch('move',180,200);
assert.deepEqual(reveal(),[0,0], 'Reversing the gesture hides the dock again');
touch('end',180,215);
touch('start',190,230);
touch('cancel',190,250);
assert.equal(pulling.size,0,'An interrupted settle releases the drag state');
assert.deepEqual(reveal(),[undefined,undefined]);
touch('start',120,0);
touch('move',390,100);
touch('end',390,150);
finish();
assert.equal(dismissed,5);
assert.deepEqual(reveal(),[undefined,undefined]);
exercise = false;
touch('start',120,0);
touch('move',390,100);
assert.deepEqual(reveal(),[undefined,undefined],'Other sheets leave the dock alone');
touch('cancel',390,120);
console.log('Exercise dock: synchronized pull, reversal, interruption and dismissal OK');
