import assert from 'node:assert/strict';
import fs from 'node:fs';
import { Decoder, Stream } from '@garmin/fitsdk';
import { fitPlan, encodeFit } from './src/core/GarminFit.js';
import { resolveExercise } from './src/core/ProtocolData.js';
import { environment, engine as openEngine } from './test_helpers.mjs';
import { addDays } from './src/core/TrainingSchedule.js';

const p = JSON.parse(fs.readFileSync('src/data/core_protocol.json'));
environment();
const engine = await openEngine();
function decode(plan) {
    const d = new Decoder(Stream.fromBuffer(encodeFit(plan)));
    assert(d.checkIntegrity());
    const {messages:m,errors} = d.read();
    assert.deepEqual(errors,[]);
    const a = m.workoutStepMesgs;
    assert.equal(m.workoutMesgs[0].subSport,'strengthTraining');
    assert.equal(m.workoutMesgs[0].numValidSteps,a.length);
    assert.equal(m.exerciseTitleMesgs.length,plan.lifts.length);
    let i = 0;
    for (const lift of plan.lifts) {
        for (const [j,set] of lift.sets.entries()) {
            const s=a[i++], rest=a[i++];
            assert.equal(s.intensity,j?'active':'warmup');
            assert.equal(s.exerciseWeight,set.kg??undefined);
            assert.equal(s.durationReps,set.reps);
            assert.equal(s.weightDisplayUnit,'kilogram');
            assert(m.exerciseTitleMesgs.some(t=>t.wktStepName===lift.name && t.exerciseCategory===s.exerciseCategory && t.exerciseName===s.exerciseName));
            assert.equal(rest.intensity,'rest');
            assert.equal(rest.durationType,j?'time':'open');
            if (j) {
                assert.equal(rest.durationTime,lift.rest);
                assert(s.notes.endsWith(lift.range+' reps, '+lift.rir+' RIR'));
            }
            if (a[i]) assert(rest.notes.startsWith('Next '+a[i].wktStepName));
        }
    }
    assert.equal(i,a.length);
    return a;
}
for (const day of [0,1,2,3]) {
    await engine.setDay(day);
    assert.equal(decode(fitPlan(engine)).length,day===3?44:42);
}
for (const id of Object.keys(p.exercise_library)) {
    const slot = p.workouts[3].exercises[0];
    engine.protocolData[3].exercises[0]=resolveExercise({...slot,id},p.exercise_library);
    decode(fitPlan(engine));
}
await engine.setDay(2);
engine.getExerciseOrder=()=>[1,0,2,3,4,5];
engine.isSkipped=(_,slot)=>slot===0;
const set=(set_type,weight_kg,reps,timestamp='2026-03-01')=>({set_type,weight_kg,reps,timestamp});
engine.logs=[
    {day_id:'PUSH_B',exercise_id:'LEG_EXTENSION',sets:[set('warmup',0,14),set('ramp',4,8),set('work',13,9),set('work',14,7)]},
    {day_id:'PUSH_B',exercise_id:'LEG_EXTENSION',sets:[set('work',12.25,8,'2026-03-02')]},
    {day_id:'PUSH_A',exercise_id:'LEG_EXTENSION',sets:[set('work',99,15,'2026-03-03')]}
];
const before=structuredClone(engine.logs);
const plan=fitPlan(engine);
assert.equal(plan.lifts.length,5);
assert.deepEqual(plan.lifts[0].sets.map(s=>[s.kg,s.reps]),[[0,14],[12.25,10],[14,10],[null,12]],
    'Keep same-split reference weights by phase and position, within the current target range');
plan.lifts[0].sets[3].kg=20;
decode(plan);
assert.deepEqual(engine.logs,before);
plan.lifts[0].sets[3].kg=700;
assert.throws(()=>encodeFit(plan),/weight/);

