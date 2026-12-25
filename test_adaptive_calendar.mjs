import assert from 'node:assert/strict';
import { environment, engine } from './test_helpers.mjs';
import { reconcileSchedule, proposeSchedule, planningSummary, scheduleEntries, addDays } from './src/core/TrainingSchedule.js';

const context = { today: '2026-11-03', cycleId: 'c1', workout: { cycleId: 'c1', done: {} },
    protocolData: ['Push A', 'Pull A', 'Push B', 'Pull B'].map(title => ({ title })), summaries: [], logs: [] };
const act = (schedule, intent, ctx = context) => proposeSchedule(schedule, intent, ctx).schedule;
const initial = reconcileSchedule(null, context);
{
    const {runContext} = await import('./src/ui/Overview.js');
    const window = {...context,today:'2026-12-23',activeDay:1,
        summaries:[{id:'c1:0',cycleId:'c1',day:0,sessionId:'2026-12-23',title:'Push A'}]};
    const before = reconcileSchedule(null,window);
    const getGym = plan => plan.entries.filter(e=>e.kind==='gym' && e.status==='planned' &&
        e.date>='2026-12-24' && e.date<='2026-12-30');
    for (const [date, count] of [['2026-12-25',3],['2026-12-26',3],['2026-12-27',4]]) {
        const entry = before.entries.find(e => e.date === date);
        const preview = proposeSchedule(before,{type:'change',id:entry.id,kind:'run',date},window);
        const {start,end,before:from,after,deferred,recovery} = preview.runImpact;
        assert.deepEqual([start,end,from,after],['2026-12-24','2026-12-30',4,count]);
        assert.equal(getGym(preview.schedule).length,count);
        assert.equal(deferred?.date,count === 3 ? '2027-01-01' : undefined);
        assert.equal(recovery,addDays(date,1));
    }
    const regular = proposeSchedule(before,{type:'add',kind:'activity',extraRun:true,runOnly:false,date:'2026-12-25'},window);
    assert.equal(regular.runImpact.recovery,null);
    assert.deepEqual(getGym(before),getGym(regular.schedule));
    const planned = {source:'planner',date:'2026-12-27',id:'run'};
    const view = {entries:[{runId:'run',recovery:true,recurring:true,date:'2026-12-28'}],planning:planningSummary(regular.schedule,window)};
    assert.match(runContext(view,planned),/Suggested · no recorded 4×4 yet.*\nRecovery overlaps/);
    view.planning = {lastRunDate:'2026-12-12',dueDate:'2026-12-19',latestDate:'2026-12-22',conflict:true};
    assert.match(runContext(view,planned),/Last 4×4.*\nTarget .*priority by.*\nPlan falls outside/);
}
assert.equal(planningSummary(initial, context).lastRunDate, null);
assert.equal(planningSummary(initial, context).overdue, false, 'Unknown history must not become overdue');
const low = act(initial, { type: 'add', kind: 'run', date: '2026-10-31', performed: true });
assert.equal(planningSummary(low, context).nextRunDate, '2026-11-08', 'With a low gym average, Sunday run uses existing Monday rest');
const summaries = Array.from({ length: 14 }, (_, i) => ({ id: `old${i}:0`, cycleId: `old${i}`, day: 0, sessionId: addDays(context.today, -i - 1), title: 'Push A' }));
const comeback = { ...context, summaries: [0,1,4,5].map(i => summaries[i]) };
const resumed = planningSummary(reconcileSchedule(low, comeback), comeback);
assert.equal(resumed.gymAverage, 1);
assert.equal(resumed.nextRunDate, '2026-11-07', 'Four recent gym sessions remove catch-up pressure after a break');
const richContext = { ...context, summaries };
const rich = reconcileSchedule(low, richContext);
assert.equal(planningSummary(rich, richContext).gymAverage, 3.5);
assert.equal(planningSummary(rich, richContext).nextRunDate, '2026-11-07', 'When the gym target is met, the run can use the earlier eligible date');
const boundary = reconcileSchedule(low, { ...context, summaries: [
    { ...summaries[0], sessionId: addDays(context.today, -27) },
    { ...summaries[1], sessionId: addDays(context.today, -28) },
] });
assert.equal(planningSummary(boundary, context).gymAverage, .25, '28-day count includes today minus 27, excludes minus 28');
const deadline = act(initial, { type: 'add', kind: 'run', date: '2026-10-30', performed: true });
assert.ok(planningSummary(deadline, context).nextRunDate <= '2026-11-08', 'Reserve a run before day-ten Monday rest');
const unrecorded = act(low, { type: 'add', kind: 'run', date: '2026-11-06' });
assert.equal(planningSummary(unrecorded, context).lastRunDate, '2026-10-31', 'Planning does not reset actual cadence');
for (const values of [{ runTargetDays: 0 }, { runLatestDays: 6 }, { gymTargetPerWeek: NaN }]) {
    assert.throws(() => act(initial, { type: 'preferences', preferences: { runTargetDays: 7, runLatestDays: 10, gymTargetPerWeek: 3.5, ...values } }), /Choose a run target/);
}
const manualEarly = act(low, { type: 'add', kind: 'run', date: '2026-11-04' });
assert.ok(manualEarly.entries.some(e => e.kind === 'run' && e.date === '2026-11-04' && e.source === 'manual'), 'Before day seven remains a user choice');
const protectedGym = act(initial, { type: 'move', id: 'c1:2', date: '2026-11-07' });
assert.throws(() => act(protectedGym, { type: 'add', kind: 'run', date: '2026-11-06' }), /day after.*fixed/);
const todayPlan = act(initial, { type: 'change', id: 'c1:0', kind: 'run', date: context.today });
assert.equal(todayPlan.entries.find(e => e.kind === 'run' && e.date === context.today).status, 'planned');
const recordedToday = act(initial, { type: 'change', id: 'c1:0', kind: 'run', date: context.today, performed: true });
assert.equal(recordedToday.entries.find(e => e.kind === 'run' && e.date === context.today).status, 'completed');
assert.ok(!recordedToday.entries.some(e => e.kind === 'gym' && e.date === '2026-11-04'));

