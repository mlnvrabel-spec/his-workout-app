import assert from 'node:assert/strict';
import { environment, engine } from './test_helpers.mjs';
import { effortLabel, describeSet, setReference, setResult } from './src/core/SetRecord.js';
import { SetDrafts } from './src/ui/SetDrafts.js';

// #15: the final working set and checklist share one local commit.
{
    environment();
    const workout = await engine();
    const lift = workout.protocolData[0].exercises[0];
    const log = type => workout.logSet(lift._exerciseId, 20, 8, null, type);
    await workout.toggleComplete('ex-0-1', 0);
    await workout.toggleComplete('ex-0-2', 0);
    for (const type of ['warmup', 'ramp', ...Array(lift.sets - 1).fill('work')]) {
        assert.ok(await log(type));
        assert.ok(!workout.state.done[0]['ex-0-0']);
    }
    const mutate = workout.storage.mutateWorkout;
    workout.storage.mutateWorkout = () => Promise.reject(new Error('aborted final set'));
    assert.equal(await log('work'), false);
    workout.storage.mutateWorkout = mutate;
    assert.equal(workout.summaries.length, 0);
    assert.ok(await log('work'));
    assert.equal(workout.state.done[0]['ex-0-0'], true);
    const reopened = await engine();
    assert.equal(reopened.summaries[0].completedExercises, 3);
    assert.ok(await reopened.logSet(lift._exerciseId, 20, 7));
    assert.equal(reopened.state.done[0]['ex-0-0'], true);
    assert.ok(await reopened.toggleComplete('ex-0-0', 0));
    assert.ok(await reopened.logSet(lift._exerciseId, 20, 6));
    assert.equal(reopened.state.done[0]['ex-0-0'], false);
    assert.equal(reopened.summaries.length, 0);
}

environment();
let a = await engine();
const exercise = a.protocolData[0].exercises[0];
const session = a.currentSession.session_id;
assert.equal(await a.logExercise(exercise.name, '20', '8'), true);
const first = structuredClone(a.getExerciseLogs(exercise._exerciseId)[0]);
assert.equal(first.rpe, null);
assert.equal(first.rpe_source, 'unreported');
assert.equal(effortLabel(first), 'Effort unreported');
assert.equal(effortLabel({ rpe: 9 }), 'RPE 9 · unverified');
assert.equal(describeSet({ weight_kg: 20, reps: 8, rpe: 9 }), '20 kg × 8 · RPE 9 · unverified');
assert.equal(a.getSessionStatus(), 'In progress');
await a.logExercise(exercise.name, 20, 7, 8);
const sent = structuredClone(a.logs.find(log => log.session_id === session));
const second = structuredClone(a.getExerciseLogs(exercise._exerciseId)[1]);
assert.equal(effortLabel(second), 'RPE 8 · reported');

// Correct an earlier set. The last set and timestamp do not change.
assert.equal(await a.editSet(exercise._exerciseId, 1, 22, 9, first, session), true);
assert.equal(a.getExerciseLogs(exercise._exerciseId).length, 2);
assert.equal(a.getExerciseLogs(exercise._exerciseId)[0].timestamp, first.timestamp);
assert.equal(a.getExerciseLogs(exercise._exerciseId)[0].rpe, null);
await a.storage.markWorkoutLogSynced(sent);
assert.equal((await a.storage.getWorkoutLogs()).find(log => log.session_id === session).sync_status, 'pending');
const current = structuredClone(a.logs.find(log => log.session_id === session));
await a.storage.markWorkoutLogSynced(current);
assert.equal((await a.storage.getWorkoutLogs()).find(log => log.session_id === session).sync_status, 'synced');
assert.equal(await a.editSet(exercise._exerciseId, 1, 90, 9, first, session), false, 'Stale same-set edit is rejected');

// Another window may append/edit another set without invalidating this correction.
const b = await engine();
await b.logExercise(exercise.name, '24', '6');
assert.equal(await a.editSet(exercise._exerciseId, 2, 21, 8, second, session), true);
assert.equal(a.getExerciseLogs(exercise._exerciseId).length, 3);
assert.equal(a.getExerciseLogs(exercise._exerciseId)[2].weight_kg, 24);
const corrected = structuredClone(a.getExerciseLogs(exercise._exerciseId)[0]);
const mutate = a.storage.mutateWorkout.bind(a.storage);
a.storage.mutateWorkout = () => Promise.reject(new Error('simulated abort'));
assert.equal(await a.editSet(exercise._exerciseId, 1, 99, 9, corrected, session), false);
a.storage.mutateWorkout = mutate;
a = await engine();
assert.equal(a.getExerciseLogs(exercise._exerciseId)[0].weight_kg, 22);
assert.equal(await a.editSet(exercise._exerciseId, 1, -1, 9, corrected, session), false);
assert.equal(await a.editSet(exercise._exerciseId, 1, 20, 1.5, corrected, session), false);
assert.equal(await a.editSet(exercise._exerciseId, 1, 20, 9, corrected, 'another-session'), false);

