import assert from 'node:assert/strict';
import { buildProtocolData, resolveExercise } from './src/core/ProtocolData.js';
import { environment, engine, protocol } from './test_helpers.mjs';

// Lock the existing UI payload, including serialized key order: completion
// reconciliation compares snapshots with JSON.stringify.
const slot = { id: 'PRESS', swap_group: 'presses', sets: 3, reps: '8-12', rir: '0', rest_sec: 120 };
const library = {
    PRESS: {
        name: 'Press', technique: ['Brace'], mistakes: ['Rushing'],
        visualization: 'Path: Drive upward', proTip: 'Stay controlled'
    }
};
const expected = {
    _exerciseId: 'PRESS', _swapGroup: 'presses', name: 'Press',
    sets: 3, reps: '8-12', rir: '0', rirClass: '0', rest: '2m',
    technique: ['Brace'], mistakes: ['Rushing'],
    visualization: 'Path', vizText: 'Drive upward', proTip: 'Stay controlled'
};
assert.equal(JSON.stringify(resolveExercise(slot, library)), JSON.stringify(expected));
for (const [seconds, label] of [[90, '90s'], [180, '3m'], [undefined, '90s'], [NaN, '90s'], ['120', '90s']]) {
    assert.equal(resolveExercise({ ...slot, rest_sec: seconds }, library).rest, label);
}
const warn = console.warn;
try {
    console.warn = () => {};
    assert.deepEqual(resolveExercise(slot, {}), {
        ...expected, name: 'PRESS', technique: [], mistakes: [], visualization: '', vizText: '', proTip: ''
    });
} finally {
    console.warn = warn;
}

const source = structuredClone(protocol);

// Simulate a v1.1 install, then reopen the same disposable database under the
// cable default. Started sessions must retain their exercise identities.
async function beforeCableDefault() {
    environment();
    const fetchCurrent = globalThis.fetch;
    const previous = structuredClone(protocol);
    previous.protocol_metadata.version = '1.1.0';
    for (const day of [0,2]) {
        const exercise = previous.workouts[day].exercises.find(e => e.swap_group === 'LAT_DELT');
        exercise.id = 'MACH_LATERAL';
        delete exercise.previous_id;
    }
    globalThis.fetch = async () => ({ ok:true, json:async () => previous });
    try { return await engine(); } finally { globalThis.fetch = fetchCurrent; }
}
const lateralID = (app, day=0) => app.protocolData[day].exercises.find(e => e._swapGroup === 'LAT_DELT')._exerciseId;
environment();
const current = await engine();
assert.equal(await current.logSet('CABLE_LATERAL',10,12),true);
const currentReloaded = await engine();
assert.equal(lateralID(currentReloaded),'CABLE_LATERAL');
assert.equal(currentReloaded.getExerciseLogs('CABLE_LATERAL')[0].weight_kg,10);
assert.equal(await currentReloaded.logSet('CABLE_LATERAL',10,11),true);
await currentReloaded.finishSession();
const currentBackup = await currentReloaded.exportHistory();
environment();
const currentRestored = await engine();
await currentRestored.restoreHistory(JSON.stringify(currentBackup));
assert.equal(currentRestored.getDaySummary(0).exercises[3]._exerciseId,'CABLE_LATERAL');
assert.equal(currentRestored.getExerciseLogs('CABLE_LATERAL').length,2);

const old = await beforeCableDefault();
assert.equal(await old.logSet('MACH_LATERAL',20,11),true);
const partial = JSON.stringify(await old.exportHistory());
const updated = await engine();
assert.equal(lateralID(updated),'MACH_LATERAL');
assert.equal(lateralID(updated,2),'CABLE_LATERAL');
assert.equal(updated.getExerciseLogs('MACH_LATERAL')[0].weight_kg,20);
assert.equal(await updated.logSet('MACH_LATERAL',20,10),true);
assert.equal(await updated.restartCycle(),true);
assert.equal(lateralID(updated),'CABLE_LATERAL');
assert.equal((await engine()).logs[0].exercise_id,'MACH_LATERAL');
environment();
const recovered = await engine();
await recovered.restoreHistory(partial);
assert.equal(lateralID(recovered),'MACH_LATERAL');
assert.equal(lateralID(recovered,2),'CABLE_LATERAL');

const prior = await beforeCableDefault();
await prior.finishSession();
const oldBackup = await prior.exportHistory();
environment();
const history = await engine();
const invalid = structuredClone(oldBackup);
invalid.workouts[0].exercises[3]._exerciseId = 'DB_LATERAL';
await assert.rejects(history.restoreHistory(JSON.stringify(invalid)), /incompatible/);
await history.restoreHistory(JSON.stringify(oldBackup));
assert.equal(history.getDaySummary(0).exercises[3]._exerciseId,'MACH_LATERAL');
assert.equal(await history.reopenLastDay(),true);
assert.equal(lateralID(history),'MACH_LATERAL');
assert.equal(lateralID(history,2),'CABLE_LATERAL');
await history.finishSession();
for(let i=1;i<4;i++){await history.continueWorkout();await history.finishSession();}
assert.equal(lateralID(history),'CABLE_LATERAL');
assert.equal(history.summaries.find(s=>s.day===0).exercises[3]._exerciseId,'MACH_LATERAL');
assert.equal(lateralID(await engine()),'CABLE_LATERAL');

