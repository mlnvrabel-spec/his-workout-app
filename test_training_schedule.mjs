import assert from 'node:assert/strict';
import { dateKey, addDays, reconcileSchedule, proposeSchedule, scheduleEntries, nextScheduleCycleId, suggestedRunDate } from './src/core/TrainingSchedule.js';

const protocolData = ['Push A', 'Pull A', 'Push B', 'Pull B'].map(title => ({ title }));
const context = (today = '2026-11-03', extra = {}) => ({ today, cycleId: 'c1', workout: { cycleId: 'c1', done: {} }, protocolData, summaries: [], logs: [], ...extra });
const ctx = context();
const gyms = schedule => schedule.entries.filter(entry => entry.kind === 'gym').sort((a, b) => schedule.cycleIds.indexOf(a.cycleId) - schedule.cycleIds.indexOf(b.cycleId) || a.day - b.day);
const gymDates = schedule => gyms(schedule).map(entry => entry.date);
const act = (schedule, intent, current = ctx) => proposeSchedule(schedule, intent, current).schedule;
const summary = (day, date, cycleId = 'c1') => ({ id: `${cycleId}:${day}`, cycleId, day, sessionId: date, completedAt: `${date}T18:00:00Z`, title: protocolData[day].title });
// Plan and edit dates: availability, recorded history, cadence and post-run Recovery.
const flexibleContext = context('2026-11-02');
const flexible = reconcileSchedule(null, flexibleContext);
const weekDates = schedule => gymDates(schedule).filter(date => date >= '2026-11-02' && date <= '2026-11-08');
assert.deepEqual(weekDates(flexible), ['2026-11-03', '2026-11-04', '2026-11-06', '2026-11-07', '2026-11-08']);
assert.deepEqual(gyms(flexible).slice(0, 5).map(entry => entry.day), [0, 1, 2, 3, 0], 'Split crosses weeks without resetting');
const manualRest = act(flexible, { type: 'add', kind: 'rest', date: '2026-11-06' }, flexibleContext);
const manualRun = act(manualRest, { type: 'add', kind: 'run', date: '2026-11-07' }, flexibleContext);
assert.deepEqual(weekDates(manualRun), ['2026-11-03', '2026-11-04'], 'Two gyms is valid when a run, recovery and chosen rest constrain the week');
assert.deepEqual(reconcileSchedule(manualRun, flexibleContext), manualRun);
let base = reconcileSchedule(null, ctx);
assert.equal(nextScheduleCycleId(base, 'c1'), 'c1~1');
const preview = proposeSchedule(base, {type:'change',id:'c1:1',kind:'run',date:'2026-11-04'},ctx);
assert.deepEqual(preview.changes.filter(c=>c.kind==='gym' && c.action==='moved').slice(0,3).map(c=>[c.title,c.from,c.to]),[
    ['Pull A','2026-11-04','2026-11-06'],['Push B','2026-11-06','2026-11-07'],['Pull B','2026-11-07','2026-11-08']]);