assert.equal(a.state.done[0]['ex-0-0'], true, 'Third set in the other window completed the exercise');
await a.toggleComplete('ex-0-1', 0);
await a.toggleComplete('ex-0-2', 0);
assert.equal(a.getSessionStatus(), 'Counted toward training · Still editable today');
assert.equal(a.summaries[0].completionType, 'counted');
await a.finishSession();
assert.equal(a.getSessionStatus(), 'Finished');
assert.equal(await a.editSet(exercise._exerciseId, 1, 30, 9, corrected, session), false);
await a.reopenLastDay();
assert.equal(a.getCompletionSummary().completed, 0);
assert.equal(a.getExerciseLogs(exercise._exerciseId).length, 3);
assert.equal(a.getSessionStatus(), 'In progress');
await a.editSet(exercise._exerciseId, 1, 23, 9, corrected, session);
const exported = await a.exportHistory();
assert.equal(exported.logs.find(log => log.session_id === session).sets[0].weight_kg, 23);
assert.equal(exported.logs.find(log => log.session_id === session).sets[0].rpe_source, 'unreported');
// Legacy effort remains intact and is explicitly unverified when exported.
await a.storage.mutateWorkout((workout, summaries, logs) => {
    delete logs[0].sets[0].rpe_source;
    logs[0].sets[0].rpe = 9;
    return { workout, summaries, logs, log: logs[0] };
});
const legacyExport = await a.exportHistory();
assert.equal(legacyExport.logs[0].sets[0].rpe, 9);
assert.equal(legacyExport.logs[0].sets[0].rpe_source, 'unknown');
console.log('Recording: truthful effort, corrections, concurrent edits, rollback, sync acknowledgments and completion labels OK');

// Exports must stay independent of credential, connection and chat storage.
for (const key of ['ai_key', 'coach_backend_url', 'coach_session', 'chat_history']) localStorage.setItem(key, 'PRIVATE-SENTINEL');
const privateExport = JSON.stringify(await a.exportHistory());
assert.equal(privateExport.includes('PRIVATE-SENTINEL'), false);
assert.equal(privateExport.includes('weight_kg'), true);

const savedPress = { exercise_id:'press', session_id:'earlier', day_id:a.currentSession.day_id, sets:[{timestamp:'2026-01-01'}] };
a.logs = [savedPress, {...savedPress, day_id:'OTHER', sets:[{timestamp:'2026-01-02'}]}];
assert.equal(a.getPreviousLog('press',true), savedPress);
assert.equal(a.getPreviousLog('press').day_id, 'OTHER');

environment();
const phased = await engine();
const pull = phased.protocolData[0].exercises[0];
for (const type of ['warmup','ramp','work','work']) assert.ok(await phased.logExercise(pull.name,20,8,null,type));
assert.deepEqual((await engine()).getExerciseLogs(pull._exerciseId).map(s=>s.set_type),['warmup','ramp','work','work']);

const ramp = phased.getExerciseLogs(pull._exerciseId)[1];
await phased.toggleComplete('ex-0-1',0);
await phased.toggleComplete('ex-0-2',0);
assert.ok(await phased.editSet(pull._exerciseId,2,20,8,ramp,phased.currentSession.session_id,'work'));
assert.equal((await engine()).getExerciseLogs(pull._exerciseId)[1].set_type,'work');
assert.equal((await engine()).getCompletionSummary().completed,3,'Changing prep to working reaches the target');
assert.equal(phased.getDaySummary().completedExercises,3);
const correctPhase = (type,rir) => phased.editSet(pull._exerciseId,2,20,8,
    phased.getExerciseLogs(pull._exerciseId)[1],phased.currentSession.session_id,type,rir);
