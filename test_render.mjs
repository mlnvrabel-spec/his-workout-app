import assert from 'node:assert/strict';
import { environment, engine } from './test_helpers.mjs';
import { HeroHeader } from './src/ui/HeroHeader.js';
import { ExerciseCards } from './src/ui/ExerciseCards.js';

environment();
const workout = await engine();
const header = Object.assign(Object.create(HeroHeader.prototype), { progress: { textContent: '' } });
await workout.toggleComplete('ex-0-0', 0);
for (const day of [0, 1, 0]) {
    header.renderDay(workout.protocolData[day], workout.getCompletionSummary(day));
    assert.equal(header.progress.textContent, `${workout.protocolData[day].title} · ${day === 0 ? 1 : 0} of ${workout.protocolData[day].exercises.length} checked`);
}
await workout.toggleComplete('ex-0-0', 0);
globalThis.document = { createElement: () => ({ dataset: {}, innerHTML: '', querySelector: () => null }) };
const cards = new ExerciseCards(null, workout, 'ease');
for (let day = 0; day < workout.protocolData.length; day++) {
    await workout.setDay(day);
    for (const finished of [false, true]) {
        workout.isDaySealed = () => finished;
        workout.protocolData[day].exercises.forEach((exercise, index) => {
            const card = cards.createCard(day, workout.protocolData[day], exercise, index, `ex-${day}-${index}`, true, false);
            assert.match(card.innerHTML, /<dialog class="card-details exercise-sheet"/);
            assert.match(card.innerHTML, /data-sheet-close/);
            assert.match(card.innerHTML, /aria-expanded="false"/);
            assert.match(card.innerHTML, /aria-pressed="true"/);
            assert.equal(card.innerHTML.includes('class="set-form"'), !finished);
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
const loggingHTML = logging.renderLogForm({ _exerciseId: 'press', name: 'Press', reps: '6–10', rir: '1–2' }, false);
assert.match(loggingHTML, /Previous session/);
assert.match(loggingHTML, /18 kg × 10/);
assert.match(loggingHTML, /Log set 2/);
assert.match(loggingHTML, /enterkeyhint="next"/);
assert.match(loggingHTML, /class="set-feedback" role="status"/);
assert.match(loggingHTML, /Tap the number for alternatives/);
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
const completion = { els: { completionAnnouncement: {} }, engine: { state: { activeDay: 0 }, protocolData: [{ title: 'Pull A' }] }, showFeedback(message) { this.feedback = message; } };
document.getElementById = () => null;
Kai.prototype.sealCompletedWorkout.call(completion, { title: 'Push A', day: 0 });
assert.equal(completion.els.completionAnnouncement.textContent, 'Push A complete.');
assert.match(completion.feedback, /Push A saved/);
assert.equal(completion.justCompletedDay, 0, 'Completion feedback works without the retired Hero');

const {setGuidance} = await import('./src/ui/ExerciseCards.js');
const movement = { name:'DB Press', sets:3, reps:'6-10', rir:'1-2', _exerciseId:'press' };
const previous = [10,9,8].map(reps=>({weight_kg:60,reps,rpe:8,rpe_source:'reported'}));
let today = [];
const repeatCards = new ExerciseCards(null, {getPreviousLog:()=>({sets:previous}),getExerciseLogs:()=>today});
assert.match(repeatCards.renderLogForm(movement,false), /name="reps"[^>]+value="10"/);
today=[previous[0]];
assert.match(repeatCards.renderLogForm(movement,false), /name="reps"[^>]+value="9"/);
assert.match(setGuidance(movement,previous,today), /Try 10 reps/);
today=[{...previous[0],weight_kg:54}];
assert.match(repeatCards.renderLogForm(movement,false), /name="weight"[^>]+value="54"/);
assert.doesNotMatch(setGuidance(movement,previous,today), /Try/);
const full=previous.map(s=>({...s,reps:10}));
assert.match(setGuidance(movement,full,[]), /smallest load increase/);
full[0].rpe_source='unknown';
assert.doesNotMatch(setGuidance(movement,full,[]), /increase/);

// Home uses the same icons for metric and schedule actions and both directions of paging.
const {Overview} = await import('./src/ui/Overview.js');
const root = { addEventListener(){}, querySelector(){return null;} };
const overview = new Overview(root,workout,null);
overview.render();
assert.equal(root.innerHTML.match(/ui-icon icon-run/g)?.length, 2);
assert.equal(root.innerHTML.match(/ui-icon icon-next/g)?.length, 4);
assert.match(root.innerHTML,/icon-next back/);
assert.match(root.innerHTML,/icon-gym/);
assert.doesNotMatch(root.innerHTML,/undefined|[\u2039\u203a]/);

assert.match(root.innerHTML,/ov-pages/);
const initialView=workout.getScheduleView();
for(const [entry,title] of [[{kind:'rest',recovery:true},'Recovery'],[{kind:'rest'},'Rest'],[{kind:'run',title:'Intervals'},'Intervals'],[null,'Available']]){
    overview.engine=Object.create(workout);
    overview.engine.getScheduleView=()=>({...initialView,entries:entry?[{...entry,date:workout.storage.getDateKey(),status:'planned'}]:[]});
    overview.render();
    assert.ok(root.innerHTML.split('</button>')[0].includes(title));
}