assert.ok(preview.changes.some(c=>c.recovery && c.to==='2026-11-05'),'Recovery is visible even on recurring Rest');
assert.equal(gymDates(base)[1],'2026-11-04','Cancelling the preview leaves the plan intact');
const friday = act(base, { type: 'change', id: 'c1:2', kind: 'run', date: '2026-11-06' });
assert.equal(friday.entries.find(e => e.id === 'c1:2').date, '2026-11-08', 'Friday run reserves Saturday recovery, then Sunday gym before Monday recurring rest');
assert.ok(scheduleEntries(friday, ctx).some(e => e.date === '2026-11-07' && e.recovery));
assert.ok(scheduleEntries(friday, ctx).some(e => e.date === '2026-11-09' && e.recurring));
const thursday = act(base, { type: 'change', id: 'office:2026-11-05', kind: 'run', date: '2026-11-05' });
assert.ok(!gymDates(thursday).includes('2026-11-06'), 'Thursday run protects Friday');
assert.ok(scheduleEntries(thursday, ctx).some(e => e.id === 'office:2026-11-12'), 'Only this recurring occurrence changes');
assert.throws(() => act(thursday, { type: 'add', kind: 'gym', date: '2026-11-06' }), /Recovery/);
const deletedRun = act(friday, { type: 'remove', id: friday.entries.find(e => e.kind === 'run' && e.source === 'manual').id });
assert.ok(gymDates(deletedRun).includes('2026-11-07'), 'Deleting a run releases its derived recovery');
assert.ok(!gymDates(deletedRun).includes('2026-11-06'), 'The explicitly deleted date stays available');
base = act(base, { type: 'add', kind: 'run', date: '2026-11-01', performed: true });
const recordedRun = base.entries.find(entry => entry.kind === 'run' && entry.status === 'completed');
assert.equal(suggestedRunDate(base, ctx), '2026-11-08', 'The planner reserves an eligible run inside its window before Monday rest');
base = act(base, { type: 'add', kind: 'run', date: '2026-11-08' });
const runId = base.entries.find(entry => entry.kind === 'run' && entry.source === 'manual' && entry.status === 'planned').id;
const untouched = structuredClone(base);
const offices = act(base, { type: 'officeDays', days: [2, 5] });
assert.deepEqual(offices.entries.find(entry => entry.id === recordedRun.id), recordedRun);
assert.ok(gymDates(offices).filter(date => date >= ctx.today).every(date => ![2,5].includes(new Date(date+'T12:00:00Z').getUTCDay())));
const insertedRun = proposeSchedule(base, { type: 'move', id: runId, date: '2026-11-10' }, ctx);
assert.ok(!gymDates(insertedRun.schedule).includes('2026-11-11'));
const pinned = act(base, { type: 'move', id: 'c1:3', date: '2026-11-10' });
assert.equal(pinned.entries.find(e => e.id === 'c1:3').pinnedDate, '2026-11-10');
assert.throws(() => act(pinned, { type: 'move', id: runId, date: '2026-11-10' }), /occupies/);
assert.deepEqual(gyms(pinned).map(e => e.id), gyms(base).map(e => e.id));
const runOn11 = act(base, { type: 'move', id: runId, date: '2026-11-11' });
const hike = proposeSchedule(runOn11, { type: 'add', kind: 'activity', title: 'Demanding hike', demanding: true, date: '2026-11-07' }, ctx);
assert.ok(gymDates(hike.schedule).includes('2026-11-08'));
assert.ok(hike.warnings.some(warning => warning.includes('no rest day is added automatically')));
const missedContext = context('2026-11-07', { summaries: [summary(0, '2026-11-03'), summary(1, '2026-11-04')], workout: { cycleId: 'c1', done: {}, activeDay: 2 } });
const missed = reconcileSchedule(base, missedContext);
assert.equal(missed.entries.find(e => e.id === 'c1:2').date, '2026-11-07');
assert.equal(missed.entries.find(e => e.id === 'c1:2').missedDate, '2026-11-06');
assert.deepEqual(reconcileSchedule(missed, missedContext), missed);
assert.deepEqual(base, untouched);
assert.deepEqual(act(base, { type: 'move', id: runId, date: '2026-11-10' }), insertedRun.schedule);
assert.throws(() => act(base, { type: 'move', id: 'c1:3', date: '2026-11-04' }), /before an unfinished/);
assert.throws(() => act(base, { type: 'move', id: 'c1:0', date: '2026-11-08' }), /occupies/);
assert.throws(() => act(base, { type: 'add', kind: 'rest', date: '2026-11-08' }), /occupies/);
const deletedGym = act(base, { type: 'remove', id: 'c1:0' });
assert.ok(!deletedGym.skippedSessionIds?.includes('c1:0'));
assert.equal(reconcileSchedule(deletedGym, ctx).entries.find(e => e.id === 'c1:0').date, '2026-11-04', 'Deleting an appointment retains the unfinished split');
const freed = act(insertedRun.schedule, { type: 'remove', id: runId });
assert.ok(gymDates(freed).includes('2026-11-11'));
const officeMoved = act(base, { type: 'move', id: 'office:2026-11-05', date: '2026-11-06' });
assert.ok(officeMoved.officeExceptions.includes('2026-11-05'));
assert.ok(!scheduleEntries(officeMoved, ctx).some(e => e.id === 'office:2026-11-05'));
assert.ok(scheduleEntries(officeMoved, ctx).some(e => e.id === 'office:2026-11-12'));
const officeRemoved = act(base, { type: 'remove', id: 'office:2026-11-05' });
assert.ok(scheduleEntries(officeRemoved, ctx).some(e => e.date === '2026-11-05' && e.kind === 'gym'), 'Released rest takes the next workout');
const changedLater = act(base, { type: 'officeDays', days: [2, 5] }, context('2026-11-06'));
assert.ok(scheduleEntries(changedLater, context('2026-11-06')).some(entry => entry.id === 'office:2026-11-05'), 'A future office change retains an elapsed Thursday');
const olderRules = structuredClone(base);
olderRules.officeRules[0].from = '2026-10-19';
assert.ok(scheduleEntries(olderRules, { ...ctx, since: '2026-10-19' }).some(entry => entry.kind === 'rest' && entry.date === '2026-10-26'), 'Expanded history includes recurring Rest');
const legacyRest = structuredClone(base);
legacyRest.entries.push({ id: 'office:legacy', kind: 'office', title: 'Office', date: '2026-11-09', status: 'planned' });
const normalizedRest = reconcileSchedule(legacyRest, ctx);
assert.equal(normalizedRest.entries.find(entry => entry.id === 'office:legacy').kind, 'rest', 'Old saved entries retain identity but become Rest');
assert.throws(() => act(base, { type: 'add', kind: 'office', date: '2026-11-09' }), /activity type/, 'New Office entries are unavailable');
const laterRecurring = act(officeMoved, { type: 'officeDays', days: [1, 5], effectiveDate: '2026-11-06' });
assert.equal(scheduleEntries(laterRecurring, ctx).filter(entry => entry.kind === 'rest' && entry.date === '2026-11-06').length, 1, 'Moved Rest and a new weekly rule never duplicate the same date');