const RealDate = Date;
globalThis.Date = class extends RealDate {
    constructor(...args) { super(...(args.length ? args : ['2026-11-03T18:00:00'])); }
    static now() { return new RealDate('2026-11-03T18:00:00').getTime(); }
};
try {
    environment(); let a = await engine();
    const save = async intent => assert.equal(await a.applySchedule(a.previewSchedule(intent)), true, JSON.stringify(intent));
    const on = date => a.getScheduleView().entries.filter(e => e.date === date);
    const fridayGym = on('2026-11-06').find(e => e.kind === 'gym');
    await save({ type: 'change', id: fridayGym.id, kind: 'run', date: '2026-11-06' });
    assert.ok(on('2026-11-07').some(e => e.recovery));
    assert.ok(on('2026-11-08').some(e => e.id === fridayGym.id));
    const runUndo = on('2026-11-06')[0].undo.id;
    await save({ type: 'change', id: fridayGym.id, kind: 'rest', date: '2026-11-08' });
    a = await engine();
    assert.equal(await a.undoSchedule(runUndo), true, 'Friday Undo remains valid after independent Sunday Rest');
    assert.ok(on('2026-11-06').some(e => e.kind === 'gym'));
    assert.ok(on('2026-11-07').some(e => e.kind === 'gym'));
    assert.ok(on('2026-11-08').some(e => e.kind === 'rest'));
    assert.ok(!on('2026-11-07').some(e => e.recovery));
    a = await engine();
    const sundayUndo = on('2026-11-08')[0].undo;
    assert.equal(sundayUndo.available, true);
    const transaction = a.storage.mutateWorkout.bind(a.storage);
    a.storage.mutateWorkout = reducer => transaction((...args) => { reducer(...args); throw new Error('Injected Undo failure'); });
    assert.equal(await a.undoSchedule(sundayUndo.id), false);
    a = await engine();
    assert.ok(on('2026-11-08').some(e => e.kind === 'rest'), 'Failed Undo cannot leak calendar changes');
    assert.equal(await a.undoSchedule(sundayUndo.id), true);
    assert.ok(on('2026-11-08').some(e => e.kind === 'gym'));
    await save({ type: 'preferences', preferences: { runTargetDays: 5, runLatestDays: 8, gymTargetPerWeek: 3 } });
    a = await engine();
    assert.equal(a.getScheduleView().preferences.runTargetDays, 5);
    assert.equal(await a.undoSchedule(a.getScheduleView().settingsUndo.id), true);
    assert.equal(a.getScheduleView().preferences.runTargetDays, 7);
    await save({ type: 'add', kind: 'activity', title: 'Walk', date: '2026-11-06' });
    const activity = on('2026-11-06').find(e => e.kind === 'activity');
    const firstUndo = activity.undo.id;
    await save({ type: 'change', id: activity.id, kind: 'activity', title: 'Hike', date: '2026-11-06' });
    assert.equal(await a.undoSchedule(firstUndo), false, 'Undo cannot overwrite a later edit of the same card');
    assert.equal(on('2026-11-06')[0].title, 'Hike');
    const latestUndo = on('2026-11-06')[0].undo.id;
    await a.toggleComplete('ex-0-0', 0);
    assert.equal(await a.undoSchedule(latestUndo), false, 'Saved training makes an old planning inverse unavailable');
    assert.equal(on('2026-11-06')[0].title, 'Hike');
} finally { globalThis.Date = RealDate; }
console.log('Adaptive calendar: rolling history, run windows, recovery, user choices, card Undo and durable rollback OK');