// Real engine, disposable storage. A FIT plan is a target, never an exercise log.
environment();
const app = await openEngine();
await app.setDay(1);
const today = app.storage.getDateKey();
function visit(ago, loads, reps=[12,12,12], id='CS_ROW', day=1, rir=2) {
    const date=addDays(today,-ago), timestamp=new Date(date+'T12:00:00').toISOString();
    const split=app.protocolData[day], session_id=ago ? 'visit'+ago+':'+day : app.cycleId+':'+day;
    const sets=reps.map((r,i)=>({...set('work',Array.isArray(loads)?loads[i]:loads,r,timestamp),set_number:i+1,
        rpe:rir===null?null:10-rir, rpe_source:rir===null?'unreported':'reported'}));
    app.logs.push({session_id,workout_id:session_id,day_id:split.id,exercise_id:id,sets});
    if (ago) app.summaries.push({id:session_id,day,sessionId:date,exercises:structuredClone(split.exercises)});
    else app.startWorkout(split.id);
    return sets;
}
function preview(id='CS_ROW') {
    const before=structuredClone([app.logs,app.summaries,app.state]);
    const plan=fitPlan(app);
    decode(plan);
    assert.deepEqual([app.logs,app.summaries,app.state],before);
    return plan.lifts.find(l=>l.id===id);
}
const weights = lift=>lift.sets.slice(1).map(s=>s.kg);
visit(14,60);
visit(7,60);
assert.deepEqual(weights(preview()),[65,60,60],'Only the first set gets the earned trial');
assert.equal(preview().sets[1].reps,8,'Never copy 12 reps onto an increased weight');
assert.equal(preview().sets[1].source,'target');
assert.equal(preview().kind,'trial');
assert.match(preview().guidance,/set 1/);
app.readiness=20;
assert.deepEqual(weights(preview()),[60,60,60]);
app.readiness=null;

function reset() {
    app.logs=[]; app.summaries=[]; app.state.training={};
    app.startWorkout(app.protocolData[app.state.day].id);
}
visit(0,65,[7],'CS_ROW',1,0);
assert.deepEqual(weights(preview()),[65,60,60]);
assert.deepEqual(preview().sets.slice(1).map(s=>s.reps),[7,8,8]);
assert.equal(preview().sets[1].source,'saved');
assert.equal(preview().kind,'fallback');
reset();
visit(14,60);
visit(7,[65,60,60],[10,10,9]);
assert.deepEqual(weights(preview()),[65,65,60],'Introduce the next stage on set 2');
assert.equal(preview().sets[2].reps,8);
visit(0,65,[10]);
assert.deepEqual(weights(preview()),[65,65,60]);
reset();
visit(14,60);
visit(7,[65,60,60],[7,10,9],'CS_ROW',1,0);
assert.deepEqual(weights(preview()),[60,60,60],'Return after a previous failed jump');
reset();
visit(7,100);
assert.deepEqual(weights(preview()),[105,105,105]);
visit(0,95,[10]);
assert.deepEqual(weights(preview()),[95,95,95],'Keep the deliberate lower adjustment');
reset();
visit(7,60,[12,11,10]);
assert.deepEqual(preview().sets.slice(1).map(s=>s.reps),[12,12,10]);
reset();
visit(7,60,[14,10,7]);
assert.deepEqual(preview().sets.slice(1).map(s=>s.reps),[12,10,8]);
reset();
visit(7,100,[12,12,12],'CS_ROW',1,null);
assert.deepEqual(weights(preview()),[100,100,100],'Missing effort cannot authorize a load increase');
assert.equal(preview().kind,'confirm');
assert.equal(preview().confirm,'visit7:1');
assert.equal(preview().effortSets,'100 × 12 · 100 × 12 · 100 × 12');
for (const [kg,reps,expected] of [
    [60,[7,7,6],[55,55,55]], [60,[10,9,7],[60,60,55]],
    [30,[7,7,6],[30,30,30]], [30,[12,12,12],[30,30,30]]
]) {
    reset();
    visit(14,kg,reps); visit(7,kg,reps);
    const lift=preview();
    assert.deepEqual(weights(lift),expected);
    if (kg===60) assert.equal(lift.sets[3].reps,8);
    else assert.equal(lift.kind,'review','A large change needs consent');
}
reset();
visit(14,60); visit(7,60);
app.state.training[app.currentSession.session_id]={practice:['CS_ROW']};
assert.deepEqual(weights(preview()),[60,60,60]);
assert.equal(preview().kind,'practice');
reset();
visit(14,0,[10,10,10],'NEUTRAL_PULLUP').forEach(s=>s.load_kind='added');
visit(7,0,[10,10,10],'NEUTRAL_PULLUP').forEach(s=>s.load_kind='added');
assert.deepEqual(weights(preview('NEUTRAL_PULLUP')),[0,0,0]);
assert.equal(preview('NEUTRAL_PULLUP').kind,'review');
assert.ok(decode(fitPlan(app)).some(s=>s.notes?.includes('BW + 0 kg')));
visit(0,5,[7],'NEUTRAL_PULLUP')[0].load_kind='added';
assert.deepEqual(weights(preview('NEUTRAL_PULLUP')),[5,0,0]);
assert.ok(decode(fitPlan(app)).some(s=>s.exerciseCategory==='pullUp' && s.exerciseName===24 &&
    s.exerciseWeight===5 && s.notes.includes('BW + 5 kg x 7 | 6-10 reps, 1-2 RIR')));