assert.ok(await correctPhase('warmup',0));
assert.equal((await engine()).getDaySummary(),null,'Dropping below the target removes only the automatic check');
assert.equal(phased.resumeSlot(),0);
assert.equal(phased.getExerciseLogs(pull._exerciseId)[1].rpe,10);
assert.ok(await correctPhase('work',1));
assert.equal(phased.getExerciseLogs(pull._exerciseId)[1].rpe,9);
assert.equal(await correctPhase('work',6),false);
await phased.toggleComplete('ex-0-0',0);
assert.ok(await correctPhase('ramp',null));
assert.equal(phased.getExerciseLogs(pull._exerciseId)[1].rpe,null);
assert.ok(await correctPhase('work'));
assert.equal(phased.getCompletionSummary().completed,2,'Respect an explicit uncheck across corrections');
await phased.toggleComplete('ex-0-0',0);
assert.ok(await correctPhase('ramp'));
assert.equal(phased.getCompletionSummary().completed,3,'Respect an explicit check across corrections');
// An older check has no reliable provenance. Leave it untouched.
await phased.storage.mutateWorkout((workout,summaries,logs) => {
    delete workout.checkSources;
    return {workout,summaries,logs};
});
assert.ok(await correctPhase('work'));
assert.ok(await correctPhase('ramp'));
assert.equal(phased.getCompletionSummary().completed,3);

environment();
const skipping = await engine();
assert.ok(await skipping.toggleSkip(0,1));
assert.ok((await engine()).isSkipped(0,1));
assert.equal(await skipping.toggleComplete('ex-0-1',0),false);
assert.equal(skipping.busySlots(0).includes(1),false);
assert.equal(await skipping.reorderExercise(0,1,3),false);
assert.equal(await skipping.logSet(skipping.protocolData[0].exercises[1]._exerciseId,30,8),false);
assert.ok(await skipping.toggleSkip(0,1));
assert.equal(skipping.isSkipped(0,1),false);
assert.ok(await skipping.logSet(skipping.protocolData[0].exercises[1]._exerciseId,30,8));
assert.equal(await skipping.toggleSkip(0,1),false);
assert.ok(await skipping.toggleSkip(0,2));
assert.ok(await skipping.finishSession());
const finishedSkip=(await engine()).getDaySummary(0);
assert.deepEqual(finishedSkip.skippedSlots,[2]);
assert.equal(finishedSkip.completedExercises,5);
assert.equal(finishedSkip.done[0]['ex-0-2'],false);
environment();
const allSkipped=await engine();
for(let i=0;i<6;i++)assert.ok(await allSkipped.toggleSkip(0,i));
assert.equal(await allSkipped.finishSession(),false);
assert.equal(allSkipped.summaries.length,0);
assert.match(allSkipped.getCompletionSummary().hint,/Restore/);
assert.equal(allSkipped.getCompletionSummary().label,'0 of 6 checked · 6 skipped');
allSkipped.storage.getDateKey=()=> '2099-01-01';
assert.equal(allSkipped.isSkipped(0,0),false);

// Drafts are tab-local and must match the exact unedited session, even
// when a correction in a second window leaves the set count unchanged.
{
    environment();
    globalThis.sessionStorage = new Map();
    sessionStorage.setItem = sessionStorage.set;
    sessionStorage.getItem = sessionStorage.get;
    sessionStorage.removeItem = sessionStorage.delete;
    const first = await engine(), id = first.protocolData[0].exercises[0]._exerciseId;
    const notice = {querySelector(){return this;}};
    const values = {weight:'57.5',reps:'11',phase:'work',rir:'0'};
    const form = {dataset:{exercise:id},querySelector:()=>notice,
        elements:Object.fromEntries(Object.entries(values).map(([k,value]) => [k,{value}]))};
    const drafts = new SetDrafts(first);
    drafts.track(form,'weight','reps');
    const reload = new SetDrafts(await engine());
    form.elements.weight.value = '';
    assert.equal(reload.restore(form),false);
    assert.match(notice.textContent,/57.5 kg.*11 reps.*0 RIR/);
    assert.equal(form.elements.weight.value,'');
    assert.ok(reload.restore(form,true));
    assert.equal(form.elements.weight.value,'57.5');
    assert.equal((await first.exportHistory()).logs.length,0);
    const other = await engine();
    await other.logSet(id,40,8);
    await first.refresh();
    drafts.prune();
    assert.equal(sessionStorage.size,0);
    drafts.track(form,'weight');
    assert.ok(await other.editSet(id,1,42,8,other.getExerciseLogs(id)[0],other.currentSession.session_id));
    await first.refresh();
    drafts.prune();
    assert.equal(sessionStorage.size,0);
    drafts.track(form,'reps');
    await first.swapExercise(0,0,first.getSwapOptions(id)[0].id,'session');
    drafts.prune();
    assert.equal(sessionStorage.size,0);
    delete globalThis.sessionStorage;
}