const runImport = { type:'watchRun', date:context.today, recordingId:'2345' };
const easy = act(initial,{...runImport,extra:true});
assert.equal(planningSummary(easy,context).lastRunDate,null);
const gymDates = s => s.entries.filter(e=>e.kind==='gym').map(e=>e.date);
assert.deepEqual(gymDates(easy),gymDates(initial));
const regular = { type: 'add', kind: 'activity', extraRun: true, date: context.today };
const morning = act(initial, regular);
const plannedRegular = morning.entries.find(e => e.extraRun);
assert.deepEqual(gymDates(morning), gymDates(initial));
const linkedRegular = act(morning, { ...runImport, extra: true, entryId: plannedRegular.id });
assert.equal(linkedRegular.entries.filter(e => e.extraRun).length, 1);
assert.equal(linkedRegular.entries.find(e => e.extraRun).status, 'completed');
assert.deepEqual(gymDates(linkedRegular), gymDates(initial));
const solo = act(morning, { ...regular, type: 'change', id: plannedRegular.id, runOnly: true });
assert.deepEqual(gymDates(act(solo, { type: 'remove', id: plannedRegular.id })), gymDates(initial));
for (const day of [solo, act(initial, { ...regular, performed: true, runOnly: true }),
    act(initial, { ...runImport, extra: true, runOnly: true })]) {
    assert.equal(gymDates(day)[0], '2026-11-04');
    assert.equal(planningSummary(day, context).lastRunDate, null);
    assert.ok(!scheduleEntries(day, context).some(e => e.date === '2026-11-04' && e.recovery));
}
const hard = act(initial,runImport);
assert.equal(planningSummary(hard,context).lastRunDate,context.today);
assert.equal(gymDates(hard)[0], '2026-11-06');
assert.throws(()=>act(hard,runImport),/already linked/);
const unlinked=act(hard,{...runImport,unlink:true});
assert.equal(planningSummary(unlinked,context).lastRunDate,context.today);
const recorded=unlinked.entries.find(e=>e.kind==='run' && e.status==='completed');
const relinked=act(unlinked,{...runImport,entryId:recorded.id});
assert.equal(relinked.entries.filter(e=>e.kind==='run' && e.status==='completed').length,1);
environment();
const watched=await engine();
const intent={...runImport,date:watched.getScheduleView().today,extra:true};
assert.ok(await watched.applySchedule(watched.previewSchedule(intent)));
const reloaded=await engine();
assert.equal(reloaded.getScheduleView().averages[1].run.count,1);
assert.ok(await reloaded.undoSchedule());
assert.equal(reloaded.getScheduleView().averages[1].run.count,0);

import { recordNamedRuns } from './src/ui/PhoneGarmin.js';
const namedRun = { id:'988', kind:'run', started:intent.date+'T14:00:00', norwegian:true };
const ordinary = {...namedRun, norwegian:false};
assert.deepEqual(await recordNamedRuns(reloaded, [], [ordinary]), {recorded:0, review:0, retry:[]});
assert.deepEqual(await recordNamedRuns(reloaded, [], [namedRun,{...namedRun,id:'989'}]), {recorded:0, review:2, retry:[]});
assert.deepEqual(await recordNamedRuns(reloaded, [], [namedRun,{...ordinary,id:'989'}]), {recorded:0, review:1, retry:[]});
assert.deepEqual(await recordNamedRuns(reloaded, [ordinary], [namedRun]), {recorded:1, review:0, retry:[]});
assert.equal(reloaded.getScheduleView().planning.lastRunDate,intent.date);
assert.ok(await reloaded.undoSchedule());
assert.equal((await recordNamedRuns(reloaded,[namedRun],[namedRun])).recorded,0);
assert.equal(reloaded.getScheduleView().averages[1].run.count,0);
