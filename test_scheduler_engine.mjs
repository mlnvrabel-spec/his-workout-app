import assert from 'node:assert/strict';
import { environment, engine } from './test_helpers.mjs';

const RealDate = Date;
let now = '2026-11-03T18:00:00';
globalThis.Date = class extends RealDate {
    constructor(...args) { super(...(args.length ? args : [now])); }
    static now() { return new RealDate(now).getTime(); }
};
try {
    environment();
    now = '2026-11-02T18:00:00';
    let a = await engine();
    // A fifth free day is planned and survives local persistence/Undo, without a weekly quota.
    now = '2026-11-02T18:00:00';
    const datesThisWeek = instance => instance.getScheduleView().entries.filter(entry => entry.kind === 'gym' && entry.date >= '2026-11-02' && entry.date <= '2026-11-08').map(entry => entry.date);
    assert.deepEqual(datesThisWeek(a), ['2026-11-03', '2026-11-04', '2026-11-06', '2026-11-07', '2026-11-08']);
    a = await engine();
    assert.equal(datesThisWeek(a).length, 5);
    assert.equal(await a.applySchedule(a.previewSchedule({ type: 'add', kind: 'rest', date: '2026-11-06' })), true);
    a = await engine();
    assert.deepEqual(datesThisWeek(a), ['2026-11-03', '2026-11-04', '2026-11-07', '2026-11-08']);
    assert.equal(await a.undoSchedule(), true);
    a = await engine();
    assert.equal(datesThisWeek(a).length, 5);
    environment(); now = '2026-11-03T18:00:00'; a = await engine();
    // A manual Tuesday rest must not lock an elapsed weekly REST occurrence.
    assert.equal(await a.applySchedule(a.previewSchedule({ type: 'officeDays', days: [1, 4], effectiveDate: '2026-11-03' })), true);
    assert.equal(await a.applySchedule(a.previewSchedule({ type: 'add', kind: 'rest', date: '2026-11-03', performed: true })), true);
    now = '2026-11-07T18:00:00';
    await a.refresh();
    const beforeRestEdit = structuredClone(a.state.schedule);
    const restId = 'office:2026-11-05';
    assert.equal(a.getScheduleView().entries.find(entry => entry.id === restId).movable, true);
    assert.equal(await a.applySchedule(a.previewSchedule({ type: 'move', id: restId, date: '2026-11-04' })), true);
    a = await engine();
    assert.ok(a.state.schedule.officeExceptions.includes('2026-11-05'));
    assert.ok(a.getScheduleView().entries.some(entry => entry.kind === 'rest' && entry.date === '2026-11-04'));
    assert.equal(await a.undoSchedule(), true);
    assert.deepEqual(a.state.schedule, beforeRestEdit);
    assert.equal(await a.applySchedule(a.previewSchedule({ type: 'remove', id: restId })), true);
    a = await engine();
    assert.ok(!a.getScheduleView().entries.some(entry => entry.id === restId));
    assert.ok(a.getScheduleView().entries.some(entry => entry.id === 'office:2026-11-12'), 'Next Thursday retains its recurring default');
    assert.ok(a.getScheduleView().entries.some(entry => entry.kind === 'rest' && entry.date === '2026-11-03'), 'Manual rest is unchanged');
    assert.equal(await a.undoSchedule(), true);
    assert.deepEqual(a.state.schedule, beforeRestEdit);
    environment(); now = '2026-11-04T18:00:00'; a = await engine();
    const freeThursday = 'office:2026-11-05';
    const nextGym = a.getScheduleView().entries.find(value => value.kind === 'gym' && value.status === 'planned' && value.day === 1);
    assert.equal(nextGym.date, '2026-11-06');
    const release = a.previewSchedule({ type: 'remove', id: freeThursday });
    assert.ok(release.schedule.entries.some(entry => entry.date === '2026-11-05' && entry.id === nextGym.id), 'Removing Rest pulls the next workout forward');
    assert.equal(await a.applySchedule(release), true);
    a = await engine();
    assert.ok(!a.getScheduleView().entries.some(value => value.id === freeThursday));
    assert.equal(a.getScheduleView().entries.find(value => value.id === nextGym.id).date, '2026-11-05');
    assert.equal(await a.undoSchedule(), true);
    assert.ok(a.getScheduleView().entries.some(value => value.id === freeThursday));
    assert.equal(a.getScheduleView().entries.find(value => value.id === nextGym.id).date, '2026-11-06');
    environment(); now = '2026-11-03T18:00:00'; a = await engine();
    const original = structuredClone(a.state.schedule);
    const preview = a.previewSchedule({ type: 'add', kind: 'run', id: 'run-test', date: '2026-11-06' });
    assert.deepEqual(a.state.schedule, original, 'Preview must not write or shift the current plan');
    assert.equal(await a.applySchedule(preview), true);
    assert.ok(a.getScheduleView().entries.some(entry => entry.id === 'run-test'));
    assert.equal(a.getScheduleView().canUndo, true);
    a = await engine();
    assert.ok(a.getScheduleView().entries.some(entry => entry.id === 'run-test'), 'Schedule survives reopening');
    assert.equal(await a.undoSchedule(), true);
    assert.deepEqual(a.state.schedule, original, 'Undo restores the whole displaced chain');

    const mutate = a.storage.mutateWorkout.bind(a.storage);
    a.storage.mutateWorkout = reducer => mutate((...args) => { reducer(...args); throw new Error('Injected calendar write failure'); });
    assert.equal(await a.applySchedule(a.previewSchedule({ type: 'add', kind: 'rest', date: '2026-11-06' })), false);
    assert.deepEqual(a.state.schedule, original, 'Aborted writes cannot expose calendar changes');
    a.storage.mutateWorkout = mutate;

    const stale = a.previewSchedule({ type: 'officeDays', days: [2, 5] });
    const b = await engine();
    await b.toggleComplete('ex-0-0', 0);
    assert.equal(await a.applySchedule(stale), false, 'A second window starting a workout invalidates a preview');
    await a.refresh();
    const started = a.getScheduleView().entries.find(entry => entry.id === `${a.cycleId}:0`);
    assert.equal(started.status, 'started');
    assert.throws(() => a.previewSchedule({ type: 'move', id: started.id, date: '2026-11-07' }));

    const pastRun = a.previewSchedule({ type: 'add', kind: 'run', id: 'past-run', date: '2026-11-01', performed: true });
    assert.equal(await a.applySchedule(pastRun), true);
    await a.logSet(a.protocolData[0].exercises[0]._exerciseId, 20, 10, 8);
    assert.equal(await a.undoSchedule(), false, 'Calendar Undo cannot erase intervening training progress');
    assert.ok(a.getScheduleView().entries.some(entry => entry.id === 'past-run'));
    const exported = await a.exportHistory();
    assert.ok(exported.active.schedule.entries.some(entry => entry.id === 'past-run'), 'Export includes manual activity history');

    // IDB key ordering differs from the order in which exercises were logged.
    await a.logSet(a.protocolData[0].exercises[2]._exerciseId, 10, 12, 9);
    assert.equal(await a.applySchedule(a.previewSchedule({ type: 'add', kind: 'run', date: '2026-11-08' })), true,
        'A freshly created preview must not become stale just because IDB returns logs in key order');
    assert.equal(await a.undoSchedule(), true);

    environment(); a = await engine();
    const next = a.state.schedule.cycleIds[1];
    for (let day = 0; day < 4; day++) { await a.setDay(day); await a.finishSession(); }
    assert.equal(a.cycleId, next, 'Finishing a cycle adopts the already scheduled next cycle identity');
    assert.equal(new Set(a.getScheduleView().entries.map(entry => entry.id)).size, a.getScheduleView().entries.length);
    await a.reopenLastDay();
    assert.equal(a.state.nextCycleDraft.cycleId, next);
    await a.finishSession();
    assert.equal(a.cycleId, next, 'Completion Undo and redo retain future schedule identity');

    environment(); a = await engine();
    const autoNext = a.state.schedule.cycleIds[1];
    for (let day = 0; day < 4; day++) {
        await a.setDay(day);
        for (let i = 0; i < 3; i++) await a.toggleComplete(`ex-${day}-${i}`, day);
    }
    now = '2026-11-04T18:00:00';
    await a.refresh();
    assert.equal(a.cycleId, autoNext, 'Calendar-day automatic rollover uses the same planned identity');
    environment(); a = await engine();
    const deletingCycle = a.cycleId;
    const undeleted = structuredClone(a.state.schedule);
    const deleting = { type: 'remove', id: `${deletingCycle}:0` };
    const removedDate = a.getScheduleView().entries.find(e => e.id === deleting.id).date;
    assert.equal(await a.applySchedule(a.previewSchedule(deleting)), true);
    a = await engine();
    assert.equal(a.state.activeDay, 0);
    assert.equal(a.summaries.length, 0);
    assert.notEqual(a.getScheduleView().entries.find(e => e.id === deleting.id).date, removedDate);
    assert.ok(!a.state.schedule.skippedSessionIds?.includes(deleting.id));
    const undoDelete = a.getScheduleView().undoDates[removedDate];
    assert.equal(await a.undoSchedule(undoDelete.id), true);
    assert.equal(a.getScheduleView().entries.find(e => e.id === deleting.id).date, removedDate);
    const afterUndo = structuredClone(a.state.schedule);
    const transaction = a.storage.mutateWorkout.bind(a.storage);
    a.storage.mutateWorkout = reducer => transaction((...args) => { reducer(...args); throw new Error('Injected delete failure'); });
    assert.equal(await a.applySchedule(a.previewSchedule(deleting)), false);
    a = await engine();
    assert.deepEqual(a.state.schedule, afterUndo);
    for (let day = 0; day < 4; day++) assert.equal(await a.applySchedule(a.previewSchedule({ type: 'remove', id: `${deletingCycle}:${day}` })), true);
    assert.equal(a.cycleId, deletingCycle, 'Deleting appointments never skips a cycle');
    assert.equal(a.summaries.length, 0);
    for (let day = 0; day < 4; day++) { await a.setDay(day); await a.finishSession(); }
    assert.notEqual(a.cycleId, deletingCycle);
    assert.equal(a.summaries.length, 4);

    environment(); a = await engine();
    const restoredId = `${a.cycleId}:0`;
    await a.applySchedule(a.previewSchedule({ type: 'remove', id: restoredId }));
    await a.setDay(0); await a.toggleComplete('ex-0-0', 0);
    assert.equal(a.state.activeDay, 0);
    assert.equal(a.getScheduleView().entries.find(entry => entry.id === restoredId).status, 'started', 'Explicit training still starts the retained split');
    assert.equal(await a.undoSchedule(), false, 'Undo cannot erase progress after a deletion');
    // Bug Hub #21: missed training before a fixed date must not block startup or
    // split navigation after consecutive deletions. Use real persisted history.
    environment();
    now = '2026-11-15T18:00:00';
    a = await engine();
    await a.logSet(a.protocolData[0].exercises[0]._exerciseId, 20, 10);
    for (let day = 0; day < 4; day++) { await a.setDay(day); await a.finishSession(); }
    now = '2026-11-17T18:00:00';
    await a.refresh();
    const fixedId = `${a.cycleId}:1`;
    assert.equal(await a.applySchedule(a.previewSchedule({ type: 'move', id: fixedId, date: '2026-11-20' })), true);
    const consecutive = a.getScheduleView().entries.filter(entry => entry.kind === 'gym' && entry.date > '2026-11-20').slice(0, 4);
    for (const entry of consecutive) assert.equal(await a.applySchedule(a.previewSchedule({ type: 'remove', id: entry.id })), true);
    const preserved = structuredClone({ entries: a.state.schedule.entries, cleared: a.state.schedule.clearedDates, summaries: a.summaries, logs: a.logs, cycleId: a.cycleId });
    const recoveryErrors = [];
    window.addEventListener('engine:error', event => recoveryErrors.push(event.detail.message));
    now = '2026-11-19T18:00:00';
    for (let day = 0; day < 4; day++) assert.equal(await a.setDay(day), true, 'A saved calendar conflict must not block split selection');
    a = await engine();
    assert.equal(a.cycleId, preserved.cycleId, 'Reload adopts the saved cycle despite the conflict');
    assert.equal(a.state.day, 3);
    assert.deepEqual(recoveryErrors, [], 'Calendar conflicts are recoverable, not engine initialization errors');
    assert.match(a.getScheduleView().planning.scheduleConflict, /Pull A fixed on 2026-11-20/);
    assert.deepEqual(a.state.schedule.entries, preserved.entries, 'A failed reflow cannot partially move the saved calendar');
    assert.deepEqual(a.state.schedule.clearedDates, preserved.cleared);
    assert.deepEqual(a.summaries, preserved.summaries);
    assert.deepEqual(a.logs, preserved.logs);
    assert.throws(() => a.previewSchedule({ type: 'move', id: fixedId, date: '2026-11-19' }), /REST/, 'New conflicting edits are still rejected');
    assert.equal(await a.applySchedule(a.previewSchedule({ type: 'move', id: fixedId, date: '2026-12-04' })), true, 'The fixed workout remains editable to resolve the conflict');
    a = await engine();
    assert.equal(a.getScheduleView().planning.scheduleConflict, null);
    assert.equal(a.state.schedule.entries.find(entry => entry.id === fixedId).pinnedDate, '2026-12-04');
    assert.deepEqual(a.state.schedule.clearedDates, preserved.cleared, 'Recovery preserves intentional deletions');
    assert.ok(a.state.schedule.entries.every(entry => !preserved.cleared.includes(entry.date)));
    assert.deepEqual(a.summaries, preserved.summaries);
    assert.deepEqual(a.logs, preserved.logs);
    assert.deepEqual(recoveryErrors, []);
    environment(); now = '2026-11-03T18:00:00'; a = await engine();
    const oldCycle = a.cycleId;
    const originalExercise = a.protocolData[0].exercises[1]._exerciseId;
    const substitute = a.getSwapOptions(originalExercise)[0].id;
    assert.equal(await a.swapExercise(0, 1, substitute), true);
    assert.equal(await a.reorderExercise(0, 1, 0), true);
    await a.logSet(substitute, 35, 10, 8);
    assert.equal(await a.finishSession(), true);
    await a.continueWorkout();
    const partialExercise = a.protocolData[1].exercises[0]._exerciseId;
    await a.logSet(partialExercise, 22, 8);
    await a.toggleComplete('ex-1-0', 1);
    await a.toggleComplete('ex-2-0', 2);
    assert.equal(await a.applySchedule(a.previewSchedule({ type: 'move', id: `${oldCycle}:3`, date: '2026-11-13' })), true);
    assert.equal(await a.applySchedule(a.previewSchedule({ type: 'add', kind: 'rest', date: '2026-11-08' })), true);
    const beforeRestart = await a.exportHistory();
    const stats = a.storage.getWeeklyStats();
    const beforeSave = a.storage.mutateWorkout.bind(a.storage);
    a.storage.mutateWorkout = reducer => beforeSave((...args) => { reducer(...args); throw new Error('Injected restart write failure'); });
    assert.equal(await a.restartCycle(), false);
    assert.deepEqual(await a.exportHistory(), beforeRestart, 'A failed restart leaves all IndexedDB stores unchanged');
    a.storage.mutateWorkout = beforeSave;

    const otherWindow = await engine();
    const restarts = await Promise.all([a.restartCycle(oldCycle), otherWindow.restartCycle(oldCycle)]);
    assert.equal(restarts.filter(Boolean).length, 1, 'Only one concurrent restart may replace the confirmed cycle');
    a = await engine();
    const newCycle = a.cycleId;
    assert.notEqual(newCycle, oldCycle);
    assert.equal(a.state.day, 0, 'Manual restart stays at Push A on reload');
    assert.equal(a.state.activeDay, 0);
    assert.deepEqual(a.state.done, {});
    assert.deepEqual(a.state.completedDays, {});
    assert.deepEqual(a.state.autoCompletedDays, {});
    assert.deepEqual(a.state.orders, beforeRestart.active.orders);
    assert.deepEqual(a.state.swaps, beforeRestart.active.swaps);
    assert.equal(a.protocolData[0].exercises[1]._exerciseId, substitute);
    assert.equal(a.canUndoLastCompletion(), false, 'Completion Undo cannot resurrect the previous cycle');
    assert.equal(await a.restartCycle(oldCycle), false, 'A stale confirmation cannot restart the new cycle');
    const afterRestart = await a.exportHistory();
    assert.deepEqual(afterRestart.workouts, beforeRestart.workouts, 'Every saved workout summary remains identical');
    assert.deepEqual(afterRestart.logs, beforeRestart.logs, 'Completed and partial saved sets remain identical');
    assert.deepEqual(a.storage.getWeeklyStats(), stats, 'Partial sets are not counted as another completed workout');
    assert.equal(a.getPreviousLog(partialExercise).session_id, `${oldCycle}:1`);
    assert.equal(a.getExerciseLogs(substitute).length, 0, 'Old sets do not populate the blank cycle');
    const restartedCalendar = a.getScheduleView().entries;
    assert.ok(restartedCalendar.some(entry => entry.id === `${oldCycle}:1` && entry.archivedByRestart && entry.status === 'started'));
    assert.ok(!restartedCalendar.some(entry => entry.id === `${oldCycle}:2`), 'Checks without sets do not leave a phantom session');
    assert.ok(restartedCalendar.some(entry => entry.day === 3 && entry.pinnedDate === '2026-11-13'));
    assert.ok(restartedCalendar.some(entry => entry.kind === 'rest' && entry.date === '2026-11-08' && !entry.recurring));
    now = '2026-11-06T18:00:00';
    a = await engine();
    assert.equal(a.cycleId, newCycle);
    assert.equal(a.state.activeDay, 0);
    assert.equal(a.getScheduleView().entries.find(entry => entry.id === `${newCycle}:0`).date, '2026-11-06', 'Archived sets do not postpone the new workout every day');
    assert.doesNotThrow(() => a.previewSchedule({ type: 'recordGym', date: '2026-11-02', day: 3 }), 'Archived sets no longer block a separate backfill');

    environment(); now = '2026-11-03T18:00:00'; a = await engine();
    await a.finishSession();
    const pinnedPull = a.getScheduleView().entries.find(entry => entry.id === `${a.cycleId}:1`);
    assert.equal(await a.applySchedule(a.previewSchedule({ type: 'move', id: pinnedPull.id, date: '2026-11-06' })), true);
    now = '2026-11-06T09:00:00';
    await a.refresh();
    const conflictingPin = await a.exportHistory();
    assert.equal(await a.restartCycle(), false, 'A restart cannot displace an incompatible fixed workout date');
    assert.deepEqual(await a.exportHistory(), conflictingPin);

    console.log('Scheduler transactions, deletion persistence, conflict recovery, guarded Undo and cycle integration: OK');
} finally { globalThis.Date = RealDate; }