{
    environment();
    const current = await engine();
    await current.setDay(1);
    const id = 'NEUTRAL_PULLUP';
    const slot = current.protocolData[1].exercises.findIndex(e => e._exerciseId === id);
    for (const weight of [0,10]) assert.ok(await current.logSet(id,weight,8));
    const [bw,weighted] = current.getExerciseLogs(id);
    assert.equal(setResult(bw),'BW × 8');
    assert.equal(setResult(weighted),'BW + 10 kg × 8');
    const transmitted = structuredClone(current.logs[0]);
    assert.ok(await current.editSet(id,2,12.5,9,weighted,current.currentSession.session_id,'work',0));
    await current.storage.markWorkoutLogSynced(transmitted);
    const snapshot = await (await engine()).exportHistory();
    assert.equal(snapshot.logs[0].sync_status,'pending');
    assert.equal(snapshot.logs[0].sets[1].load_kind,'added');
    assert.equal(snapshot.logs[0].sets[1].rpe,10);
    environment();
    const restored = await engine();
    await restored.restoreHistory(JSON.stringify(snapshot));
    assert.equal(setResult(restored.getExerciseLogs(id)[1]),'BW + 12.5 kg × 9');
    assert.ok(await restored.swapExercise(1,slot,'LAT_PULLDOWN','session'));
    assert.ok(await restored.logSet('LAT_PULLDOWN',50,10));
    assert.equal(setResult(restored.getExerciseLogs('LAT_PULLDOWN')[0]),'50 kg × 10');
    const old = {...weighted,load_kind:undefined};
    assert.match(setResult(old,false,true),/basis unknown/);
    restored.logs = [{...transmitted,session_id:'old',sets:[old]}];
    const reference = setReference(restored,id,[],'work');
    assert.equal(reference.draft,undefined);
    assert.deepEqual(reference.progression,[]);
}

// Restore is all-or-nothing, including duplicate keys and concurrent use.
{
    const helpers = await import('./test_helpers.mjs');
    helpers.environment();
    const source = await helpers.engine();
    const lift = source.protocolData[0].exercises[0];
    await source.logSet(lift._exerciseId,50,8,null,'work');
    await source.finishSession();
    const backup = await source.exportHistory();
    helpers.environment();
    const dest = await helpers.engine();
    const duplicate = {...backup,logs:[...backup.logs,...backup.logs]};
    await assert.rejects(dest.restoreHistory(JSON.stringify(duplicate)));
    await assert.rejects(dest.restoreHistory(JSON.stringify({...backup,active:null})));
    await assert.rejects(dest.restoreHistory(JSON.stringify({...backup,bad:'<img>'})));
    assert.equal((await dest.exportHistory()).workouts.length,0);
    await dest.restoreHistory(JSON.stringify(backup));
    const restored = await (await helpers.engine()).exportHistory();
    assert.deepEqual(restored.logs,backup.logs);
    assert.deepEqual(restored.workouts,backup.workouts);
    assert.deepEqual(restored.active.schedule,backup.active.schedule);
    await assert.rejects(dest.restoreHistory(JSON.stringify(backup)),/empty training history/);
    helpers.environment();
    const busy = await helpers.engine();
    await busy.toggleComplete('ex-0-0',0);
    assert.equal(busy.trainingStatsSnapshot().workouts.length,1);
    assert.equal(busy.summaries.length,0);
    await assert.rejects(busy.restoreHistory(JSON.stringify(backup)),/empty training history/);
    assert.equal(busy.state.done[0]['ex-0-0'],true);
}