// Undo a pre-update completion after the next cycle has already logged cable.
const boundary = await beforeCableDefault();
for (const day of [1,2,3,0]) {
    await boundary.setDay(day);
    await boundary.finishSession();
}
const newer = await engine();
await newer.setDay(0);
assert.equal(await newer.logSet('CABLE_LATERAL',15,10),true);
assert.equal(await newer.reopenLastDay(),true);
assert.equal(lateralID(newer),'MACH_LATERAL');
assert.equal(await newer.finishSession(),true);
await newer.setDay(0);
assert.equal(lateralID(newer),'CABLE_LATERAL');
assert.equal(newer.getExerciseLogs('CABLE_LATERAL')[0].weight_kg,15);

const checklist = await beforeCableDefault();
await checklist.toggleComplete('ex-0-0',0);
const pinned = await engine();
assert.equal(lateralID(pinned),'MACH_LATERAL');
assert.equal(lateralID(pinned,2),'CABLE_LATERAL');
await pinned.swapExercise(0,3,'CABLE_LATERAL');
assert.equal(lateralID(await engine()),'CABLE_LATERAL');

const custom = await beforeCableDefault();
await custom.swapExercise(0,3,'DB_LATERAL');
await custom.toggleComplete('ex-0-0',0);
const preserved = await engine();
assert.equal(lateralID(preserved),'DB_LATERAL');
assert.equal(await preserved.restartCycle(),true);
assert.equal(lateralID(preserved),'DB_LATERAL');
assert.equal(lateralID(preserved,2),'CABLE_LATERAL');

// A one-session exception must leave the preferred replacement intact.
environment();
const temporary = await engine();
const originalId = temporary.protocolData[0].exercises[0]._exerciseId;
const preferred = temporary.getSwapOptions(originalId)[0].id;
await temporary.swapExercise(0,0,preferred);
await temporary.logSet(preferred,45,8);
await temporary.swapExercise(0,0,originalId,'session');
assert.equal((await engine()).protocolData[0].exercises[0]._exerciseId,originalId);
assert.equal(temporary.state.swaps['0_0'],preferred);
await temporary.logSet(originalId,40,9);
await temporary.finishSession();
const backup = JSON.stringify(await temporary.exportHistory());
environment();
const restored = await engine();
await restored.restoreHistory(backup);
assert.equal(restored.getDaySummary(0).exercises[0]._exerciseId,originalId);
assert.equal(restored.logs.length,2);
for(let i=1;i<4;i++){await restored.continueWorkout();await restored.finishSession();}
assert.equal(restored.protocolData[0].exercises[0]._exerciseId,preferred);
await restored.reopenLastDay();
assert.equal(restored.protocolData[0].exercises[0]._exerciseId,originalId);
await restored.finishSession();
assert.equal(restored.protocolData[0].exercises[0]._exerciseId,preferred);
await restored.swapExercise(0,0,originalId,'session');
await restored.restartCycle();
assert.equal(restored.protocolData[0].exercises[0]._exerciseId,preferred);
const converted = buildProtocolData(protocol);
assert.deepEqual(protocol, source, 'Protocol conversion must not mutate the source data');
assert.equal(converted.length, protocol.workouts.length);
for (const [day, workout] of converted.entries()) {
    assert.equal(workout.id, protocol.workouts[day].id);
    assert.equal(workout.exercises.length, protocol.workouts[day].exercises.length);
}

// Automatic and explicit completion must both resolve another window's saved
// substitution, while preserving the original slot's training prescription.
for (const completion of ['counted', 'finished']) {
    environment();
    const stale = await engine();
    const other = await engine();
    const original = structuredClone(stale.protocolData[0].exercises[0]);
    const alternative = stale.getSwapOptions(original._exerciseId)[0].id;
    assert.equal(await other.swapExercise(0, 0, alternative), true);
    assert.equal(stale.protocolData[0].exercises[0]._exerciseId, original._exerciseId);

    if (completion === 'finished') {
        assert.equal(await stale.finishSession(), true);
    } else {
        const threshold = Math.ceil(stale.protocolData[0].exercises.length / 2);
        for (let index = 0; index < threshold; index++) await stale.toggleComplete(`ex-0-${index}`, 0);
    }
    const summary = stale.getDaySummary(0);
    assert.equal(summary.completionType, completion);
    assert.equal(summary.exercises[0]._exerciseId, alternative);
    for (const field of ['sets', 'reps', 'rir', 'rest', '_swapGroup']) {
        assert.equal(summary.exercises[0][field], original[field], `Substitution must preserve ${field}`);
    }
    const snapshot = structuredClone(summary.exercises);
    stale.protocolData[0].exercises[0].name = 'Unsaved view change';
    stale.protocolData[0].exercises[0].technique.push('Unsaved guidance');
    assert.deepEqual(summary.exercises, snapshot, 'History must not share mutable exercise data with the UI');
    const reloaded = await engine();
    assert.deepEqual(reloaded.getDaySummary(0).exercises, snapshot);
}

console.log('Protocol conversion, fallback formatting, concurrent substitutions and independent history snapshots: OK');
