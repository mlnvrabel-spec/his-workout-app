import assert from 'node:assert/strict';
import { mock } from 'node:test';
// This flow exercises a planned gym day. Monday and Thursday are Rest by default.
mock.timers.enable({apis:['Date'], now:new Date(2026, 11, 15, 12).getTime()});
import { environment, engine } from './test_helpers.mjs';
import { HeroHeader } from './src/ui/HeroHeader.js';
import { ExerciseCards } from './src/ui/ExerciseCards.js';
import { resolveExercise } from './src/core/ProtocolData.js';

environment();
const workout = await engine();
const header = Object.assign(Object.create(HeroHeader.prototype), { progress: { textContent: '' } });
await workout.toggleComplete('ex-0-0', 0);
for (const day of [0, 1, 0]) {
    header.renderDay(workout.protocolData[day], workout.getCompletionSummary(day));
    assert.equal(header.progress.textContent, `${workout.protocolData[day].title} · ${day === 0 ? 1 : 0} of ${workout.protocolData[day].exercises.length} checked`);
}
await workout.toggleComplete('ex-0-0', 0);
globalThis.document = { createElement: () => ({ dataset: {}, innerHTML: '', querySelector: () => null }),
    getElementById: () => null };
const cards = new ExerciseCards(null, workout);
// Every swap needs its own cue, even in a completed session carrying old copy.
const seen = new Set();
for (const [day, plan] of workout.rawWorkouts.entries()) {
    for (const [index, slot] of plan.exercises.entries()) {
        for (const id of [slot.id, ...workout.getSwapOptions(slot.id).map(option => option.id)]) {
            if (seen.has(id)) continue;
            seen.add(id);
            const lift = resolveExercise({ ...slot, id }, workout.exerciseLibrary);
            assert.ok(lift.visualization && lift.vizText && lift.technique.length && lift.mistakes.length && lift.proTip, id);
            assert.ok(lift.vizText.split(/\s+/).length <= 12, `Keep the first cue short for ${id}`);
            for (const finished of [false, true]) {
                workout.isDaySealed = () => finished;
                const saved = finished ? { ...lift, visualization:'Old', vizText:'Old cue', technique:['Old setup'],
                    mistakes:['Old mistake'], proTip:'Old advice', sets:7 } : lift;
                const before = structuredClone(saved);
                const card = cards.createCard(day, workout.protocolData[day], saved, index, `ex-${day}-${index}`, finished, false);
                const guide = card.innerHTML.match(/<section [^>]*data-set-panel="guide"[^>]*hidden>([\s\S]*?)<\/section>/)?.[1];
                assert.ok(guide, `Optional technique guide for ${id}`);
                let position = -1;
                for (const tip of ['Visualize', lift.visualization, lift.vizText, 'Do', ...lift.technique,
                    'Avoid', ...lift.mistakes, 'Quick fix', lift.proTip, 'data-ask-lift', 'name="setup"']) {
                    position = guide.indexOf(tip, position + 1);
                    assert.ok(position >= 0, `Missing or out of order on ${id}: ${tip}`);
                }
                if (finished) assert.match(card.innerHTML, /class="sheet-plan">7&times;/);
                assert.deepEqual(saved, before);
            }
        }
    }
}
assert.deepEqual(seen, new Set(Object.keys(workout.exerciseLibrary)));
for (let day = 0; day < workout.protocolData.length; day++) {
    await workout.setDay(day);
    workout.isDaySealed = () => false;
    let actions;
    const footer = new ExerciseCards({appendChild: el => { actions = el.innerHTML; }}, workout);
    footer.renderFinishButton(workout.getCompletionSummary());
    assert.equal(actions.match(/class="fit-export"/g)?.length, 1, 'One Garmin entry on each split');
    assert.match(actions, /id="finish-workout-btn"/);
    for (const finished of [false, true]) {
        workout.isDaySealed = () => finished;
        workout.protocolData[day].exercises.forEach((exercise, index) => {
            const card = cards.createCard(day, workout.protocolData[day], exercise, index, `ex-${day}-${index}`, true, false);
            assert.match(card.innerHTML, /<dialog class="card-details exercise-sheet"/);
            assert.match(card.innerHTML, /data-sheet-close/);
            assert.doesNotMatch(card.innerHTML, /transition:[^"]*undefined/);
            assert.match(card.innerHTML, /aria-expanded="false"/);
            assert.match(card.innerHTML, /aria-pressed="true"/);
            assert.match(card.innerHTML, /class="check-box"><svg[^>]*><path pathLength="1"/);
            assert.equal(card.innerHTML.includes('class="set-form"'), !finished);
            const hasAlternatives = !finished && workout.getSwapOptions(exercise._exerciseId).length > 0;
            assert.equal(card.innerHTML.includes('class="swap-indicator"'), hasAlternatives);
            assert.equal(card.innerHTML.includes('data-replace-exercise='), hasAlternatives);
            if (!finished) {
                const controls = card.innerHTML.match(/<div class="reorder-options"[^>]*>([\s\S]*?)<\/div>/)[1];
                assert.equal((controls.match(/<button /g)||[]).length, hasAlternatives ? 5 : 4);
                assert.doesNotMatch(controls,/data-replace-exercise|<\/button>[^<]*\w/);
                for (const button of controls.match(/<button .*?<\/button>/g)) {
                    assert.match(button,/aria-label="[^"]+"/);
                    assert.match(button,/<svg .*aria-hidden="true"/);
                    assert.equal(button.replace(/<[^>]+>/g,'').trim(),'');
                }
                assert.equal(card.innerHTML.includes('class="exercise-sheet swap-picker"'),hasAlternatives);
            }
            const checkButton = card.innerHTML.match(/<button[^>]*class="check-wrap"[^>]*>/)[0];
            assert.equal(checkButton.includes(' disabled'), finished);
            assert.equal(card.innerHTML.includes('class="ex-num reorder-handle"'), !finished);
            assert.equal(card.innerHTML.includes('&#10303;'), false, 'No separate grip icon');
        });
    }
}
console.log('All protocol cards render in active and completed states.');

const logging = new ExerciseCards(null, {
    getExerciseLogs: () => [{ set_number: 1, weight_kg: 20, reps: 8 }],
    getPreviousLog: () => ({ sets: [{ weight_kg: 18, reps: 10, timestamp: '2026-10-20T12:00:00Z' }] }),
    getSwapOptions: () => [{ id: 'a' }, { id: 'b' }]
}, 'ease');
const loggingHTML = logging.renderLogForm({ _exerciseId: 'press', name: 'Press', sets: 3, reps: '6–10', rir: '1–2' }, false);
assert.match(loggingHTML, /Previous session/);
assert.match(loggingHTML, /18 kg × 10/);
assert.match(loggingHTML, /class="match-result"><\/p>/,'No earlier result at this position');
assert.ok(loggingHTML.indexOf('name="weight"') < loggingHTML.indexOf('data-copy-set'));
assert.match(loggingHTML, /Log working set 2 of 3/);
assert.match(loggingHTML, /enterkeyhint="next"/);
assert.match(loggingHTML, /class="set-feedback" role="status"/);
assert.match(loggingHTML, /Tap the number to reorder or swap/);
assert.doesNotMatch(logging.renderLogForm({ _exerciseId: 'press', name: 'Press' }, true), /set-form|exercise-hint/);
assert.match(logging.renderLogForm({ _exerciseId: 'press', name: 'DB Press' }, false), /combined weight of the pair/);

const { Kai, renderNetworkStatus } = await import('./src/ui/Kai.js');
const indicator = { dataset: {}, attributes: {}, setAttribute(name, value) { this.attributes[name] = value; } };
for (const state of ['LIVE', 'CACHED', 'SYNCING']) {
    renderNetworkStatus(indicator, state);
    assert.equal(indicator.dataset.state, state);
    assert.ok(indicator.attributes['aria-label'].startsWith(`${state}:`));
    assert.match(indicator.innerHTML, /class="network-dot" aria-hidden="true"/);
    assert.doesNotMatch(indicator.innerHTML, /<button|<svg/);
    assert.match(indicator.innerHTML, /sr-only/);
}
renderNetworkStatus(indicator, '<script>');
assert.equal(indicator.dataset.state, 'CACHED');
assert.doesNotMatch(indicator.innerHTML, /<script>/);
console.log('Connection status dots retain explicit accessible labels and reject unknown states.');
// Feedback should never insert a row above the list or reload the app on its own.
{
    const markup = (await import('node:fs')).readFileSync(new URL('./index.html', import.meta.url), 'utf8');
    assert.match(markup.match(/<div id="session-notice"[\s\S]*?<\/button>/)?.[0] || '', /id="session-feedback" role="status" aria-atomic="true"[\s\S]*aria-label="Dismiss notification"/);
    assert.match(markup, /id="app-update-notice"[^>]*hidden[\s\S]*Update ready[\s\S]*Save your sets[\s\S]*id="app-update-btn"/);
    const { showNotice, dismissNotice } = await import('./src/ui/Notices.js');
    const notice = { dataset:{}, hidden:true };
    const parts = { '.notice-title':{}, '.notice-detail':{}, '.notice-symbol':{}, '.notice-copy':{}, '.notice-close':{} };
    notice.querySelector = s => parts[s];
    document.getElementById = id => id === 'session-notice' ? notice : null;
    const originalTimeout = globalThis.setTimeout, originalClear = globalThis.clearTimeout, originalFrame = globalThis.requestAnimationFrame;
    globalThis.requestAnimationFrame = () => {};
    const timers = new Set();
    globalThis.setTimeout = callback => { timers.add(callback); return callback; };
    globalThis.clearTimeout = token => timers.delete(token);
    try {
        showNotice('Order saved. Some muscle overlap remains.');
        assert.equal(parts['.notice-title'].textContent, 'Order saved');
        assert.equal(parts['.notice-detail'].textContent, 'Some muscle overlap remains.');
        assert.equal(timers.size, 1);
        parts['.notice-close'].onfocus();
        assert.equal(timers.size, 0, 'Keyboard focus pauses dismissal');
        parts['.notice-close'].onblur();
        assert.equal(timers.size, 1);
        showNotice('Exercise restored');
        assert.equal(parts['.notice-detail'].textContent, '');
        assert.equal(timers.size, 1, 'A replacement cancels the previous timer');
        [...timers][0]();
        assert.equal(notice.hidden, true);
        showNotice('Drag to move', 'drag');
        assert.equal(notice.hidden, false);
        dismissNotice('drag');
        assert.equal(notice.hidden, true);
        showNotice('Could not save. <b>Try again.</b>', 'error');
        showNotice('Choose another unfinished position', 'info');
        dismissNotice('drag');
        assert.equal(notice.hidden, false);
        assert.equal(timers.size, 0, 'Errors stay readable until dismissed');
        assert.equal(parts['.notice-detail'].textContent, '<b>Try again.</b>');
        dismissNotice();
    } finally {
        globalThis.setTimeout = originalTimeout;
        globalThis.clearTimeout = originalClear;
        globalThis.requestAnimationFrame = originalFrame;
    }
}
const completion = { els: { completionAnnouncement: {} } };
document.getElementById = () => null;
Kai.prototype.sealCompletedWorkout.call(completion, { title: 'Push A', day: 0, id:'completed-day' });
assert.equal(completion.finishedId, 'completed-day');
assert.equal(completion.els.completionAnnouncement.textContent, 'Push A complete.', 'Completion feedback survives without motion');

const {savingOrJustSaved} = await import('./src/ui/ExerciseCards.js');
const {progression} = await import('./src/core/Progression.js');
// Exercise the same saved-history decision as the card, including a real
// prescription snapshot. Missing phases and snapshots are tested separately.
function setGuidance(exercise,previous,today) {
    const rows = sets => sets.map(s=>({...s, set_type:'work', timestamp:new Date().toISOString()}));
    const fixture = {
        storage:workout.storage, state:{}, cycleId:'today', exerciseLibrary:{press:{paired:true}},
        isDaySealed:()=>false, isSkipped:()=>false,
        protocolData:[{id:'A',exercises:[exercise]}],
        summaries:[{id:'last',day:0,exercises:[exercise]}]
    };
    return progression(fixture,'press',rows(today),0,[{day_id:'A',session_id:'last',sets:rows(previous)}]).text;
}
assert.ok(savingOrJustSaved({dataset:{saving:'true'}}));
assert.ok(savingOrJustSaved({dataset:{savedAt:String(performance.now())}}));
assert.ok(!savingOrJustSaved({dataset:{savedAt:String(performance.now()-500)}}));
const movement = { name:'DB Press', sets:3, reps:'6-10', rir:'1-2', _exerciseId:'press' };
const previous = [10,9,8].map(reps=>({weight_kg:60,reps,rpe:8,rpe_source:'reported'}));
let today = [];
const repeatCards = new ExerciseCards(null, {getPreviousLog:()=>({sets:previous}),getExerciseLogs:()=>today});
assert.match(repeatCards.renderLogForm(movement,false), /name="reps"[^>]+value="10"/);
const compareEngine = {currentSession:{day_id:'push'},exerciseLibrary:{press:{paired:true}},
    exerciseHistory:()=>[{day_id:'pull',sets:previous},{day_id:'push',sets:[{set_type:'warmup'}]},
        {day_id:'push',sets:previous}], getExerciseLogs:()=>today};
const compare = new ExerciseCards(null,compareEngine);
today=[{set_type:'warmup'},previous[0],{...previous[1],reps:10}];
assert.match(compare.workingHistory(movement),/Working 2.*up 1 rep/);
assert.match(compare.workingHistory(movement),/2 RIR/);
today[2].weight_kg=62;
assert.doesNotMatch(compare.workingHistory(movement),/up 1 rep/);
assert.match(compare.workingHistory(movement),/62 kg pair/);
today=[{set_type:'warmup'}];
assert.doesNotMatch(compare.workingHistory(movement),/up |down |same reps/);
compareEngine.exerciseHistory=()=>[{day_id:'pull',sets:previous}];
assert.equal(compare.workingHistory(movement),'');
today=[previous[0]];
assert.match(repeatCards.renderLogForm(movement,false), /class="match-result">Last time\n60 kg pair × 9 · 30 kg each/);
assert.match(repeatCards.renderLogForm(movement,false), /name="reps"[^>]+value="9"/);
assert.match(setGuidance(movement,previous,today), /aim for 10 reps/);
today=[{...previous[0],weight_kg:54}];
assert.match(repeatCards.renderLogForm(movement,false), /name="weight"[^>]+value="54"/);
assert.doesNotMatch(setGuidance(movement,previous,today), /Try/);
const full=previous.map(s=>({...s,reps:10}));
assert.match(setGuidance(movement,full,[]), /Repeat cleanly/, '5 kg at 60 kg needs a second qualifying visit');
assert.match(setGuidance(movement,full.map(s=>({...s,weight_kg:100})),[]),/Try one weight step/);
full[0].rpe_source='unknown';
assert.doesNotMatch(setGuidance(movement,full,[]), /increase/);
{
    const {setReference} = await import('./src/core/SetRecord.js');
    const old = {day_id:'A',sets:previous.map(s=>({...s,reps:10,timestamp:'2026-12-09T12:00:00'}))};
    const warm = {day_id:'A',sets:[{set_type:'warmup',weight_kg:35,reps:8,timestamp:'2026-12-16T12:00:00'}]};
    const different = {...old,day_id:'B'};
    const fixture = {state:{day:0},currentSession:{day_id:'A'},protocolData:[{id:'A',title:'Push A',exercises:[movement]}],
        exerciseHistory:()=>[different,warm,old],getExerciseLogs:()=>warm.sets};
    assert.equal(setReference(fixture,'press',[]).match,warm.sets[0]);
    const cards = new ExerciseCards(null,fixture);
    const date = new Date(old.sets[0].timestamp).toLocaleDateString(undefined,{month:'short',day:'numeric'});
    assert.ok(cards.renderLogForm(movement,false).includes('Push A · '+date+'\n60 kg pair'));
    assert.match(cards.renderLogForm(movement,false),/data-use-match\s*>Reuse<\/button>/,'An older matching session is available directly');
    fixture.exerciseHistory = ()=>[{...old,sets:old.sets.slice(0,1)},old];
    const shorter = setReference(fixture,'press',[previous[0]],'work');
    assert.equal(shorter.match,old.sets[1]);
    assert.deepEqual(shorter.progression,[],'Do not join a shorter session to older rows');
    fixture.exerciseHistory = ()=>[different];
    assert.match(cards.renderLogForm(movement,false),/Different split/);
    assert.doesNotMatch(cards.renderLogForm(movement,false),/smallest load increase/);
    assert.match(setGuidance(movement,previous,[]),/Set 2 · aim for 10/);
    assert.doesNotMatch(setGuidance(movement,[...previous,...old.sets],[]),/increase/);
    assert.doesNotMatch(setGuidance(movement,old.sets.map((s,i)=>({...s,weight_kg:40+i})),[]),/increase/);
}

// Home uses the same icons for metric and schedule actions and both directions of paging.
const {Overview} = await import('./src/ui/Overview.js');
const root = { addEventListener(){}, querySelector(){return null;} };
const overview = new Overview(root,workout,null);
overview.render();
assert.match(root.innerHTML,/Record a past activity/);
assert.match(root.innerHTML,/Restore backup/);
// Empty history must respect the same widget choices as recorded history.
assert.equal(root.innerHTML.match(/ov-metric/g)?.length, 2);
assert.equal(root.innerHTML.match(/data-action="date:/g)?.length, 28);
assert.match(root.innerHTML,/ov-volume[\s\S]*ov-run/);
overview.hidden.add(1);
overview.render();
assert.doesNotMatch(root.innerHTML,/ov-metric/);
assert.match(root.innerHTML,/ov-dots/);
overview.hidden.delete(1);
delete workout.isDaySealed;
await workout.setDay(0);
assert.ok(await workout.logExercise(workout.protocolData[0].exercises[0].name,40,8));
overview.render();
assert.match(root.innerHTML,/aria-current="date"/);
assert.doesNotMatch(root.innerHTML,/ov-start/);
assert.equal(root.innerHTML.match(/ui-icon icon-run/g)?.length, 2);
assert.equal(root.innerHTML.match(/ui-icon icon-next/g)?.length, 4);
assert.match(root.innerHTML,/icon-next back/);
assert.match(root.innerHTML,/icon-gym/);
assert.doesNotMatch(root.innerHTML,/undefined|[\u2039\u203a]/);

assert.match(root.innerHTML,/ov-pages/);
// The indicator follows actual scrolling, including drag reversals and overscroll.
const properties = new Map();
const pages = {style:{setProperty:(name,value)=>properties.set(name,Number(value))}};
const track = {clientWidth:200, children:[{}, {}, {}], scrollTo(options){this.target=options.left;}};
const reduced = {matches:false};
window.matchMedia=()=>reduced;
root.querySelector=selector=>({'.ov-pages':pages,'.ov-track':track})[selector];
overview.render();
const pageIndicator=()=>[properties.get('--page'),properties.get('--stretch')];
assert.deepEqual(pageIndicator(),[0,1]);
overview.act('step:1');
assert.equal(track.target,200);
assert.deepEqual(pageIndicator(),[0,1], 'A smooth scroll must not jump to its destination');
function swipe(left) {
    track.scrollLeft=left;
    track.onscroll();
    return pageIndicator();
}
assert.deepEqual(swipe(100),[.5,2]);
assert.deepEqual(swipe(50),[.25,1.75]);
assert.deepEqual(swipe(-10),[0,1]);
assert.deepEqual(swipe(200),[1,1]);
reduced.matches=true;
assert.deepEqual(swipe(250),[1,1]);
overview.act('step:1');
assert.equal(track.scrollLeft,400);
assert.deepEqual(pageIndicator(),[2,1]);
root.querySelector=()=>null;
const initialView=workout.getScheduleView();
for(const [entry,title] of [[{kind:'rest',recovery:true},'Recovery'],[{kind:'rest'},'Rest'],[{kind:'run',title:'Intervals'},'Intervals'],[null,'Available']]){
    overview.engine=Object.create(workout);
    overview.engine.getScheduleView=()=>({...initialView,entries:entry?[{...entry,date:workout.storage.getDateKey(),status:'planned'}]:[]});
    overview.render();
    assert.ok(root.innerHTML.split('</button>')[0].includes(title));
}

// Use the real local save and refresh events with a small mounted form fixture.
environment();
const flow = await engine();
const lift = flow.protocolData[0].exercises[0];
const rows = [];
const list = {replaceChildren(){rows.length=0;},insertAdjacentHTML(_,html){rows.push(html);}};
const section = {querySelector:s=>s==='.logged-sets'?list:{},querySelectorAll:()=>[]};
const fields = {weight:{value:'40'}, reps:{value:'8'}, phase:{value:'work'}, rir:{value:'2'}};
const saveButton = {}, phaseTitle = {}, attributes = new Set();
const mockClassList = { toggle(){}, contains(){return false;} };
fields.weight.classList = fields.reps.classList = mockClassList;
const form = {dataset:{exercise:lift._exerciseId,next:'0',saving:'true'},elements:fields,closest:()=>section,
    removeAttribute: key=>attributes.delete(key), hasAttribute:key=>attributes.has(key),
    toggleAttribute:(key,on)=>on ? attributes.add(key) : attributes.delete(key),
    querySelectorAll:()=>[],
    querySelector:s=>s==='.set-target'?section:s.includes('aria-invalid')?null:
        s==='.save-set-btn'?saveButton:s.includes('phase')?phaseTitle:{classList:mockClassList}};
document.addEventListener=()=>{};
document.activeElement=fields.reps;
let rebuilds=0, updates=0;
// DOM order can put a different pending exercise first.
const queued = {dataset:{exercise:flow.protocolData[0].exercises[1]._exerciseId,next:'0',saving:'true'}};
const ui = Object.assign(Object.create(Kai.prototype),{
    engine:flow, exerciseCards:new ExerciseCards(null,flow),
    els:{cards:{querySelector:()=>queued,querySelectorAll:()=>[queued,form]}},render(){rebuilds++;},updateCompletionState(){updates++;}
});
ui.renderedKey=ui.cardKey();
ui.setupListeners();
const agenda = new EventTarget();
const home = new Overview(root,flow,agenda);
home.render();
assert.match(root.innerHTML,/data-action="open:0"/);
assert.ok(await flow.logSet(lift._exerciseId,40,8,8));
assert.equal(rows.length,1);
assert.match(rows[0],/2 RIR/);
assert.equal(fields.rir.value,'');
assert.equal(form.dataset.next,'1');
assert.equal(queued.dataset.next,'0','A different pending set keeps its own draft and guard');
assert.equal(document.activeElement,fields.reps);
await flow.refresh();
assert.equal(rebuilds,0,'Saving and unchanged refresh keep all cards mounted');
assert.equal(updates,2);
home.render();
assert.ok(root.innerHTML.includes(lift.name+' · Working set 2 of 3'));
assert.equal(phaseTitle.textContent,'Working set 2 of 3');
assert.equal(saveButton.title,'Log working set 2 of 3');
assert.equal(saveButton.textContent,'Log set');
let request;
agenda.addEventListener('agenda:open-workout',e=>{request=e.detail;});
home.act('resume:0');
assert.deepEqual(request,{day:0,cycleId:flow.cycleId,resume:true});
const carriedHome=Object.create(flow);
carriedHome.getScheduleView=()=>({...initialView,entries:[
    {kind:'gym',day:0,cycleId:flow.cycleId,status:'started',date:'2020-01-02'},
    {kind:'rest',date:flow.storage.getDateKey(),status:'planned'}
]});
new Overview(root,carriedHome,agenda).render();
assert.ok(root.innerHTML.includes('Rest') && root.innerHTML.includes('resume:0'),'An unfinished session keeps its Resume action alongside today’s plan');
fields.weight.value='48';
form.dataset.editedWhileSaving='true';
assert.ok(await flow.logSet(lift._exerciseId,42,7));
assert.equal(fields.weight.value,'48','A newer draft survives a pending save');
assert.equal(rows.length,2);
assert.equal(rebuilds,0);
const originalSet=flow.getExerciseLogs(lift._exerciseId)[0];
flow.getExerciseLogs(lift._exerciseId)[0]={...originalSet,reps:9};
assert.notEqual(ui.cardKey(),ui.renderedKey,'An external correction with the same set count needs a refresh');
flow.getExerciseLogs(lift._exerciseId)[0]=originalSet;

let scrolled, focused=false;
const app={scrollTop:90,scrollTo(opts){scrolled=opts;}};
document.getElementById=id=>id==='app'?app:null;
let opened;
const resumeUI={engine:flow,toggleCard(card){opened=card.id;},els:{header:{getBoundingClientRect:()=>({bottom:80})},cards:{
    querySelector(selector){
        assert.equal(selector,'#ex-0-0');
        return {id:'ex-0-0',getBoundingClientRect:()=>({top:300}),querySelector:()=>({focus:opts=>{focused=opts.preventScroll;}})};
    }
}}};
assert.ok(Kai.prototype.resumeExercise.call(resumeUI));
assert.deepEqual(scrolled,{top:298,behavior:'instant'});
assert.ok(focused);
assert.equal(opened,'ex-0-0');

environment();
const {HistoryPanel} = await import('./src/ui/HistoryPanel.js');
const session = await engine();
const [press,squat] = session.protocolData[0].exercises;
const sessionHome = new Overview(root,session,agenda);
const exerciseUI = new ExerciseCards(null,session);
const sheet = () => exerciseUI.renderLogForm(squat,false);
assert.match(sheet(), /Log warm-up/);
await session.logSet(press._exerciseId,40,8);
mock.timers.tick(1000);
await session.logSet(squat._exerciseId,20,10,null,'warmup');
await session.logSet(squat._exerciseId,35,8,null,'ramp');
assert.match(sheet(), /Log working set 1 of 3/);
assert.match(sheet(), /class="set-target" hidden/);
for(let i=0;i<3;i++) await session.logSet(squat._exerciseId,70,7);
assert.match(sheet(), /3 of 3 working sets logged/);
assert.doesNotMatch(sheet(), /class="set-target" hidden/);
assert.match(sheet(), /Add extra set/);
assert.ok(sheet().includes('Next · '+press.name));
assert.match(sheet(), /Working 1<\/span>/);
assert.equal(session.getSessionStatus(0),'In progress');
assert.equal((await engine()).resumeSlot(0),0,'Resume skips the automatically checked exercise');
await session.toggleComplete('ex-0-1',0);
sessionHome.render();
assert.ok(root.innerHTML.includes(squat.name+' · 3 of 3 working sets logged'));
assert.equal((await engine()).resumeSlot(0),1,'Latest unfinished exercise survives reload');
await session.setDay(1);
sessionHome.render();
assert.ok(root.innerHTML.includes(squat.name+' · 3 of 3 working sets logged'),'Browsing another split preserves the target');
await session.setDay(0);
const last = session.getExerciseLogs(squat._exerciseId).at(-1);
await session.editSet(squat._exerciseId,5,70,7,last,session.currentSession.session_id,'ramp');
assert.match(sheet(), /Log working set 3 of 3/);
assert.match(sheet(), /class="set-target" hidden/);
const originalWrite = session.storage.mutateWorkout;
session.storage.mutateWorkout = async () => { throw new Error('test interruption'); };
assert.equal(await session.logSet(squat._exerciseId,80,6),false);
session.storage.mutateWorkout = originalWrite;
assert.match(sheet(), /Log working set 3 of 3/,'A failed write leaves the last working set due');
await session.toggleComplete('ex-0-1',0);
assert.equal(session.resumeSlot(0),0);
const replacement = session.getSwapOptions(press._exerciseId)[0];
await session.swapExercise(0,0,replacement.id);
assert.ok(await session.toggleSkip(0,0));
assert.equal(session.resumeSlot(0),2,'Skip the replaced and checked slots');
assert.ok(await session.toggleSkip(0,0));
await session.logSet(replacement.id,45,9);
const oldCreate=document.createElement;
document.createElement=()=>({children:[],textContent:'',replaceChildren(){this.children=[];},append(...els){this.children.push(...els);}});
async function historyText(instance) {
    const list=document.createElement();
    HistoryPanel.prototype.renderSessions.call({engine:instance},list,await instance.exportHistory());
    const flatten=node=>[node.textContent,...node.children.map(flatten)].join(' ');
    const text=flatten(list);
    for (const result of ['40 kg pair × 8 · 20 kg each','45 kg × 9','20 kg × 10']) assert.equal(text.split(result).length,2,result+' visible exactly once');
    return text;
}
assert.match(await historyText(session),/In progress/);
await session.finishSession();
assert.equal(session.resumeSlot(0),undefined);
assert.match(await historyText(await engine()),/Also performed.*Low Incline DB Press/);
await session.reopenLastDay();
assert.match(await historyText(session),/In progress/);
await session.restartCycle();
assert.match(await historyText(session),/Saved sets/);
document.createElement=oldCreate;

environment();
const finishing=await engine();
const finishHome=new Overview(root,finishing,agenda);
const summaryCards=new ExerciseCards(null,finishing);
const activeLift=finishing.protocolData[0].exercises[0]._exerciseId;
await finishing.logSet(activeLift,10,5,null,'warmup');
await finishing.logSet(activeLift,40,8);
assert.ok(await finishing.toggleSkip(0,1));
assert.ok(await finishing.reorderExercise(0,4,3));
for(const slot of [0,2,3]) await finishing.toggleComplete('ex-0-'+slot,0);
finishHome.render();
assert.match(root.innerHTML,/resume:0/,'Automatically counted sessions are still editable');
assert.match(root.innerHTML,/3 of 6 checked · 1 skipped/);
const beforeRun=finishing.getScheduleView();
finishing.getScheduleView=()=>({...beforeRun,entries:[
    {kind:'activity',extraRun:true,status:'completed',title:'Regular run',date:finishing.storage.getDateKey()},
    ...beforeRun.entries
]});
finishHome.render();
assert.match(root.innerHTML,/Regular run/);
assert.match(root.innerHTML,/resume:0/,'A same-day run keeps the counted gym shortcut');
delete finishing.getScheduleView;
const nextSlot=finishing.getExerciseOrder(0).find(slot=>![0,1,2,3].includes(slot));
assert.ok(root.innerHTML.includes(finishing.protocolData[0].exercises[nextSlot].name));
assert.ok(await finishing.finishSession());
const receipt=summaryCards.completionSummary(finishing.getLastCompletion());
assert.match(receipt,/5 exercises · 1 skipped · 1 working set logged/);
assert.match(receipt,/4 checked without logged working sets/);
assert.match(receipt,/data-undo-completion/);
assert.match(receipt,/Continue to Pull A/);
assert.doesNotMatch(receipt,/undo-workout-btn/,'Sealed session already has an Undo button');
for (let day=1;day<4;day++) {
    await finishing.continueWorkout();
    assert.equal(finishing.state.day,day);
    if(day===3) await finishing.logSet(finishing.protocolData[day].exercises[0]._exerciseId,30,9);
    assert.ok(await finishing.finishSession());
}
const rollover=summaryCards.completionSummary(finishing.getLastCompletion());
assert.match(rollover,/Pull B complete/);
assert.match(rollover,/1 working set logged/);
assert.match(rollover,/Continue to Push A/);
assert.match(rollover,/undo-workout-btn/);
assert.ok(await finishing.reopenLastDay());
assert.equal(finishing.state.day,3);
console.log('Workout flow: stable form, session resume, skipped exercises, working sets and cycle rollover OK');

const stepped = [70,90,90].map(weight_kg=>({weight_kg,reps:10,rpe_source:'unreported'}));
assert.match(setGuidance(movement,stepped,[]),/All sets clean/, 'Unreported effort requires confirmation');
assert.match(setGuidance(movement,[],[{weight_kg:100,reps:4}]),/below 6-10/);
assert.match(setGuidance({...movement,reps:'10-15'},[{weight_kg:40,reps:9}],[]),/lighter/);
assert.doesNotMatch(setGuidance(movement,[{weight_kg:90,reps:6}],[]),/lighter/);
const {recoveryData,recoveryHint}=await import('./src/ui/PhoneGarmin.js');
const now=new Date(2026,11,15,8);
const report={date:'2026-12-15',weeklyAvg:42,balancedLow:50,sleep:58,secret:'ignore'};
const fresh=recoveryData(report,now);
assert.equal('secret' in fresh,false);
assert.match(recoveryHint(fresh,now),/HRV.*58/);
assert.equal(recoveryHint({...fresh,weeklyAvg:50,sleep:60},now),'');
assert.equal(recoveryHint(fresh,new Date(2026,11,15,21)),'');
assert.equal(recoveryData({...report,date:'2026-12-14'},now),null);
assert.equal(recoveryData({date:report.date,weeklyAvg:30,sleep:0},now),null);
assert.equal(recoveryHint(fresh,new Date(2026,11,16,1)),'');

// First HTTPS visit and the activity relay request.
{
    environment();
    const { SettingsPanel } = await import('./src/ui/SettingsPanel.js');
    const control = () => ({ value:'', setAttribute() {}, focus() {},
        addEventListener(event, listener) { this[event] = listener; } });
    const controls = new Map();
    const form = {
        elements: { endpoint:control(), code:control() },
        closest() { return null; },
        querySelector(selector) {
            if (!controls.has(selector)) controls.set(selector, control());
            return controls.get(selector);
        },
        addEventListener(event, listener) { if (event === 'submit') this.submit = listener; }
    };
    const syncStatus = form.querySelector('[role=status]');
    const change = form.querySelector('[data-change-phone]');
    const forget = form.querySelector('[data-forget-phone]');
    const state = form.querySelector('[data-phone-state]');
    const row = { querySelector: () => form, append(child) { assert.equal(child, form); } };
    let dialog;
    const element = () => ({
        innerHTML: '', setAttribute() {}, addEventListener() {},
        querySelector(selector) {
            if (selector === '#garmin-settings-row' && this.innerHTML.includes('id="garmin-settings-row"')) return row;
            if (selector === 'button') return this.cancel ||= control();
            if (selector === '.agenda-dialog-panel') return { append: child => {
                assert.equal(child, form);
                dialog = this;
            } };
            return null;
        }
    });
    document.createElement = element;
    document.getElementById = id => id === 'garmin-action-btn' ? null : element();
    document.body = { dataset:{ view:'home' }, appendChild() {} };
    document.querySelector = () => null;
    document.querySelectorAll = () => [];
    globalThis.location = new URL('https://dashboard.example/');
    const settings = new SettingsPanel(null, null, { StorageManager: { getLightState: () => null } });
    assert.match(settings.els.panel.innerHTML, /Garmin Sync/, 'First visit to the HTTPS dashboard shows Garmin Sync');
    assert.match(row.innerHTML, /Private relay URL/);
    assert.match(row.innerHTML, /Phone sync code/);
    assert.equal(form.elements.endpoint.value, '', 'First visit requires the user to enter their relay address');
    assert.match(await settings.refreshActivities(), /Preferences/, 'Pull cannot submit an unconfigured form');
    assert.equal(state.textContent, 'Not connected');
    const cancelled = settings.refreshActivities({home:true});
    form.elements.code.value = 'unfinished';
    dialog.cancel.onclick();
    assert.match(await cancelled, /cancelled/);
    assert.equal(form.elements.code.value, '');

    let relayRequest;
    globalThis.fetch = async (url, options) => {
        relayRequest = { url, options };
        return { status: 401 };
    };
    form.elements.endpoint.value = 'https://relay.example';
    form.elements.code.value = 'synthetic-invalid-code-for-testing';
    await form.submit({ preventDefault() {} });
    assert.equal(relayRequest.url.href, 'https://relay.example/activities');
    assert.equal(relayRequest.options.method, 'POST');
    assert.equal(relayRequest.options.headers['Content-Type'], 'application/json');
    assert.equal(relayRequest.options.body, '{}', 'Cloud Run needs a body so clients send a content length');
    assert.equal(form.elements.code.value, '');
    assert.equal(syncStatus.textContent, 'Check your private sync access code.');
    let cache;
    settings.engine.StorageManager.setLightState = (_, value) => (cache = value);
    settings.engine.setGarminActivities = items => { settings.engine.garminActivities = items; };
    form.elements.code.value = 'synthetic-valid-code-for-testing-only';
    for (const [status, reason, message] of [
        [403, null, /relay denied access/],
        [503, 'relay_unconfigured', /missing its configuration/],
        [503, 'garmin_access', /Garmin rejected/],
        [503, 'garmin_rate_limited', /limiting requests/],
        [503, 'garmin_unavailable', /Garmin is unavailable/]
    ]) {
        globalThis.fetch = async (_, options) => {
            assert.equal(options.headers.Authorization, 'Bearer synthetic-valid-code-for-testing-only');
            return { status, ok:false, json:async () => ({ reason }) };
        };
        await form.submit({ preventDefault() {} });
        assert.match(syncStatus.textContent, message);
        assert.equal(cache, undefined);
        assert.equal(form.elements.code.value, '', 'The retry uses the in-memory code');
    }
    const sync = async (activities, failed = []) => {
        globalThis.fetch = async url => url.pathname === '/activities'
            ? { ok:true, json:async () => ({ activities, failed }) } : { ok:false };
        await form.submit({ preventDefault() {} });
        return syncStatus.textContent;
    };
    const run = { id:'1', kind:'run', started:'2026-12-23T09:00:00' };
    settings.engine.protocolData = [{ title:'Push B' }];
    const lift = { id:'2', kind:'strength', started:'2026-12-22T18:00:00', split:'Push B' };
    assert.match(await sync([run, lift]), /Imported 2 new/);
    const transfer = settings.watchTransfer;
    assert.equal(transfer.connected, true);
    assert.equal(state.textContent, 'Connected');
    assert.equal(form.querySelector('[data-phone-fields]').hidden, true);
    assert.match(form.querySelector('[data-phone-age]').textContent, /Last sync/);
    assert.equal(transfer.origin, 'https://relay.example');
    const workout = Uint8Array.of(1,2,3);
    globalThis.fetch = async (url, options) => {
        assert.equal(url.href, 'https://relay.example/watch/workout.fit');
        assert.equal(options.method, 'POST');
        assert.equal(options.headers.Authorization, 'Bearer synthetic-valid-code-for-testing-only');
        assert.equal(options.headers['Content-Type'], 'application/octet-stream');
        assert.equal(options.cache, 'no-store');
        assert.equal(options.redirect, 'error');
        assert.equal(options.credentials, 'omit');
        assert.equal(options.body, workout);
        return {ok:true, json:async () => ({code:'00012345',expiresIn:600})};
    };
    assert.equal(await transfer.send(workout, ''), '00012345');
    assert.doesNotMatch(JSON.stringify(cache), /00012345|synthetic-valid/);
    globalThis.fetch = async () => ({ok:true, json:async () => ({code:'bad', expiresIn:600})});
    await assert.rejects(transfer.send(workout, ''), /valid watch code/);
    globalThis.fetch = async () => ({status:404});
    await assert.rejects(transfer.send(workout, ''), /watch update/);
    // Never submit a manually entered secret or file to a stale saved relay.
    let leaked = false;
    globalThis.fetch = async () => { leaked = true; return {status:401}; };
    for (const address of ['https://other.invalid','https://relay.example/path',
        'https://user@relay.example','https://relay.example/?query','https://relay.example/#hash','']) {
        form.elements.endpoint.value = address;
        await assert.rejects(transfer.send(workout, 'another-relay-private-code-for-testing'));
        assert.equal(leaked, false, 'Block stale upload when the configured URL changes');
        assert.equal(transfer.origin, null);
    }
    form.elements.endpoint.value = 'https://relay.example/';
    assert.equal(transfer.connected, true);
    form.elements.endpoint.value = 'https://relay.example';
    assert.match(await sync([lift, run]), /No new activities.*Run 2026-12-23.*Strength 2026-12-22/);
    assert.match(await sync([]), /No runs or strength activities returned/);
    assert.equal(cache.activities.length, 2);
    assert.equal(cache.activities.find(item => item.id === '2').split, 'Push B');
    assert.match(await sync([run], ['strength']), /Strength unavailable/);
    assert.equal(settings.engine.garminActivities.length, 2);

    // A pull may reuse a confirmed session, never credentials being edited.
    let pulls = 0;
    globalThis.fetch = async url => {
        if (url.pathname !== '/activities') return { ok:false };
        pulls++;
        return { ok:true, json:async () => ({ activities:[{ ...run, id:'3' }], failed:[] }) };
    };
    form.elements.endpoint.value = 'https://other.example';
    assert.match(await settings.refreshActivities(), /Preferences/);
    form.elements.endpoint.value = 'https://relay.example/';
    form.elements.code.value = 'unfinished';
    assert.match(await settings.refreshActivities(), /Preferences/);
    assert.equal(pulls, 0);
    form.elements.code.value = '';
    const pendingPull = settings.refreshActivities();
    assert.match(await settings.refreshActivities(), /in progress/);
    assert.match(await pendingPull, /Imported 1 new activity/);
    assert.equal(pulls, 1);
    assert.equal(cache.activities.length, 3);
    assert.match(await settings.refreshActivities(), /No new activities/);
    globalThis.fetch = async () => ({ status:503, ok:false, json:async () => ({reason:'garmin_unavailable'}) });
    assert.match(await settings.refreshActivities({home:true}), /unavailable/);
    assert.ok(dialog.hidden, 'A service failure does not need new credentials');
    assert.equal(cache.activities.length, 3);
    // Replacing a working connection is transactional, including same-relay code changes.
    const originalCache = structuredClone(cache);
    const store = settings.engine.StorageManager;
    const save = store.setLightState;
    for (const failure of [401, 403, 503, 'malformed', 'partial', 'storage']) {
        change.click();
        form.elements.code.value = 'replacement-for-synthetic-test-only';
        globalThis.fetch = async () => ({status:failure, ok:typeof failure === 'string',
            json:async () => ({activities:failure === 'malformed' ? null : [], failed:failure === 'partial' ? ['run'] : []})});
        if (failure === 'storage') store.setLightState = () => false;
        await form.submit({preventDefault() {}});
        store.setLightState = save;
        assert.deepEqual(cache, originalCache);
        assert.equal(form.elements.code.value, '');
        assert.equal(transfer.connected, false, 'An unfinished change cannot authorize uploads');
        change.click(); // Cancel the replacement.
        assert.equal(transfer.connected, true, 'Keep the previous connection after ' + failure);
        globalThis.fetch = async (url, options) => {
            assert.equal(url.origin, 'https://relay.example');
            assert.equal(options.headers.Authorization, 'Bearer synthetic-valid-code-for-testing-only');
            return {ok:true, json:async () => ({activities:[], failed:[]})};
        };
        assert.match(await settings.refreshActivities(), /No runs/);
    }
    globalThis.fetch = async () => ({status:503, ok:false, json:async () => ({})});
    form.elements.endpoint.value = 'https://other.example';
    form.elements.code.value = 'different-synthetic-code-for-testing';
    await form.submit({ preventDefault() {} });
    assert.match(await settings.refreshActivities(), /Preferences/, 'A failed switch must stay manual');
    form.elements.endpoint.value = 'https://relay.example';
    assert.match(await settings.refreshActivities(), /Preferences/, 'Do not reuse another origin’s code');
    form.elements.code.value = 'synthetic-valid-code-for-testing-only';
    await sync([run]);
    globalThis.fetch = async () => ({ status:403 });
    assert.match(await settings.refreshActivities({home:true}), /denied/);
    assert.ok(dialog.hidden, 'A dashboard permission error is not an expired code');
    assert.match(await settings.refreshActivities(), /Preferences/, 'Do not retry denied access on pull');

    assert.equal(transfer.connected, false, 'An activity denial also blocks automatic watch uploads');
    for (const status of [403, 503]) {
        form.elements.code.value = 'unconfirmed-replacement-code-for-testing';
        globalThis.fetch = async () => ({ status, ok:false, json:async () => ({}) });
        await form.submit({ preventDefault() {} });
        globalThis.fetch = async () => { throw Error('Unexpected request with a rejected code'); };
        assert.equal(transfer.connected, false);
        await assert.rejects(transfer.send(workout, ''), /full phone sync code/);
        assert.match(await settings.refreshActivities(), /Preferences/);
    }
    for (const status of [401, 403]) {
        form.elements.code.value = 'synthetic-valid-code-for-testing-only';
        await sync([run]);
        assert.equal(transfer.connected, true);
        globalThis.fetch = async () => ({status});
        await assert.rejects(transfer.send(workout, ''), /phone sync code|cannot use/);
        assert.equal(transfer.connected, false);
        assert.match(await settings.refreshActivities(), /Preferences/);
        globalThis.fetch = async (url, options) => {
            assert.equal(url.pathname, '/watch/workout.fit');
            assert.equal(options.headers.Authorization, 'Bearer synthetic-export-only-code-for-testing');
            return {ok:true, json:async () => ({code:'00012345',expiresIn:600})};
        };
        assert.equal(await transfer.send(workout, 'synthetic-export-only-code-for-testing'), '00012345');
        assert.equal(transfer.connected, false, 'Export-only input never authorizes activity sync');
        assert.match(await settings.refreshActivities(), /Preferences/);
    }

    // A Home pull gets one reconnect prompt for an expired code and reuses the real form.
    form.elements.endpoint.value = 'https://RELAY.example/';
    form.elements.code.value = 'synthetic-valid-code-for-testing-only';
    await sync([run]);
    globalThis.fetch = async () => ({status:401});
    const reconnect = settings.refreshActivities({home:true});
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(dialog.hidden, false);
    assert.equal(form.elements.endpoint.value, 'https://relay.example');
    assert.equal(transfer.connected, false);
    form.elements.code.value = 'replacement-for-synthetic-test-only';
    await form.submit({preventDefault() {}});
    assert.equal(dialog.hidden, false, 'Keep a failed attempt open for correction');
    assert.equal(form.elements.code.value, '');
    form.elements.code.value = 'synthetic-valid-code-for-testing-only';
    await sync([run]);
    assert.match(await reconnect, /Connected.*No new activities/);
    assert.ok(dialog.hidden);
    assert.equal(transfer.connected, true);

    // A delayed activity response cannot revive a code rejected by watch transfer.
    let releasePull;
    globalThis.fetch = async url => url.pathname === '/activities'
        ? new Promise(resolve => { releasePull = resolve; }) : {status:401};
    const slow = settings.refreshActivities();
    await assert.rejects(transfer.send(workout, ''), /phone sync code/);
    releasePull({ok:true, json:async () => ({activities:[], failed:[]})});
    await slow;
    assert.equal(transfer.connected, false);
    assert.equal(state.textContent, 'Not connected');

    const abandoned = settings.refreshActivities({home:true});
    form.elements.code.value = 'synthetic-valid-code-for-testing-only';
    const inFlight = form.submit({preventDefault() {}});
    assert.equal(state.textContent, 'Connecting…');
    dialog.cancel.onclick();
    releasePull({ok:true, json:async () => ({activities:[], failed:[]})});
    await inFlight;
    assert.match(await abandoned, /cancelled/);
    assert.equal(transfer.connected, false);

    // Forget removes the address and active authorization, never the imported history.
    const beforeForget = structuredClone(cache.activities);
    form.elements.endpoint.value = 'https://new-relay.example';
    form.elements.code.value = 'synthetic-valid-code-for-testing-only';
    await sync([]);
    assert.equal(transfer.origin, 'https://new-relay.example');
    assert.deepEqual(cache.activities, beforeForget, 'Changing the relay keeps older imports');
    store.setLightState = () => false;
    forget.click();
    assert.equal(transfer.connected, true, 'A failed Forget does not claim success');
    store.setLightState = save;
    forget.click();
    assert.deepEqual(cache.activities, beforeForget);
    assert.deepEqual(settings.engine.garminActivities, beforeForget);
    assert.equal(cache.origin, undefined);
    assert.equal(transfer.origin, null);
    assert.equal(form.elements.endpoint.value, '');
    assert.equal(forget.hidden, true);
    store.getLightState = () => cache;
    const disconnected = new SettingsPanel(null, null, settings.engine);
    assert.equal(state.textContent, 'Not connected');
    assert.equal(disconnected.watchTransfer.connected, false);
    assert.equal(form.elements.endpoint.value, '');
    assert.deepEqual(settings.engine.garminActivities, beforeForget);
    form.elements.endpoint.value = 'https://relay.example';
    form.elements.code.value = 'synthetic-valid-code-for-testing-only';
    await sync([]);
    assert.deepEqual(cache.activities, beforeForget, 'A limited pull after Forget keeps old imports');
    assert.doesNotMatch(JSON.stringify(cache), /synthetic|replacement/);
    globalThis.fetch = () => new Promise(resolve => { releasePull = resolve; });
    const anotherTab = disconnected.refreshActivities({home:true});
    cache = { activities: beforeForget };
    window.dispatchEvent(Object.assign(new Event('storage'), { key:'hv3_phone_garmin' }));
    releasePull({ok:true, json:async () => ({activities:[], failed:[]})});
    assert.match(await anotherTab, /stopped/);
    assert.equal(disconnected.watchTransfer.connected, false);
    assert.equal(cache.origin, undefined, 'A late response cannot restore a forgotten relay');

    // Exercise the Preferences submission through real workout transactions and
    // the same activity view used by Home and Calendar.
    for (const localFirst of [true, false]) {
        const storage = environment();
        const dashboard = await engine();
        const date = dashboard.storage.getDateKey();
        for (const offset of [2, 1]) {
            const day = 2 - offset;
            assert.ok(await dashboard.applySchedule(dashboard.previewSchedule({ type:'recordGym',
                id:`${dashboard.cycleId}:${day}`, date:`2026-12-${15 - offset}` })));
        }
        const push = `${dashboard.cycleId}:2`;
        const exercise = dashboard.protocolData[2].exercises[0]._exerciseId;
        if (localFirst) assert.ok(await dashboard.logSet(exercise, 35, 8));
        const savedLogs = structuredClone(dashboard.logs);
        const stale = await engine();
        new SettingsPanel(null, null, dashboard);
        form.elements.endpoint.value = 'https://relay.example';
        form.elements.code.value = 'synthetic-valid-code-for-testing-only';
        const states = [];
        window.addEventListener('network:state_change', event => states.push(event.detail.state));
        const importRows = [
            { id:'71', kind:'strength', started:date + 'T18:00:00', split:'Push B' },
            { id:'72', kind:'run', started:date + 'T07:30:00' },
            { id:'73', kind:'run', started:'2026-12-10T09:00:00', norwegian:true }
        ];
        globalThis.fetch = async () => ({ status:503, ok:false, json:async () => ({ reason:'garmin_rate_limited' }) });
        await form.submit({ preventDefault() {} });
        assert.match(syncStatus.textContent, /limiting requests/);
        assert.deepEqual(states, ['SYNCING', 'CACHED']);
        assert.deepEqual(dashboard.logs, savedLogs);
        if (localFirst) {
            const applySchedule = dashboard.applySchedule;
            dashboard.applySchedule = async () => false;
            assert.match(await sync(importRows), /Imported 3 new.*Sync again to retry saving/s);
            assert.deepEqual(JSON.parse(storage.get('hv3_phone_garmin')).pendingRuns, ['73']);
            dashboard.applySchedule = applySchedule;
            assert.match(await sync(importRows), /No new activities.*Auto-recorded 4x4 sessions: 1/s);
        } else {
            assert.match(await sync(importRows), /Imported 3 new.*Auto-recorded 4x4 sessions: 1/s);
        }
        assert.deepEqual(states.slice(-2), ['SYNCING', 'LIVE']);
        let view = dashboard.getScheduleView();
        assert.equal(view.currentDay, 3, 'Garmin completion advances Push B to Pull B');
        assert.equal(view.planning.lastRunDate, '2026-12-10', 'Only the confirmed 4×4 moves the cadence');
        assert.equal(view.entries.find(e => e.id === push).status, 'completed');
        assert.equal(view.garmin.linkedWorkouts.get(push).id, '71');
        assert.deepEqual(view.completedActivities.filter(e => e.date === date).map(e => e.kind).sort(), ['gym','run']);
        assert.equal(view.averages[0].gym.count, 3);
        assert.equal(view.averages[0].run.count, 2);
        assert.deepEqual(dashboard.logs, savedLogs);
        assert.equal(await stale.logSet(exercise, 40, 8), false, 'A stale partial write cannot reopen Garmin completion');
        const cacheBeforeFailure = storage.get('hv3_phone_garmin');
        globalThis.fetch = async () => ({ status:503, ok:false, json:async () => ({ reason:'garmin_unavailable' }) });
        await form.submit({ preventDefault() {} });
        assert.equal(storage.get('hv3_phone_garmin'), cacheBeforeFailure);
        assert.match(await sync(importRows), /No new activities/);
        const { protocol } = await import('./test_helpers.mjs');
        globalThis.fetch = async () => ({ ok:true, json:async () => structuredClone(protocol) });
        const reloaded = await engine();
        new SettingsPanel(null, null, reloaded);
        view = reloaded.getScheduleView();
        assert.equal(view.currentDay, 3);
        assert.equal(view.averages[0].gym.count, 3);
        assert.equal(view.averages[0].run.count, 2);
        assert.equal(view.garmin.linkedWorkouts.get(push).id, '71');
        assert.deepEqual(reloaded.logs, savedLogs);
        assert.ok(!storage.get('hv3_phone_garmin').includes('synthetic-valid-code'));
    }

    // Before the relay supplied split names, Calendar could save an exact link
    // while the dashboard still had only a partial checklist in IndexedDB.
    const { WorkoutEngine } = await import('./src/core/WorkoutEngine.js');
    const { protocol } = await import('./test_helpers.mjs');
    {
        const storage=environment();
        const phone=await engine();
        const date=phone.storage.getDateKey();
        new SettingsPanel(null,null,phone);
        form.elements.endpoint.value='https://relay.example';
        form.elements.code.value='synthetic-valid-code-for-testing-only';
        const activity={id:'448',kind:'strength',started:date+'T12:06:00',split:'Push A'};
        await sync([activity]);
        assert.equal(phone.summaries.length,1);
        assert.equal(phone.logs.length,0);
        let detailCalls=0, recoveries=0;
        const states=[];
        window.addEventListener('network:state_change',e=>states.push(e.detail.state));
        globalThis.fetch=async (url,options)=>{
            if (url.pathname==='/activities') return {ok:true,json:async()=>({activities:[activity,run],failed:[],strengthSets:true})};
            if (url.pathname==='/recovery') { recoveries++; return {ok:false}; }
            assert.equal(url.href,'https://relay.example/strength-sets');
            assert.equal(options.headers.Authorization,'Bearer synthetic-valid-code-for-testing-only');
            assert.deepEqual(JSON.parse(options.body),{ids:['448']});
            assert.equal(options.cache,'no-store');
            assert.equal(options.redirect,'error');
            assert.equal(options.credentials,'omit');
            detailCalls++;
            if (detailCalls===1) return {ok:true,json:async()=>({details:[],reason:'garmin_rate_limited'})};
            if (detailCalls===2) return {ok:true,json:async()=>({details:[],missing:1})};
            const sets=[{pair:[0,9],step:0,reps:12,kg:25},{pair:[0,9],step:2,reps:8,kg:56.5}];
            return {ok:true,json:async()=>({details:[{id:'448',sets}]})};
        };
        await form.submit({preventDefault(){}});
        assert.match(syncStatus.textContent,/limiting requests/);
        assert.equal(states.at(-1),'CACHED');
        assert.equal(recoveries,0);
        assert.equal(phone.logs.length,0);
        await form.submit({preventDefault(){}});
        assert.match(syncStatus.textContent,/watch files were unavailable/);
        assert.equal(recoveries,1,'An isolated missing original must not block other Garmin data');
        await form.submit({preventDefault(){}});
        assert.match(syncStatus.textContent,/2 Garmin sets/);
        assert.equal(states.at(-1),'LIVE');
        assert.deepEqual(phone.logs[0].sets.map(s=>s.weight_kg),[25,56.5]);
        assert.equal(phone.summaries.length,1);
        assert.doesNotMatch(storage.get('hv3_phone_garmin'),/56\.5|synthetic-valid/);
        await form.submit({preventDefault(){}});
        assert.equal(detailCalls,3,'Already saved details must not cause another download');
        assert.equal((await phone.exportHistory()).logs[0].sets.length,2);
    }
    const bootPhone = async () => {
        globalThis.fetch = async () => ({ ok:true, json:async () => structuredClone(protocol) });
        const phone = new WorkoutEngine();
        new SettingsPanel(null, null, phone);
        await phone.init();
        new Overview(root, phone, null).render();
        return phone;
    };
    const seedPartial = async (withSet = true) => {
        environment();
        const original = await engine();
        for (const day of [0, 1]) {
            assert.ok(await original.applySchedule(original.previewSchedule({ type:'recordGym',
                id:original.cycleId + ':' + day, date:'2026-12-' + (12 + day) })));
        }
        assert.ok(await original.toggleComplete('ex-2-0', 2));
        if (withSet) assert.ok(await original.logSet(original.protocolData[2].exercises[1]._exerciseId, 42, 7));
        return original;
    };
    const watch = { id:'712', kind:'strength', started:'2026-12-15T10:00:00', norwegian:false };
    const cacheWatch = (phone, link) => {
        phone.storage.setLightState('hv3_phone_garmin', { origin:'https://relay.example', activities:[watch] });
        phone.storage.setLightState('hv3_garmin_workout_links', { [watch.id]:link });
    };
    {
        const phone = await seedPartial();
        const push = phone.cycleId + ':2';
        const sets = structuredClone(phone.logs);
        await phone.setDay(3);
        assert.ok(await phone.finishSession());
        cacheWatch(phone, push);
        phone.setGarminActivities([watch]);
        await phone.reconcileGarminStrength();
        const successor = phone.cycleId;
        // The Pull B undo snapshot predates the watch completion of Push B.
        assert.ok(await phone.reopenLastDay());
        assert.ok(phone.isDaySealed(2));
        assert.equal(phone.isDaySealed(3), false, 'Undo must reopen the selected Pull B');
        assert.ok(await phone.finishSession());
        const reloaded = await bootPhone();
        const view = reloaded.getScheduleView();
        assert.equal(view.garmin.linkedWorkouts.get(push).id, watch.id);
        assert.equal(root.innerHTML.includes('data-action="resume:2"'), false,
            'Undo and Finish must keep the linked Push B off the Resume card');
        assert.equal(reloaded.cycleId, successor);
        assert.deepEqual(reloaded.logs, sets);
    }
    {
        // A previous release could already have persisted the stale state.
        const original = await seedPartial();
        const push = original.cycleId + ':2';
        cacheWatch(original, push);
        await original.setDay(3);
        assert.ok(await original.finishSession());
        const stale = structuredClone(original.state);
        original.setGarminActivities([watch]);
        await original.reconcileGarminStrength();
        const nextCycle = original.cycleId;
        const history = await original.exportHistory();
        await original.storage.mutateWorkout(() => ({workout:stale}));
        const repaired = await bootPhone();
        assert.equal(repaired.cycleId, nextCycle, 'Repair all four completed splits on first read');
        assert.equal(root.innerHTML.includes('data-action="resume:2"'), false);
        assert.deepEqual((await repaired.exportHistory()).workouts, history.workouts);
        assert.deepEqual(repaired.logs, original.logs);
        // Another Push B in the next cycle, even on the same date, is independent.
        assert.ok(await repaired.setDay(2));
        assert.ok(await repaired.toggleComplete('ex-2-1', 2));
        assert.ok(await repaired.logSet(repaired.protocolData[2].exercises[0]._exerciseId, 25, 9));
        const other = await bootPhone();
        assert.equal(other.cycleId, nextCycle);
        assert.match(root.innerHTML, /data-action="resume:2"/);
        assert.equal(other.isDaySealed(2), false);
        assert.deepEqual(other.logs, repaired.logs);
        assert.equal(other.getScheduleView().averages[1].gym.count, 4);
    }
    {
        const original = await seedPartial();
        const push = original.cycleId + ':2';
        cacheWatch(original, push);
        const sets = structuredClone(original.logs);
        await original.setDay(3);
        assert.ok(await original.finishSession());
        const pull = structuredClone(original.getDaySummary(3));
        const phone = await bootPhone();
        assert.equal(root.innerHTML.includes('data-action="resume:2"'), false,
            'A cached exact link must settle the partial Push B before Home opens');
        assert.notEqual(phone.cycleId, original.cycleId);
        assert.equal(phone.state.activeDay, 0);
        assert.deepEqual(phone.summaries.find(s => s.id === pull.id), pull);
        assert.equal(phone.summaries.find(s => s.id === push).completedExercises, 1);
        assert.deepEqual(phone.logs, sets);
        form.elements.code.value = 'synthetic-valid-code-for-testing-only';
        assert.match(await sync([{...watch, split:'Push B'}]), /No new activities/);
        const restored = await bootPhone();
        assert.equal(restored.cycleId, phone.cycleId);
        assert.equal(restored.getScheduleView().averages[1].gym.count, 4);
        assert.equal(restored.getScheduleView().garmin.linkedWorkouts.get(push).id, watch.id);
        assert.deepEqual(restored.logs, sets);
        assert.equal(root.innerHTML.includes('data-action="resume:2"'), false);
    }
    {
        const original = await seedPartial(false);
        cacheWatch(original, null);
        const separate = await bootPhone();
        assert.match(root.innerHTML, /data-action="resume:2"/, 'Keep a deliberately unlinked session resumable');
        assert.equal(separate.getDaySummary(2), null);
        await separate.linkGarminWorkout(watch.id, separate.cycleId + ':2');
        const linked = await bootPhone();
        assert.equal(linked.getDaySummary(2).completedExercises, 1);
        assert.equal(linked.logs.length, 0, 'A partial checklist does not imply any saved sets');
        assert.equal(linked.state.activeDay, 3);
        assert.equal(root.innerHTML.includes('data-action="resume:2"'), false);
    }
    {
        const original = await seedPartial();
        const push = original.cycleId + ':2';
        const older = { ...watch, started:'2026-12-11T10:00:00', split:'Push B' };
        original.storage.setLightState('hv3_phone_garmin', {origin:'https://relay.example', activities:[older]});
        const differentDate = await bootPhone();
        assert.match(root.innerHTML, /data-action="resume:2"/, 'An older same-name recording is a separate workout');
        assert.deepEqual(differentDate.logs, original.logs);
        assert.equal(differentDate.getDaySummary(2), null);

        cacheWatch(original, push);
        mock.timers.tick(86400000);
        await original.setDay(3);
        assert.ok(await original.finishSession());
        mock.timers.tick(86400000);
        const later = await bootPhone();
        assert.equal(later.getScheduleView().garmin.linkedWorkouts.get(push).id, watch.id);
        assert.equal(root.innerHTML.includes('data-action="resume:2"'), false, 'A stale workout must not carry over to Rest');
        assert.match(root.innerHTML, />Rest</);
        assert.equal(later.state.activeDay, 0);
        assert.deepEqual(later.logs, original.logs);
    }

    // A check-only draft without a persisted start date can take the date
    // of a later restore. A shared split name is not consent to combine it.
    for (const withSet of [false, true]) {
        mock.timers.setTime(new Date(2026, 11, 22, 12).getTime());
        const original = await seedPartial(false);
        const push = original.cycleId + ':2';
        const lift = { ...watch, started:'2026-12-22T10:00:00', split:'Push B' };
        const pull = { ...watch, id:'713', started:'2026-12-25T10:37:00', split:'Pull B' };
        await original.storage.mutateWorkout(workout => {
            const entry = workout.schedule.entries.find(e => e.id === push);
            entry.status = 'planned';
            entry.missedDate = '2026-12-01';
            return { workout };
        });
        mock.timers.tick(2 * 86400000);
        const restored = await bootPhone();
        const draft = restored.state.schedule.entries.find(e => e.id === push);
        assert.equal(draft.date, '2026-12-24');
        if (withSet) {
            await restored.setDay(2);
            assert.ok(await restored.logSet(restored.protocolData[2].exercises[1]._exerciseId, 42, 7));
            restored.storage.setLightState('hv3_garmin_workout_links', { [lift.id]:'split:2' });
        }
        mock.timers.tick(86400000);
        await restored.setDay(3);
        assert.ok(await restored.finishSession());
        restored.storage.setLightState('hv3_phone_garmin', {origin:'https://relay.example', activities:[lift, pull]});
        const phone = await bootPhone();
        form.elements.code.value = 'synthetic-valid-code-for-testing-only';
        assert.match(await sync([lift, pull]), /No new activities/);
        new Overview(root, phone, null).render();
        assert.match(root.innerHTML, /data-action="resume:2"/);
        assert.match(root.innerHTML, /Pull B.*Completed today/s);
        const sets = structuredClone(phone.logs);
        const finished = structuredClone(phone.getDaySummary(3));
        const count = phone.getScheduleView().averages[1].gym.count;
        const [candidate] = phone.garminChecklistMatches(draft);
        assert.equal(candidate.id, lift.id);
        assert.equal(await phone.confirmGarminChecklist(draft, pull), false);
        const links = phone.garminWorkoutLinks;
        phone.storage.setLightState('hv3_garmin_workout_links', { [lift.id]:null });
        assert.equal(await phone.confirmGarminChecklist(draft, candidate), false, 'Respect Unlink during review');
        phone.storage.setLightState('hv3_garmin_workout_links', links);
        const mutate = phone.storage.mutateWorkout;
        phone.storage.mutateWorkout = reducer => mutate.call(phone.storage, (...args) => {
            reducer(...args);
            throw new Error('Interrupted save');
        });
        assert.equal(await phone.confirmGarminChecklist(draft, candidate), false);
        phone.storage.mutateWorkout = mutate;
        const unchanged = await phone.exportHistory();
        assert.ok(!unchanged.workouts.some(s => s.id === push));
        assert.equal(unchanged.active.schedule.entries.find(e => e.id === push).status, 'started');
        assert.ok(await phone.confirmGarminChecklist(draft, candidate));
        assert.equal(await phone.confirmGarminChecklist(draft, candidate), false);
        assert.match(await sync([lift, pull]), /No new activities/);
        const fixed = await bootPhone();
        const view = fixed.getScheduleView();
        assert.doesNotMatch(root.innerHTML, /data-action="resume:2"/);
        assert.match(root.innerHTML, /Pull B.*Completed today/s);
        assert.equal(view.garmin.linkedWorkouts.get(push).id, lift.id);
        assert.deepEqual(view.completedActivities.filter(e => e.title === 'Push B').map(e => e.date), ['2026-12-22']);
        assert.ok(!view.entries.some(e => e.kind === 'gym' && e.date === '2026-12-24'));
        assert.equal(view.averages[1].gym.count, count);
        assert.equal(fixed.summaries.find(s => s.id === push).completedExercises, 1);
        assert.deepEqual(fixed.summaries.find(s => s.id === finished.id), finished);
        assert.deepEqual(fixed.logs, sets);
        assert.equal(fixed.state.activeDay, 0);
        const backup = await fixed.exportHistory();
        environment();
        const recovered = await engine();
        await recovered.restoreHistory(JSON.stringify(backup));
        assert.deepEqual((await recovered.exportHistory()).workouts, backup.workouts);
        assert.deepEqual((await recovered.exportHistory()).logs, backup.logs);
    }

    environment();
    const ambiguous = await engine();
    const date = ambiguous.storage.getDateKey();
    const first = `${ambiguous.cycleId}:0`;
    assert.ok(await ambiguous.logSet(ambiguous.protocolData[0].exercises[0]._exerciseId, 20, 8));
    ambiguous.setGarminActivities(['81', '82'].map(id => ({ id, kind:'strength', split:'Push A', started:date + 'T09:00:00' })));
    await ambiguous.reconcileGarminStrength();
    assert.equal(ambiguous.getScheduleView().entries.find(e => e.id === first).status, 'started');
    assert.equal(ambiguous.getScheduleView().averages[0].gym.count, 0, 'Possible duplicates wait for review');
    await ambiguous.linkGarminWorkout('81', first);
    assert.equal(ambiguous.getScheduleView().entries.find(e => e.id === first).status, 'completed');
    assert.equal(ambiguous.getScheduleView().averages[0].gym.count, 1);
    await ambiguous.linkGarminWorkout('82', null);
    assert.equal(ambiguous.getScheduleView().averages[0].gym.count, 2, 'An explicitly separate lift keeps its identity');
    assert.equal(ambiguous.logs[0].sets[0].weight_kg, 20);
    console.log('Garmin failure, retry, progression, same-day totals and reload verified with synthetic activities.');
}