// Backdating either moves the same occurrence or adds a distinct actual record.
const actualContext = context('2026-11-16', { summaries: [summary(0, '2026-11-03'), summary(1, '2026-11-04'), summary(2, '2026-11-06'), summary(3, '2026-11-07')] });
let late = reconcileSchedule(base, actualContext);
late = act(late, { type: 'move', id: runId, date: '2026-11-18' }, actualContext);
const lateBefore = gymDates(late);
const backdated = proposeSchedule(late, { type: 'move', id: runId, date: '2026-11-14', performed: true }, actualContext);
assert.equal(backdated.schedule.entries.find(entry => entry.id === runId).status, 'completed');
assert.equal(backdated.schedule.entries.find(entry => entry.id === runId).date, '2026-11-14');
assert.deepEqual(gyms(backdated.schedule).filter(entry => entry.status === 'completed'), gyms(late).filter(entry => entry.status === 'completed'), 'Recalculation preserves completed gym history');
assert.ok(backdated.changes.some(change => change.kind === 'gym'), 'Retrospective activity recalculates unfinished dates');
assert.equal(backdated.schedule.entries.filter(entry => entry.id === runId).length, 1);
const addedPast = proposeSchedule(late, { type: 'add', kind: 'run', date: '2026-11-14', performed: true }, actualContext);
assert.ok(addedPast.schedule.entries.some(entry => entry.id === runId && entry.date === '2026-11-18'));
assert.ok(addedPast.warnings.some(warning => warning.includes('4 days')));
assert.throws(() => act(late, { type: 'move', id: runId, date: '2026-11-14' }, actualContext), /record an activity/);
assert.throws(() => act(base, { type: 'add', kind: 'run', date: '2026-11-08', performed: true }), /future activity/);
const expired = reconcileSchedule(base, context('2026-11-09'));
assert.equal(expired.entries.find(entry => entry.id === runId).status, 'planned', 'Passing midnight never completes a run');
const recorded = act(expired, { type: 'complete', id: runId }, context('2026-11-09'));
assert.equal(recorded.entries.find(entry => entry.id === runId).status, 'completed');