reset();
visit(7,85,[10,10,10],'NEUTRAL_PULLUP');
assert.deepEqual(weights(preview('NEUTRAL_PULLUP')),[null,null,null],'Legacy pull-up weight has unknown basis');
reset();
visit(7,90,[15,15,15],'SEATED_L_CURL',3);
assert.deepEqual(weights(preview('SEATED_L_CURL')),[null,null],'Pull B leg curl cannot prefill Pull A');
reset();
assert.equal(await app.setTrainingMode('easy',null,true),true);
visit(14,60); visit(7,60);
assert.equal(preview().sets.length,3,'Warm-up plus two working sets on a lighter day');
assert.equal(preview().rir,'3-4');
assert.deepEqual(weights(preview()),[60,60]);
assert.deepEqual(preview().sets.slice(1).map(s=>s.reps),[8,8]);
assert.ok(decode(fitPlan(app)).filter(s=>s.intensity==='active').every(s=>s.notes.includes('3-4 RIR')));
await app.setDay(0);
visit(7,100,[10,10,10],'LOW_INC_DB_PRESS',0);
assert.deepEqual(weights(preview('LOW_INC_DB_PRESS')),[105,105,105]);
assert.ok(decode(fitPlan(app)).some(s=>s.exerciseCategory==='benchPress' && s.exerciseName===9 &&
    s.exerciseWeight===105 && s.notes.includes('105 kg pair x 6 | 6-10 reps, 1-2 RIR')));
visit(7,15,[13,12,11],'CABLE_LATERAL',0);
assert.deepEqual(weights(preview('CABLE_LATERAL')),[15,15,15]);
assert.ok(decode(fitPlan(app)).some(s=>s.exerciseCategory==='lateralRaise' && s.exerciseName===14 &&
    s.exerciseWeight===15 && s.notes.includes('15 kg x 14 | 10-15 reps, 0-2 RIR')));

// Use the real persisted swap, injury skip and ordering actions together.
environment();
const customized = await openEngine();
await customized.setDay(0);
await customized.swapExercise(0,1,'LEG_PRESS');
await customized.toggleSkip(0,4);
assert.ok(await customized.reorderExercise(0,2,0));
const reloaded = await openEngine();
await reloaded.setDay(0);
const customPlan = fitPlan(reloaded);
assert.deepEqual(customPlan.lifts.map(l=>l.id),
    ['CABLE_FLY','LEG_PRESS','LOW_INC_DB_PRESS','CABLE_LATERAL','CABLE_OH_EXT'],
    'Use the saved order including the leg press separating the two chest exercises');
assert.equal(decode(customPlan)[0].wktStepName, 'Cable Fly WU');

// The actual workout and completed snapshot stay unchanged even when the file is edited.
environment();
const local = await openEngine();
await local.toggleSkip(0,1);
await local.logSet('LOW_INC_DB_PRESS',20,13,null,'warmup');
await local.logSet('LOW_INC_DB_PRESS',42,9);
await local.finishSession();
const sealed = await openEngine();
const snapshot = await sealed.exportHistory();
const closed = fitPlan(sealed);
assert.equal(closed.lifts.length,5);
assert.deepEqual(closed.lifts[0].sets.slice(0,2).map(s=>[s.kg,s.reps,s.saved]),[[20,13,true],[42,9,true]]);
closed.lifts[0].sets[1].kg=50;
closed.lifts[0].sets[1].reps=7;
decode(closed);
assert.deepEqual((await sealed.exportHistory()).logs,snapshot.logs);
assert.deepEqual((await sealed.exportHistory()).workouts,snapshot.workouts);
assert.equal(fitPlan(sealed).lifts[0].sets[1].kg,42);
console.log('Garmin FIT workouts, history, phases, substitutions, order and titles OK');
