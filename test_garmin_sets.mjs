import assert from 'node:assert/strict';
import { environment, engine } from './test_helpers.mjs';
import { addDays } from './src/core/TrainingSchedule.js';
import { fitExercises, fitPlan } from './src/core/GarminFit.js';
import { setReference, phaseLabel } from './src/core/SetRecord.js';
import { muscleSummary } from './src/core/TrainingStats.js';
import { fetchStrengthSets, saveStrengthSets } from './src/ui/PhoneGarmin.js';
import { GarminSync } from './src/core/GarminSync.js';
import { ChatAssistant } from './src/core/ChatAssistant.js';

const fresh = () => { environment(); return engine(); };
const day = (app, ago=0) => addDays(app.storage.getDateKey(), -ago);
const strength = (date, sets, split='Push A', id='101') =>
    ({id,kind:'strength',split,started:date+'T12:05:00',sets});
const press='LOW_INC_DB_PRESS';
const load = (reps,kg=100) => [
    {pair:[0,9],phase:'warmup',step:0,reps:12,kg:40,offset:0},
    ...reps.map((r,i)=>({pair:[0,9],phase:'work',step:2*i+2,position:i+1,total:3,reps:r,kg,offset:(i+1)*120}))
];
async function sync(app,...activities) {
    app.setGarminActivities(activities);
    await app.reconcileGarminStrength();
}

{
    const app = await fresh(), rows=load([10,9,8]);
    const old = strength(day(app,7),undefined);
    await sync(app,old);
    const id = app.summaries[0].id, current=app.cycleId, active=app.state.activeDay;
    assert.equal(app.logs.length,0);
    const full={...old,sets:rows};
    await sync(app,full);
    assert.equal(app.logs.length,1,'An already matched recording must gain its actual sets');
    const log=app.logs[0];
    assert.equal(log.session_id,id);
    assert.equal(log.exercise_id,press);
    assert.equal(log.sync_status,'synced');
    assert.deepEqual(log.sets.map(s=>[s.set_type,s.weight_kg,s.reps]),
        [['warmup',40,12],['work',100,10],['work',100,9],['work',100,8]]);
    assert.ok(log.sets.every(s=>s.rpe===null && s.rpe_source==='unreported' && s.source==='garmin'));
    assert.equal(new Date(log.sets[1].timestamp).getMinutes(),7);
    assert.equal(app.cycleId,current);
    assert.equal(app.state.activeDay,active);
    const saved=await app.exportHistory();
    await sync(app,full);
    await sync(app,old);
    const restored=await engine();
    assert.deepEqual((await restored.exportHistory()).logs,saved.logs);
    assert.deepEqual(restored.summaries,saved.workouts);
    assert.equal(restored.getScheduleView().averages[1].gym.count,1);
    const chest = muscleSummary(restored.trainingStatsSnapshot(),restored.exerciseLibrary,day(restored),28)[0];
    assert.deepEqual([chest.current,chest.estimated],[3,0]);
    const recovery=await fresh();
    await recovery.restoreHistory(JSON.stringify(saved));
    assert.deepEqual((await recovery.exportHistory()).logs,saved.logs);
    assert.ok(await recovery.restartCycle());
    assert.equal(setReference(recovery,press,[],'work').draft.weight_kg,100);
    assert.equal(recovery.progression(press).kind,'reps');
    assert.deepEqual(fitPlan(recovery).lifts[0].sets.map(s=>[s.kg,s.reps]),[[40,12],[100,10],[100,10],[100,8]]);
}

