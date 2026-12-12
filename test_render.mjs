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
globalThis.document = { createElement: () => ({ dataset: {}, innerHTML: '' }) };
const cards = new ExerciseCards(null, workout, 'ease');
for (let day = 0; day < workout.protocolData.length; day++) {
    await workout.setDay(day);
    for (const finished of [false, true]) {
        workout.isDaySealed = () => finished;
        workout.protocolData[day].exercises.forEach((exercise, index) => {
            const card = cards.createCard(day, workout.protocolData[day], exercise, index, `ex-${day}-${index}`, true, false);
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
assert.match(loggingHTML, /Last set in previous session/);
assert.match(loggingHTML, /18 kg × 10/);
assert.match(loggingHTML, /Log set 2/);
assert.match(loggingHTML, /enterkeyhint="next"/);
assert.match(loggingHTML, /class="set-feedback" role="status"/);
assert.match(loggingHTML, /Swipe the exercise name for alternatives/);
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

const { SettingsPanel } = await import('./src/ui/SettingsPanel.js');
const syncStatus = {};
const form = {
    elements: { endpoint: {}, code: {} },
    querySelector: selector => selector === '[role=status]' ? syncStatus : { addEventListener() {} },
    addEventListener(event, listener) { if (event === 'submit') this.submit = listener; }
};
const row = { querySelector: () => form };
const element = () => ({
    innerHTML: '', setAttribute() {}, addEventListener() {},
    querySelector(selector) { return selector === '#garmin-settings-row' && this.innerHTML.includes('id="garmin-settings-row"') ? row : null; }
});
document.createElement = element;
document.getElementById = id => id === 'garmin-action-btn' ? null : element();
document.body = { appendChild() {} };
globalThis.location = new URL('https://dashboard.example/');
const settings = new SettingsPanel(null, null, { StorageManager: { getLightState: () => null } });
assert.match(settings.els.panel.innerHTML, /Garmin Sync/, 'First visit to the HTTPS dashboard shows Garmin Sync');
assert.match(row.innerHTML, /Private relay URL/);
assert.match(row.innerHTML, /Phone sync code/);
assert.equal(form.elements.endpoint.value, '', 'First visit requires the user to enter their relay address');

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
