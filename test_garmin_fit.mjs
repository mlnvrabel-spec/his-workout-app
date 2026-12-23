import assert from 'node:assert/strict';
import fs from 'node:fs';
import { Decoder, Stream } from '@garmin/fitsdk';
import { fitPlan, encodeFit } from './src/core/GarminFit.js';
import { buildProtocolData, resolveExercise } from './src/core/ProtocolData.js';

const p = JSON.parse(fs.readFileSync('src/data/core_protocol.json'));
const engine = {
    protocolData: buildProtocolData(p), rawWorkouts:p.workouts, state:{day:0}, logs:[],
    getExerciseOrder: () => [0,1,2,3,4,5], isSkipped: () => false
};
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
            if (j) assert.equal(rest.durationTime,lift.rest);
            if (a[i]) assert(rest.notes.startsWith('Next '+a[i].wktStepName));
        }
    }
    assert.equal(i,a.length);
    return a;
}
for (const day of [0,1,2,3]) {
    engine.state.day=day;
    assert.equal(decode(fitPlan(engine)).length,day===3?44:42);
}
for (const id of Object.keys(p.exercise_library)) {
    const slot = p.workouts[3].exercises[0];
    engine.protocolData[3].exercises[0]=resolveExercise({...slot,id},p.exercise_library);
    decode(fitPlan(engine));
}
engine.state.day=2;
engine.getExerciseOrder=()=>[1,0,2,3,4,5];
engine.isSkipped=(_,slot)=>slot===0;
const set=(set_type,weight_kg,reps,timestamp='2026-03-01')=>({set_type,weight_kg,reps,timestamp});
engine.logs=[
    {exercise_id:'LEG_EXTENSION',sets:[set('warmup',0,14),set('ramp',4,8),set('work',13,9),set('work',14,7)]},
    {exercise_id:'LEG_EXTENSION',sets:[set('work',12.25,8,'2026-03-02')]}
];
const before=structuredClone(engine.logs);
const plan=fitPlan(engine);
assert.equal(plan.lifts.length,5);
assert.deepEqual(plan.lifts[0].sets.map(s=>[s.kg,s.reps]),[[0,14],[12.25,8],[14,7],[null,12]]);
plan.lifts[0].sets[3].kg=20;
decode(plan);
assert.deepEqual(engine.logs,before);
plan.lifts[0].sets[3].kg=700;
assert.throws(()=>encodeFit(plan),/weight/);
console.log('Garmin FIT workouts, history, phases, substitutions, order and titles OK');