{
    const app=await fresh();
    const id=app.cycleId+':0';
    await app.logSet(press,87.5,8,9);
    const manual=structuredClone(app.logs[0].sets[0]);
    const recording=strength(day(app),load([9,8,7]));
    const other=await engine();
    await Promise.all([sync(app,recording),sync(other,recording)]);
    const again=await engine(), saved=await again.exportHistory();
    assert.equal(saved.workouts.length,1);
    assert.equal(saved.workouts[0].id,id);
    assert.equal(saved.logs.length,1);
    assert.equal(saved.logs[0].sync_status,'pending');
    assert.deepEqual(saved.logs[0].sets.find(s=>!s.source),manual,'Keep the phone correction and effort');
    assert.deepEqual(saved.logs[0].sets.map(s=>s.reps),[12,8,8,7]);
    assert.equal(new Set(saved.logs[0].sets.map(s=>s.set_number)).size,4);
    assert.equal(saved.workouts[0].completedExercises,1);
    assert.equal(again.state.activeDay,1);
    assert.equal(again.getScheduleView().averages[1].gym.count,1);
    again.setGarminActivities([recording]);
    await again.linkGarminWorkout(recording.id,null);
    await sync(again,recording);
    assert.deepEqual((await again.exportHistory()).logs,saved.logs,'Unlink keeps the saved workout');
}

{
    const app=await fresh();
    await app.finishSession();
    const cycle=app.cycleId, active=app.state.activeDay;
    await sync(app,strength(day(app,6),load([10,10,10])));
    assert.equal(app.summaries.length,2,'A later completion must not hide an older recording');
    assert.equal(app.cycleId,cycle);
    assert.equal(app.state.activeDay,active);
    assert.equal(app.getScheduleView().averages[1].gym.count,2);
    const next=await fresh();
    await sync(next,strength(day(next),[{pair:[0,10],step:2,kg:45,reps:9}],'Push B'));
    assert.equal(next.summaries[0].day,2,'A watch workout can occur before its planned date');
    assert.equal(next.logs[0].exercise_id,'HIGH_INC_SMITH');
    assert.equal(next.state.activeDay,3);
}

{
    const app=await fresh();
    await app.swapExercise(0,1,'LEG_PRESS');
    await app.toggleSkip(0,4);
    await app.reorderExercise(0,2,0);
    const order=app.getExerciseOrder();
    await app.toggleComplete('ex-0-0',0);
    const recording=strength(day(app),[{pair:[28,0],step:6,kg:50,reps:12},{pair:[28,0],step:8,kg:95,reps:7}]);
    await sync(app,recording);
    assert.deepEqual(app.summaries[0].order,order);
    assert.deepEqual(app.summaries[0].skippedSlots,[4]);
    assert.deepEqual(app.logs[0].sets.map(s=>s.set_type),['warmup','work']);
    const backup=await app.exportHistory();
    const copy=await fresh();
    await copy.restoreHistory(JSON.stringify(backup));
    assert.equal(copy.summaries[0].exercises[1]._exerciseId,'LEG_PRESS');
    assert.deepEqual((await copy.exportHistory()).logs,backup.logs);
}

{
    const app=await fresh();
    const recording=strength(day(app),load([10,10,10]));
    const save=app.storage.mutateWorkout;
    app.storage.mutateWorkout = reducer=>save.call(app.storage,(...args)=>{
        reducer(...args);
        throw Error('Interrupted import');
    });
    await sync(app,recording);
    const untouched=await engine();
    assert.equal(untouched.logs.length+untouched.summaries.length,0);
    app.storage.mutateWorkout=save;
    await sync(app,recording);
    assert.equal((await app.exportHistory()).logs.length,1);
    assert.ok(await app.restartCycle());
    const ask=app.progression(press);
    assert.equal(ask.kind,'confirm');
    assert.equal(fitPlan(app).lifts[0].confirm,ask.confirm,'The watch preview must offer the same effort confirmation as logging');
    assert.equal(ask.weight,100,'Do not infer RIR on Garmin workouts');
    assert.ok(await app.setTrainingMode('clean',press,true,ask.confirm));
    assert.equal(app.progression(press).weight,105);
    assert.equal(fitPlan(app).lifts[0].confirmed,ask.confirm);
    assert.deepEqual(fitPlan(app).lifts[0].sets.slice(1).map(s=>[s.kg,s.reps]),Array(3).fill([105,6]));
    app.readiness=20;
    assert.equal(app.progression(press).weight,100);
    assert.ok(app.logs[0].sets.every(s=>s.rpe===null),'Confirmation is not a measured effort');
}