// Completed/started gyms and actual activity history remain fixed, including conflicting truth.
const protectedContext = context('2026-11-04', { workout: { cycleId: 'c1', done: { 1: { 'ex-1-0': true } }, workoutDate: '2026-11-04' }, summaries: [summary(0, '2026-11-03')] });
const protectedPlan = reconcileSchedule(base, protectedContext);
assert.equal(protectedPlan.entries.find(entry => entry.id === 'c1:1').status, 'started');
assert.throws(() => act(protectedPlan, { type: 'move', id: 'c1:1', date: '2026-11-06' }, protectedContext), /has started/);
assert.throws(() => act(protectedPlan, { type: 'move', id: 'c1:0', date: '2026-11-06' }, protectedContext), /Completed/);
assert.throws(() => act(protectedPlan, { type: 'move', id: recordedRun.id, date: '2026-11-06' }, protectedContext), /Completed/);
const truth = proposeSchedule(protectedPlan, { type: 'add', kind: 'run', date: '2026-11-03', performed: true }, protectedContext);
assert.equal(truth.schedule.entries.filter(entry => entry.date === '2026-11-03' && entry.status === 'completed').length, 2);
assert.ok(truth.warnings.some(warning => warning.includes('Both actual records are preserved')));
const nowOffice = proposeSchedule(protectedPlan, { type: 'officeDays', days: [2, 3] }, protectedContext);
assert.equal(nowOffice.schedule.entries.find(entry => entry.id === 'c1:1').date, '2026-11-04');
assert.ok(nowOffice.warnings.some(warning => warning.includes('now a REST day')));
const setContext = context('2026-11-04', { logs: [{ session_id: 'c1:1', sets: [{ timestamp: '2026-11-04T18:00:00' }] }] });
assert.equal(reconcileSchedule(base, setContext).entries.find(entry => entry.id === 'c1:1').status, 'started', 'A logged set alone protects its workout');
const resumed = reconcileSchedule(base, context('2026-11-07', {
    summaries: [summary(0, '2026-11-03')],
    logs: [{ session_id: 'c1:1', sets: [{ timestamp: '2026-11-04T18:00:00' }] }]
}));
assert.equal(resumed.entries.find(entry => entry.id === 'c1:1').date, '2026-11-04', 'Started history stays on its actual start date');
assert.equal(resumed.entries.find(entry => entry.id === 'c1:2').date, '2026-11-10', 'An unfinished started workout gets the opportunity to resume before the next split');

// The projected cycle identity is adopted, not duplicated; history stays stable at rollover.
const nextContext = context('2026-11-10', { cycleId: 'c1~1', workout: { cycleId: 'c1~1', done: {} }, summaries: [summary(0, '2026-11-03'), summary(1, '2026-11-04'), summary(2, '2026-11-06'), summary(3, '2026-11-07')] });
const next = reconcileSchedule(base, nextContext);
assert.equal(next.entries.find(entry => entry.id === 'c1~1:0').date, '2026-11-10');
assert.equal(nextScheduleCycleId(next, 'c1~1'), 'c1~2');
assert.equal(new Set(next.entries.map(entry => entry.id)).size, next.entries.length);
assert.ok(gyms(next).filter(entry => entry.status === 'planned').length >= 12);
assert.deepEqual(reconcileSchedule(next, nextContext), next);
const historical = reconcileSchedule(base, context('2026-11-03', { summaries: [summary(0, '2026-10-25', 'older2'), summary(0, '2026-10-19', 'older1')] }));
assert.deepEqual(historical.cycleIds.slice(0, 3), ['older1', 'older2', 'c1']);

// Calendar arithmetic survives DST/month boundaries; failures do not return a partial cascade.
assert.equal(addDays('2026-10-25', 1), '2026-10-26');
assert.equal(addDays('2028-02-28', 1), '2028-02-29');
assert.throws(() => dateKey('2026-02-29'), /valid calendar/);
assert.throws(() => act(base, { type: 'add', kind: 'run', date: '2026-13-01' }), /valid calendar/);
assert.throws(() => act(base, { type: 'officeDays', days: [0, 1, 2, 3, 4, 5, 6] }), /available weekday/);
assert.throws(() => act(base, { type: 'move', id: 'c1:3', date: addDays(ctx.today, 729) }), /two years/);
const duplicate = structuredClone(base); duplicate.entries.push({ ...duplicate.entries[0] });
assert.throws(() => reconcileSchedule(duplicate, ctx), /duplicate sessions/);
assert.deepEqual(base, untouched, 'Rejected changes preserve the original schedule');
console.log('Training schedule: five scenarios, cycles, protected history, backdating, office exceptions, deterministic proposals and bounds OK');