// Local corrections must survive reload without changing a different session.
{
    environment();
    const app = await engine();
    const lift = app.protocolData[0].exercises[0];
    const id = app.cycleId + ':0';
    const log = n => app.logSet(lift._exerciseId, n, 8);
    await app.toggleComplete('ex-1-0',1);
    for(let i=0;i<lift.sets;i++) assert.ok(await log(30+i));
    const old = structuredClone(app.logs[0].sets[0]);
    assert.ok(app.state.done[0]['ex-0-0']);
    assert.ok(await app.deleteSet(lift._exerciseId, old, id));
    assert.equal(app.state.done[0]['ex-0-0'],false);
    assert.equal(await app.deleteSet(lift._exerciseId, old, id),false);
    assert.equal(app.logs[0].sets[0].weight_kg,31);
    assert.equal(app.logs[0].sets[0].set_number,1);
    const stale = app.previewDiscard(id);
    await log(45);
    assert.equal(await app.discardWorkout(stale),false);
    const logs = structuredClone(app.logs);
    const mutate = app.storage.mutateWorkout;
    app.storage.mutateWorkout = reducer => mutate.call(app.storage, (...args) => {
        reducer(...args);
        throw new Error('Interrupted discard');
    });
    assert.equal(await app.discardWorkout(app.previewDiscard(id)),false);
    app.storage.mutateWorkout = mutate;
    assert.deepEqual((await engine()).logs, logs);
    assert.ok(await app.discardWorkout(app.previewDiscard(id)));
    const empty = await engine();
    assert.equal(empty.logs.length,0);
    assert.ok(!(await empty.exportHistory()).active.scheduleUndo);
    assert.ok(empty.state.done[1]['ex-1-0']);
    assert.equal(empty.previewDiscard(id),null);
    assert.ok(await empty.undoSchedule());
    const back = await engine();
    assert.deepEqual(back.logs,logs);
    while(back.logs.length) assert.ok(await back.deleteSet(lift._exerciseId,back.logs[0].sets[0],id));
    assert.equal((await engine()).logs.length,0);
    await back.setDay(1);
    await back.finishSession();
    assert.equal(back.previewDiscard(back.cycleId+':1'),null);
}
{
    environment();
    const app = await engine();
    const {addDays} = await import('./src/core/TrainingSchedule.js');
    const date = addDays(app.storage.getDateKey(),-3);
    const apply = intent => app.applySchedule(app.previewSchedule(intent));
    assert.ok(await apply({type:'add',kind:'activity',extraRun:true,performed:true,date}));
    const run = app.state.schedule.entries.find(e=>e.extraRun);
    assert.ok(await apply({type:'correctRun',id:run.id,kind:'run'}));
    assert.equal((await engine()).getScheduleView().planning.lastRunDate,date);
    assert.ok(await apply({type:'correctRun',id:run.id,kind:'regular'}));
    assert.ok(await apply({type:'watchRun',date,extra:true,entryId:run.id,recordingId:'891'}));
    assert.throws(()=>app.previewSchedule({type:'correctRun',id:run.id,kind:'run'}),/manual runs/);
}
{
    environment();
    const app = await engine();
    const {addDays} = await import('./src/core/TrainingSchedule.js');
    const date = app.storage.getDateKey();
    const push = app.cycleId+':0';
    await app.logSet(app.protocolData[0].exercises[0]._exerciseId,35,7);
    await app.storage.mutateWorkout(workout=>{
        workout.schedule.entries.find(e=>e.id===push).date=addDays(date,-2);
        return {workout};
    });
    const phone = await engine();
    const watch = {kind:'strength',split:'Push A',id:'901',started:date+'T12:00:00'};
    phone.setGarminActivities([watch,{...watch,id:'902'}]);
    await phone.reconcileGarminStrength();
    assert.equal(phone.summaries.length,0);
    phone.setGarminActivities([watch]);
    await phone.reconcileGarminStrength();
    const fixed = await engine();
    assert.equal(fixed.summaries.find(s=>s.id===push)?.watchStrength,watch.id);
    assert.deepEqual(fixed.logs,app.logs);
}
{
    environment();
    const app = await engine();
    const {addDays} = await import('./src/core/TrainingSchedule.js');
    const date = addDays(app.storage.getDateKey(),-2);
    const id = app.cycleId+':0';
    await app.toggleComplete('ex-0-0',0);
    const watch = {kind:'strength', id:'903', started:date+'T12:00:00'};
    app.setGarminActivities([watch]);
    app.storage.setLightState('hv3_garmin_workout_links', {903:id});
    await app.reconcileGarminStrength([watch],{startedOnly:true});
    const fixed = await engine();
    assert.equal(fixed.summaries.find(s=>s.id===id)?.sessionId,date);
    assert.equal(fixed.getDaySummary(0).completedExercises,1);
    assert.equal(fixed.logs.length,0);
}