{
    const app=await fresh(), rows=load([10,10,10]);
    rows.splice(2,1); // The watch did not record the second work set.
    rows.push({step:8,reps:9,pair:[28,62]},{kg:42,reps:4});
    await sync(app,strength(day(app),rows));
    assert.equal(app.summaries[0].watchReview.length,2,'Missing load or exercise stays visible but unassigned');
    assert.equal(app.logs.length,1);
    assert.equal(phaseLabel(app.logs[0].sets,2),'Working 3');
    await app.restartCycle();
    assert.equal(app.progression(press).kind,'hold');
    assert.equal(setReference(app,press,[{set_type:'work'}],'work').match,undefined);
    assert.deepEqual(fitPlan(app).lifts[0].sets.map(s=>s.kg),[40,100,null,100]);
}
{
    const app=await fresh();
    const first=strength(day(app),load([9,8,7]),null);
    await sync(app,first);
    assert.equal(app.logs.length,0);
    assert.equal(app.summaries.length,0,'Date alone cannot identify a workout');
    const cached=await engine();
    cached.setGarminActivities([{...first,sets:undefined}]);
    await cached.linkGarminWorkout(first.id,'split:0');
    assert.equal(cached.logs.length,1,'Use retained results when linking offline');
    assert.ok(!cached.state.garminPending);
    await cached.linkGarminWorkout(first.id,null);
    await assert.rejects(cached.linkGarminWorkout(first.id,'split:1'),/already belongs/);
    assert.equal(cached.getScheduleView().averages[1].gym.count,1);
}
{
    const app=await fresh();
    const date=day(app,2);
    await app.applySchedule(app.previewSchedule({type:'recordGym',date,day:0}));
    await sync(app,strength(date,load([10,10,10])));
    assert.equal(app.summaries.length,1);
    assert.equal(app.summaries[0].exercises[0]._exerciseId,press);
    assert.equal(app.summaries[0].completedExercises,1);
    assert.equal((await app.exportHistory()).logs.length,1);
}
{
    const app=await fresh();
    const rows=[{step:0,pair:[8,23],reps:12,kg:30},{step:2,pair:[8,23],reps:8,kg:100},
        {step:8,pair:[21,24],reps:8,kg:0},{step:10,pair:[21,24],reps:7,kg:5}];
    await sync(app,strength(day(app),rows,'Pull A'));
    assert.equal(app.logs.length,1,'Smith and barbell deadlifts share an identifier');
    assert.equal(app.summaries[0].watchReview.length,2);
    assert.equal(app.logs[0].exercise_id,'NEUTRAL_PULLUP');
    assert.deepEqual(app.logs[0].sets.map(s=>[s.weight_kg,s.load_kind]),[[0,'added'],[5,'added']]);
}
{
    const app = await fresh(), header = strength(day(app),undefined);
    await sync(app,header);
    const save = app.storage.mutateWorkout;
    app.storage.mutateWorkout = reducer => {
        app.storage.mutateWorkout = save;
        return save.call(app.storage,(...args) => {
            reducer(...args);
            throw Error('Interrupted detail write');
        });
    };
    await sync(app,{...header,sets:load([9,8,7])});
    assert.ok(app.state.garminPending?.[header.id]);
    const again = await engine();
    await sync(again,header);
    assert.equal(again.logs.length,1,'A second sync can use details retained after a failed write');
    assert.equal(again.state.garminPending,undefined);
}
{
    const app = await fresh(), header = strength(day(app),undefined);
    await sync(app,header);
    await app.linkGarminWorkout(header.id,null);
    await sync(app,{...header,sets:load([9,8,7])});
    assert.equal(app.logs.length,0);
    const again = await engine();
    again.setGarminActivities([header]);
    await again.linkGarminWorkout(header.id,again.summaries[0].id);
    assert.equal(again.logs.length,1,'A link after Unlink recovers the cached recording');
    assert.equal(again.state.garminPending,undefined);
}
for (const existing of [false,true]) {
    const app = await fresh(), header = strength(day(app),undefined);
    if (existing) await sync(app,header);
    const fetchProtocol = globalThis.fetch;
    let calls=0;
    globalThis.fetch=async () => {
        calls++;
        return {ok:true,json:async()=>({details:[{id:header.id,split:'Push B',
            sets:[{kg:41,reps:9,pair:[9,0],phase:'work',position:1,total:2}]}]})};
    };
    for (let n=0;n<2;n++) {
        const listing=[{...header}];
        const result=await fetchStrengthSets(app,listing,'https://relay.example',null,new AbortController().signal);
        app.setGarminActivities(listing);
        await saveStrengthSets(app,listing,result);
        assert.equal(app.logs.length,0,'Conflicting split names must wait for an explicit link, including on retry');
    }
    assert.equal(calls,1);
    globalThis.fetch = fetchProtocol;
    const again=await engine();
    again.setGarminActivities([header]);
    await again.linkGarminWorkout(header.id,'split:0');
    assert.equal(again.logs[0].exercise_id,'CABLE_FLY');
}
{
    const app = await fresh(), recording=strength(day(app),load([9,8,7]));
    recording.sets.splice(2,1);
    await app.finishSession();
    await sync(app,recording);
    assert.equal(await app.reopenLastDay(),false,'Undo must not detach a second, confirmed Garmin completion');
    await sync(app,recording);
    assert.deepEqual(app.logs[0].sets.map(s=>s.garmin_position),[1,1,3]);
}
{
    const app = await fresh(), pending=strength(day(app),load([9,8,7]),null);
    await app.applySchedule(app.previewSchedule({type:'recordGym',date:day(app,3),day:1}));
    await sync(app,pending);
    const backup = await app.exportHistory();
    assert.ok(await app.undoSchedule());
    assert.equal(app.summaries.length,0);
    assert.deepEqual(app.state.garminPending,backup.active.garminPending,'Undo preserves unresolved recordings');
    await assert.rejects(app.restoreHistory(JSON.stringify(backup)),/Restore requires/);
    const restored = await fresh();
    const invalid = structuredClone(backup);
    invalid.active.garminPending[pending.id]={started:'bad'};
    await assert.rejects(restored.restoreHistory(JSON.stringify(invalid)),/Invalid/);
    await restored.restoreHistory(JSON.stringify(backup));
    await restored.linkGarminWorkout(pending.id,'split:0');
    assert.equal(restored.logs.length,1,'A restored pending recording is available offline');
}
{
    const app = await fresh();
    await app.swapExercise(0,1,'LEG_PRESS');
    await sync(app,strength(day(app),undefined));
    const legacy = await app.exportHistory();
    delete legacy.workouts[0].swaps;
    delete legacy.workouts[0].sessionSwaps;
    const restored = await fresh();
    await restored.restoreHistory(JSON.stringify(legacy));
    assert.equal(restored.summaries[0].exercises[1]._exerciseId,'LEG_PRESS');
    const bad=structuredClone(legacy);
    bad.workouts[0].exercises[1]._exerciseId=press;
    await assert.rejects((await fresh()).restoreHistory(JSON.stringify(bad)),/Invalid/);
}
{
    const app=await fresh(), rows=load([10,9,8]);
    rows.push({reps:6});
    await sync(app,strength(day(app),rows));
    const backup=await app.exportHistory();
    const restored=await fresh();
    for (const corrupt of [
        b=>b.workouts[0].watchReview=[{reps:0}],
        b=>b.workouts[0].watchSetCount=0,
        b=>b.logs[0].sets[1].garmin_position=0,
        b=>b.logs[0].sets[1].garmin_total=1.5,
        b=>b.logs[0].sets[1].rpe=10
    ]) {
        const invalid=structuredClone(backup);
        corrupt(invalid);
        await assert.rejects(restored.restoreHistory(JSON.stringify(invalid)),/Invalid/);
    }
    await restored.restoreHistory(JSON.stringify(backup));
    assert.deepEqual(restored.summaries[0].watchReview,[{reps:6}]);
}
{
    const app = await fresh();
    await app.reorderExercise(0,5,1);
    const reordered = fitPlan(app).lifts;
    await app.undoExerciseOrder();
    const rows = reordered.flatMap(lift=>lift.sets.map((_,n) => ({
        pair:fitExercises[lift.id],kg:n ? 80 : 15,reps:n ? 9 : 12
    }))).map((row,i)=>({...row,step:i*2}));
    await sync(app,strength(day(app),rows));
    assert.ok(app.logs.every(l=>l.sets.every(s=>s.weight_kg===(s.set_type==='warmup'?15:80))),
        'The current order must never turn a warm-up into a work set');
    assert.equal(app.logs.length,6,'A complete numbered recording can establish its own lift order');
    const uncertain=await fresh();
    await sync(uncertain,strength(day(uncertain),rows.slice(1)));
    assert.ok(uncertain.summaries[0].watchReview?.length);
    assert.ok(uncertain.logs.every(l=>l.sets.every(s=>s.weight_kg===(s.set_type==='warmup'?15:80))));
}
{
    const app = await fresh();
    await sync(app,strength(day(app),[
        {pair:[28,0],phase:'work',position:1,total:3,reps:9,kg:95},
        {pair:[28,9],phase:'work',position:2,total:3,reps:8,kg:55}
    ]));
    assert.equal(app.logs.length,0,'Two alternatives for the same slot cannot be resolved by row order');
    assert.equal(app.summaries[0].watchReview.length,2);
}
{
    const app = await fresh();
    const first=strength(day(app,4),load([10,10,10]));
    await sync(app,first);
    await app.restartCycle();
    assert.ok(await app.setTrainingMode('clean',press,true,app.progression(press).confirm));
    assert.equal(app.progression(press).weight,105);
    const recent=strength(day(app,2),[{pair:[0,9],step:2,phase:'work',reps:2}],'Push A','102');
    await sync(app,first,recent);
    await app.restartCycle();
    assert.equal(app.progression(press).kind,'hold','Unresolved newer work must block an older increase');
    assert.equal(fitPlan(app).lifts[0].sets[1].kg,100,'Keep the editable reference');
}
{
    const app = await fresh();
    await app.logSet(press,87,9);
    const older=strength(day(app,7),load([9,8,7]));
    const today=strength(day(app),load([10,9,8]),'Push A','102');
    await sync(app,older,today);
    assert.equal(app.logs.length,2,'A matching workout today must not block an earlier one on the first sync');
    assert.equal(app.state.garminPending,undefined);
    assert.equal(app.getScheduleView().averages[1].gym.count,2);
}
{
    const app = await fresh();
    await app.logSet(press,87,9);
    const rows = [...load([10,9,8]),{pair:[28,62],phase:'work',position:1,total:3,reps:9,kg:112}];
    await sync(app,strength(day(app),rows));
    const calls = [];
    globalThis.fetch=async (url,{body}) => {
        calls.push(JSON.parse(body));
        return {ok:true};
    };
    const bridge = Object.assign(Object.create(GarminSync.prototype),{storage:app.storage,baseUrl:'http://localhost:8001'});
    await bridge.syncOfflineLogs(app.logs);
    assert.equal(calls.length,1);
    assert.equal(calls[0].length,1);
    assert.deepEqual(calls[0][0].sets.map(s=>s.weight_kg),[87],'Only the phone entry can leave a mixed log');
    assert.ok((await app.exportHistory()).logs.every(l=>l.sync_status==='synced'));
    await app.restartCycle();
    const replies=[];
    const coach = Object.assign(Object.create(ChatAssistant.prototype),{
        engine:app,focusedExerciseId:press,input:{value:'Which weight next?'},sendBtn:{},history:[],
        addMsg:(from,message)=>replies.push([from,message]),
        connection:{request:async (route,{body})=>{calls.push(body);return {cue:'Example form instruction',source:'provider'};}}
    });
    await coach.send();
    assert.match(replies.at(-1)[0],/local guidance/);
    await coach.generateCoachingCue(press,'Low Incline DB Press');
    assert.equal(calls.length,1,'Watch-based guidance remains local');
    coach.input.value='Where should I put my feet?';
    await coach.send();
    assert.equal(calls.length,2);
    assert.equal(calls[1].last_session_log,'Training history kept on device.');
    assert.deepEqual(calls[1].history,[]);
}
{
    const app = await fresh();
    await app.finishSession();
    const second = strength(day(app),[{pair:[0,10],step:2,kg:45,reps:9}],'Push B');
    await sync(app,second);
    assert.ok(app.state.garminPending?.[second.id]);
    await app.linkGarminWorkout(second.id,'split:2');
    assert.equal(app.summaries.length,2,'A second confirmed split belongs in today’s history too');
    assert.equal(app.getScheduleView().averages[1].gym.count,2);
    assert.equal(app.logs[0].exercise_id,'HIGH_INC_SMITH');
    assert.equal(app.state.garminPending,undefined);
}
{
    const app = await fresh(), rows = load([10,10,10]);
    rows[2] = {reps:10,kg:100,offset:240};
    rows.push({reps:7,pair:[28,62],phase:'work',position:1,total:3});
    const recording=strength(day(app),rows);
    await sync(app,recording);
    const summary=app.summaries[0], saved=await app.exportHistory();
    const stale=await engine();
    assert.equal(summary.watchReview.length,2);
    for (const choices of [
        {0:press+':1'},                  // Already logged
        {0:press+':4'},                  // Beyond the prescription
        {1:'REVERSE_HACK_SQUAT:1'},      // No observed load
        {0:'NEUTRAL_PULLUP:1'}           // Wrong split
    ]) assert.equal(await app.matchWatchSets(summary,choices),false);
    assert.deepEqual((await app.exportHistory()).logs,saved.logs);
    assert.ok(await app.matchWatchSets(summary,{0:press+':2'}));
    assert.equal(await stale.matchWatchSets(summary,{0:press+':2'}),false,'A stale review must not duplicate a set');
    await sync(app,recording);
    assert.equal(app.summaries[0].watchSetCount,5);
    assert.equal(app.summaries[0].watchReview.length,1);
    assert.deepEqual(app.logs[0].sets.map(s=>s.garmin_position),[1,1,2,3]);
    assert.equal(new Date(app.logs[0].sets[2].timestamp).getMinutes(),9);
    assert.equal(app.summaries[0].completedExercises,1);
    await app.restartCycle();
    assert.equal(app.progression(press).kind,'confirm');
}
{
    const app = await fresh(), rows=[{pair:[8,23],reps:12,kg:20},{pair:[8,23],reps:9,kg:70}];
    await sync(app,strength(day(app),rows,'Pull A'));
    const summary=app.summaries[0];
    assert.equal(await app.matchWatchSets(summary,{0:'SMITH_RDL:1',1:'SMITH_RDL:1'}),false);
    assert.equal(await app.matchWatchSets(summary,{0:'SMITH_RDL:0',1:'RDL_BARBELL:1'}),false);
    assert.ok(await app.matchWatchSets(summary,{0:'SMITH_RDL:0',1:'SMITH_RDL:1'}));
    const backup=await app.exportHistory();
    assert.equal(backup.workouts[0].watchReview,undefined);
    assert.equal(backup.workouts[0].exercises[0]._exerciseId,'SMITH_RDL');
    assert.deepEqual(backup.logs[0].sets.map(s=>s.set_type),['warmup','work']);
    const restored=await fresh();
    await restored.restoreHistory(JSON.stringify(backup));
    assert.deepEqual(restored.logs,backup.logs);
}
{
    const app = await fresh(), rows=load([10,10,10]);
    for (let n=0;n<3;n++) await app.logSet(press,100,10,8);
    delete rows[1].kg;
    await sync(app,strength(day(app),rows));
    assert.equal(app.summaries[0].watchReview,undefined,'An exact manual set already supplies the missing load');
    await app.restartCycle();
    assert.equal(app.progression(press).weight,105);
}
{
    const app = await fresh();
    await sync(app,strength(day(app),[
        {pair:[9,0],step:24,kg:40,reps:15},
        {pair:[9,0],step:26,kg:80,reps:14}
    ],'Push B'));
    assert.equal(app.logs.length,0,'A later partial group without an anchor may start with a warm-up from a different order');
    assert.equal(app.summaries[0].watchReview.length,2);
}
{
    // Thirty recent watch workouts are enough to push a backup past the
    // restore limit when Calendar Undo repeats all the logs on every edit.
    const app = await fresh();
    const plans = [];
    for (let d=0;d<4;d++) {
        await app.setDay(d);
        const {title,lifts}=fitPlan(app);
        const sets=lifts.flatMap(lift=>lift.sets.map((_,n)=>({
            kg:n?100:20,reps:n?10:12,pair:fitExercises[lift.id],
            ...(lift.id==='RDL_BARBELL' && {smith:false})
        }))).map((row,i)=>({...row,step:i*2,offset:i*130}));
        plans.push({title,sets});
    }
    const listings=Array.from({length:30},(_,i)=>{
        const {title,sets}=plans[i%4];
        return strength(day(app,59-i*2),sets,title,String(9000+i));
    });
    await sync(app,...listings.reverse());
    assert.equal(app.summaries.length,30);
    assert.equal(app.logs.flatMap(l=>l.sets).length,637);
    const activeId=app.protocolData[app.state.day].exercises[0]._exerciseId;
    assert.ok(await app.logSet(activeId,52.5,9));
    for (let i=0;i<24;i++) {
        const preferences={runTargetDays:7,runLatestDays:10,gymTargetPerWeek:3+i%2};
        assert.ok(await app.applySchedule(app.previewSchedule({type:'preferences',preferences})));
        if (i===0) {
            const normal=await app.historyFile();
            assert.equal(normal.omittedUndo,false);
            assert.ok(JSON.parse(await normal.file.text()).active.scheduleUndo);
        }
    }
    const expected=await app.exportHistory();
    assert.ok(new Blob([JSON.stringify(expected,null,2)]).size>10_000_000);
    const {file,omittedUndo}=await app.historyFile();
    assert.ok(omittedUndo && file.size<=10_000_000);
    assert.equal((await app.exportHistory()).active.schedule.editHistory.length,24);
    const restored=await fresh();
    await restored.restoreHistory(await file.text());
    const actual=await restored.exportHistory();
    assert.deepEqual(actual.logs,expected.logs);
    assert.deepEqual(actual.workouts,expected.workouts);
    assert.deepEqual(actual.active.schedule.entries,expected.active.schedule.entries);
    assert.deepEqual(actual.active.schedule.preferences,expected.active.schedule.preferences);
    assert.deepEqual(restored.getExerciseLogs(activeId),app.getExerciseLogs(activeId));
    assert.equal(restored.getExerciseLogs(activeId)[0].weight_kg,52.5);
    assert.deepEqual(fitPlan(restored),fitPlan(app));
}
{
    // Measure UTF-8 bytes like the file picker. An oversized history without
    // any disposable undo metadata must never be silently truncated.
    const app=await fresh(), oversized='×'.repeat(5_000_001);
    app.exportHistory=async()=>({active:{schedule:{editHistory:[oversized]}},logs:[{reps:9}]});
    const {file,omittedUndo}=await app.historyFile();
    assert.ok(omittedUndo);
    assert.deepEqual(JSON.parse(await file.text()).logs,[{reps:9}]);
    app.exportHistory=async()=>({active:{schedule:{}},logs:[oversized]});
    await assert.rejects(app.historyFile(),/10 MB restore limit/);
}
console.log('Watch sets, delayed details, manual overlap, progression, retries and recovery passed');