// Backfilled rest is a record, not a request to rearrange current training.
const restBase = reconcileSchedule(null, ctx);
const backfilledRest = proposeSchedule(restBase, { type: 'add', kind: 'rest', date: '2026-11-02', performed: true }, ctx);
assert.deepEqual(gyms(backfilledRest.schedule), gyms(restBase));
assert.equal(backfilledRest.schedule.entries.find(entry => entry.kind === 'rest').status, 'completed');
assert.throws(() => proposeSchedule(backfilledRest.schedule, { type: 'add', kind: 'rest', date: '2026-11-02', performed: true }, ctx), /already/);
const withPastRun = act(restBase, { type: 'add', kind: 'run', date: '2026-11-01', performed: true });
assert.throws(() => proposeSchedule(withPastRun, { type: 'add', kind: 'rest', date: '2026-11-01', performed: true }, ctx), /already/);
assert.throws(() => proposeSchedule(restBase, { type: 'add', kind: 'rest', date: '2026-11-04', performed: true }, ctx), /future/);
const recurringPast = structuredClone(restBase);
recurringPast.officeRules = [{ from: '2026-10-01', days: [1, 4] }];
const pastRestOnWeeklyDay = act(recurringPast, { type: 'add', kind: 'rest', date: '2026-11-02', performed: true });
assert.equal(scheduleEntries(pastRestOnWeeklyDay, ctx).filter(entry => entry.date === '2026-11-02').length, 1, 'Recorded rest does not duplicate the weekly constraint');

// Returning to the split with no recorded 4x4 and two released recurring rests.
{
    const dec = context('2026-12-13', { summaries: [1,2,3].map(day => summary(day, '2026-12-' + (9 + day), 'previous')) });
    const plan = reconcileSchedule(null, dec);
    const released = ['14','17'].reduce((s,d) => act(s, {type:'remove', id:'office:2026-12-' + d}, dec), plan);
    const edited = ['15','16'].reduce((s,d) => act(s, {type:'add',kind:'rest',date:'2026-12-' + d}, dec), released);
    const days = scheduleEntries(edited, dec).filter(e => e.date >= dec.today && e.date <= '2026-12-18');
    assert.deepEqual(days.map(e => [e.date.slice(-2),e.kind === 'gym' ? e.title : e.kind]), [
        ['13','rest'],['14','run'],['15','rest'],['16','rest'],['17','Push A'],['18','Pull A']
    ]);
    assert.ok(days[0].streakBreak);
    assert.ok(days[2].recovery);
    assert.ok(!edited.entries.some(e => e.kind === 'run' && e.status === 'completed'));
    assert.equal(suggestedRunDate(reconcileSchedule(edited,{...dec,today:'2026-12-14'}),{today:'2026-12-14'}),'2026-12-14');
    const old = structuredClone(edited);
    delete old.restReleaseMigrated;
    old.clearedDates = ['2026-12-14','2026-12-17','2026-12-19'];
    const repaired = reconcileSchedule(old,dec);
    assert.deepEqual(repaired.clearedDates,['2026-12-19']);
    assert.equal(suggestedRunDate(repaired,dec),'2026-12-14');
    assert.equal(gyms(repaired).find(e=>e.id==='c1:0').date,'2026-12-17');
    const hold = act(repaired,{type:'remove',id:'c1:0'},dec);
    assert.ok(reconcileSchedule(hold,dec).clearedDates.includes('2026-12-17'));
}

{
    const open = act(null, {type:'officeDays', days:[], effectiveDate:ctx.today});
    assert.deepEqual(gymDates(open).slice(0,5), ['2026-11-03','2026-11-04','2026-11-05','2026-11-07','2026-11-08']);
    const hike = act(open, {type:'add',kind:'activity', demanding:true, date:'2026-11-06', title:'Hike'});
    assert.deepEqual(gymDates(hike).slice(0,3), ['2026-11-03','2026-11-04','2026-11-07']);
    assert.ok(scheduleEntries(hike,ctx).some(e => e.date === '2026-11-05' && e.streakBreak));
    const easy = act(open, {type:'add',kind:'activity', demanding:false, date:'2026-11-06', title:'Walk'});
    assert.equal(gymDates(easy)[2],'2026-11-05');
    const fixed = act(open, {type:'add',kind:'run',date:'2026-11-06'});
    assert.equal(gymDates(fixed)[2],'2026-11-08');
    assert.equal(fixed.entries.find(e => e.kind === 'run' && e.source === 'manual').date,'2026-11-06');
    assert.deepEqual(reconcileSchedule(fixed,ctx),fixed);
    const previous = context('2026-11-03',{summaries:[1,2,3].map((day,i)=>summary(day,['2026-10-31','2026-11-01','2026-11-02'][i],'prev'))});
    const overdue = act(null,{type:'add',kind:'run',date:'2026-10-20',performed:true},previous);
    assert.equal(suggestedRunDate(overdue,previous),'2026-11-04');
    assert.equal(gyms(overdue).find(e=>e.id==='c1:0').date,'2026-11-06');
}
