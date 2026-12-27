import assert from 'node:assert/strict';
import { engine, environment } from './test_helpers.mjs';
import { setReference } from './src/core/SetRecord.js';
import { addDays } from './src/core/TrainingSchedule.js';
import { ExerciseCards } from './src/ui/ExerciseCards.js';

environment();
const app = await engine();
const id = 'CS_ROW', day = 1;
await app.setDay(day);
const date = app.storage.getDateKey();
const set = (weight_kg, reps, rir=2, ago=0) => ({
    weight_kg, reps, set_type:'work', timestamp:new Date(addDays(date,-ago)+'T12:00:00').toISOString(),
    rpe:rir===null ? null : 10-rir, rpe_source:rir===null?'unreported':'reported'
});
const row = (kg, reps=[12,12,12], rir=2) => reps.map((r,i)=>set(Array.isArray(kg)?kg[i]:kg,r,rir));
function history(rows, exercise=id, index=day) {
    app.logs=[]; app.summaries=[]; app.state.training={};
    const split=app.protocolData[index];
    rows.forEach((sets,i)=>{
        const session_id='session'+i+':'+index;
        const when=addDays(date,-(rows.length-i)*7);
        const timestamp=new Date(when+'T12:00:00').toISOString();
        app.logs.push({session_id,workout_id:session_id,day_id:split.id,exercise_id:exercise,
            sets:sets.map((s,i)=>({...s,timestamp,set_number:i+1}))});
        app.summaries.push({id:session_id,day:index,sessionId:when,completedAt:timestamp,
            exercises:structuredClone(split.exercises),completionType:'finished'});
    });
}
const ref = (sets=[],exercise=id,index=day)=>setReference(app,exercise,sets,'work',index);
const plan = (...args)=>ref(...args).decision;
history([row(60),row(60)]);
assert.equal(ref([set(65,7,0)]).draft.weight_kg,60,'A failed first set cannot prefill the failed jump again');
assert.notEqual(ref([set(65,7,0)]).draft.reps,12,'Do not carry the old ceiling onto a failed trial');
assert.equal(ref().draft.weight_kg,65);
assert.equal(ref([set(65,10)]).draft.weight_kg,60,'Trial affects one set');
history([row(60)]);
assert.equal(ref().draft.weight_kg,60);
history([row(100)]);
assert.equal(ref().draft.weight_kg,105);
assert.equal(ref([set(105,10)]).draft.weight_kg,105);
assert.equal(ref([set(105,8,1)]).draft.weight_kg,100);
assert.equal(ref([set(95,10)]).draft.weight_kg,95,'Today’s manual change wins');
history([row(60),row(60,[11,10,9]),row(60)]);
assert.equal(plan().kind,'trial');
history([row(60),row(60),row(60,[12,12,11])]);
assert.equal(plan().kind,'reps');
assert.equal(ref().draft.weight_kg,60);
history([row(60),row(60),row([65,60,60],[10,10,9])]);
assert.equal(ref([set(65,10)]).draft.weight_kg,65);
assert.equal(ref([set(65,10),set(65,9)]).draft.weight_kg,60);
history([row(60),row(60),row([65,65,60],[10,9,9])]);
assert.equal(ref([set(65,10),set(65,9)]).draft.weight_kg,65);
history([row(60),row(60),row([65,60,60],[7,10,9],0)]);
assert.equal(ref().draft.weight_kg,60,'After a failed trial reset votes');
history([row(100),row([105,100,100],[7,10,10],0),row(100)]);
assert.equal(ref().draft.weight_kg,100,'Do not immediately retry a failed small increase');
history([row(100),row([105,100,100],[7,10,10],0),row(100),row(100)]);
assert.equal(ref().draft.weight_kg,105);
history([row(100),row(100,[12,12,12],0)]);
assert.equal(plan().kind,'hold');
history([row(100,[12,12,12],null)]);
assert.equal(plan().kind,'confirm');
assert.equal(ref().draft.weight_kg,100);
history([row(60,[7,7,6],0)]);
assert.equal(ref().draft.weight_kg,60);
history([row(60,[7,7,6],0),row(60,[7,7,6],0)]);
assert.equal(ref().draft.weight_kg,55);
assert.equal(ref([set(55,10)]).draft.weight_kg,55);
history([row(60,[10,9,7]),row(60,[10,9,7])]);
assert.equal(ref().draft.weight_kg,60);
assert.equal(ref([set(60,10),set(60,9)]).draft.weight_kg,55);
history([row(30),row(30)]);
assert.equal(ref().draft.weight_kg,30,'Large jump needs opt-in');
history([row([80,100,100])]);
assert.equal(ref().draft.weight_kg,80);
assert.equal(ref([set(80,12)]).draft.weight_kg,105);
history([row(100)]);
app.summaries=[];
assert.equal(ref().draft.weight_kg,100,'Missing prescription is reference only');
console.log('Adaptive targets, staged increases, missed trials, effort, local reductions and reference checks passed.');

// Recovery from a failed second position must not strand a mixed pattern.
const stageOne = row([65,60,60],[10,10,9]);
const failedSecond = row([65,65,60],[10,7,9],1);
history([row(60),stageOne,failedSecond,stageOne,stageOne]);
assert.equal(ref([set(65,10)]).draft.weight_kg,65);
history([row(60),stageOne,failedSecond,stageOne]);
assert.equal(ref([set(65,10)]).draft.weight_kg,60);
history([row(60,[11,9,7]),row(60,[10,9,7]),row([60,60,55],[11,10,9]),row([60,60,55],[11,10,10])]);
assert.equal(ref([set(60,11),set(60,10)]).draft.weight_kg,60,'Let a successful local back-off recover');
history([row([50,60,60]),row([50,60,60]),row([50,65,60],[12,10,10])]);
assert.equal(ref([set(50,12),set(65,10)]).draft.weight_kg,65,'Preserve the lighter working set');
history([row(100),row([105,100,100],[7,10,10],0),row(100),row(100),row([105,100,100],[7,10,10],0),row(100),row(100)]);
assert.equal(plan().kind,'hold','Second failed jump is locked');
history([row(100,[6,6,6],4),row(100,[6,6,6],4)]);
assert.equal(ref().draft.weight_kg,100,'Finishing deliberately early is not a failure');
history([row(100),row(100,[6,6,6],1),row(100,[6,6,6],1)]);
app.state.training[app.summaries[1].id]={practice:[id]};
assert.equal(ref().draft.weight_kg,100,'Technique cannot be a second miss');
app.state.training[app.summaries[2].id]={practice:[id]};
assert.equal(plan().kind,'hold');
history([row(100),row(90,[8,8],4)]);
app.state.training[app.summaries.at(-1).id]={easy:true};
assert.equal(ref().draft.weight_kg,100,'Use prior normal baseline after a lighter day');
assert.equal(plan().kind,'hold');
history([row(100)]);
app.summaries.push({...app.summaries[0],id:'skipped:1',sessionId:addDays(date,-1),skippedSlots:[3]});
assert.equal(ref().draft.weight_kg,100,'A skipped row must not prompt a heavier return');
app.summaries.at(-1).skippedSlots=[2];
assert.equal(ref().draft.weight_kg,105,'An unrelated skip must not block the row');
history([row(100)]);
app.summaries.push({...app.summaries[0],id:'checkOnly:1',sessionId:addDays(date,-2)});
app.state.training['checkOnly:1']={easy:true};
assert.equal(ref().draft.weight_kg,100,'A check-only lighter workout requires a fresh normal visit too');
app.state.training['checkOnly:1']={practice:[id]};
assert.equal(ref().draft.weight_kg,100,'A check-only technique session must not repeat a pending overload');
history([row(100)]);
app.logs[0].sets[0].timestamp=new Date(addDays(date,-9)+'T12:00:00').toISOString();
assert.equal(plan().kind,'hold','Do not join a lift across a break');
history([row(100)]);
app.logs[0].sets.forEach(s=>s.timestamp=new Date(addDays(date,-22)+'T12:00:00').toISOString());
assert.equal(plan().kind,'hold','Do not increase after a gap');
history([row(100)]);
delete app.logs[0].sets[0].set_type;
assert.equal(plan().kind,'hold','Legacy phase is unknown');
history([row(100,[12,12,11,12])]);
assert.equal(plan().kind,'reps','Extra work cannot rescue a miss');
history([row(100)]);
app.readiness=30;
assert.equal(ref().draft.weight_kg,100);
app.readiness=null;
console.log('Mixed retries, recovery, technique, skips, long gaps, legacy and readiness checks passed.');

history([row(100),row(105,[7],0)]);
assert.equal(ref().draft.weight_kg,100,'An abandoned one-set trial must not prefill the failed jump');
history([row(50),row([100,50,50],[8,8,8])]);
assert.equal(ref([set(100,9)]).draft.weight_kg,50,'Manual jumps are never silently extended');
history([row(30),row([35,30,30],[10,10,9])]);
assert.equal(ref([set(35,10)]).draft.weight_kg,30);
assert.equal(plan([set(35,10)]).option,35);
history([row(60),stageOne]);
assert.equal(ref([set(65,7,0)]).draft.weight_kg,60,'Do not extend a failed stage');
history([row(60),row(60)]);
app.readiness=30;
assert.equal(ref([set(65,10)]).draft.weight_kg,60);
app.readiness=null;
history([row(105,[7,7,7]),row(105,[7,7,7]),row(100)]);
assert.equal(ref().draft.weight_kg,100,'One good day after a reduction cannot reverse it');
history([row(105,[7,7,7]),row(105,[7,7,7]),row(100),row(100)]);
assert.equal(ref().draft.weight_kg,105);

for(const bad of ['practice','failed','skipped']) {
    history([row(100),row(105,bad==='failed'?[7,7,7]:[10,10,9]),row(90,[8,8],4)]);
    app.state.training[app.summaries.at(-1).id]={easy:true};
    if(bad==='practice') app.state.training[app.summaries[1].id]={practice:[id]};
    if(bad==='skipped') app.summaries.push({...app.summaries[0],id:'skip:1',sessionId:addDays(date,-1),skippedSlots:[3]});
    assert.equal(ref().draft.weight_kg,90,'No rebound after '+bad);
}

function fatigueFixture(spacing=4) {
    app.logs=[];app.summaries=[];app.state.training={};
    for(const d of [0,1]) for(const ago of [1+d,1+d+spacing]) {
        const session_id='gym'+ago+':'+d;
        const sessionId=addDays(date,-ago);
        const timestamp=new Date(sessionId+'T12:00:00').toISOString();
        const split=app.protocolData[d];
        app.summaries.push({day:d,id:session_id,exercises:split.exercises,sessionId,completedAt:timestamp});
        for(const ex of split.exercises.slice(0,d===0?2:1)){
            app.logs.push({exercise_id:ex._exerciseId,day_id:split.id,session_id,
                sets:row(100,[5,5,5],1).map(s=>({...s,timestamp}))});
        }
    }
}
fatigueFixture();
assert.equal(app.recoveryCheck().count,3);
app.state.training['gym1:0']={practice:['LOW_INC_DB_PRESS']};
assert.equal(app.recoveryCheck(),undefined);
app.state.training['gym1:0']={easy:true};
assert.equal(app.recoveryCheck(),undefined);
fatigueFixture(14);
assert.equal(app.recoveryCheck(),undefined,'A holiday already provided a break');
fatigueFixture(4);
app.summaries[0].skippedSlots=[0];
assert.equal(app.recoveryCheck(),undefined,'Injury skips do not count as declines');

import { loadStep } from './src/core/Progression.js';
import { muscleSummary } from './src/core/TrainingStats.js';
import { ChatAssistant } from './src/core/ChatAssistant.js';

for(const [paired,unit,step] of [[false,null,5],[true,null,5],[false,2.5,5],[true,1,6],[true,2.5,5],[false,4,8],[true,4,8]]) {
    assert.equal(loadStep(paired,unit),step);
}
history([row(0,[10,10,10]).map(s=>({...s,load_kind:'added'})),row(0,[10,10,10]).map(s=>({...s,load_kind:'added'}))],'NEUTRAL_PULLUP');
assert.equal(plan([],'NEUTRAL_PULLUP').option,5);
assert.equal(ref([],'NEUTRAL_PULLUP').draft.weight_kg,0);
delete app.logs[1].sets[0].load_kind;
assert.equal(plan([],'NEUTRAL_PULLUP').option,undefined);
history([row(60),row(60)]);
app.storage.setLightState('hv3_step_'+id,3);
assert.equal(ref().draft.weight_kg,66,'3 kg stack requires two plates');
assert.equal(ref([],'CS_ROW',3).decision,undefined);
assert.equal(setReference(app,id,[],'warmup').decision,undefined);
const html=new ExerciseCards(null,app).renderLogForm(app.protocolData[1].exercises[3],false);
assert.match(html,/data-load="6"/);
assert.match(html,/lift-plan.*Try the increase/);
assert.match(html,/name="weight"[^>]+value="66"/);
assert.match(html,/name="reps"[^>]+value=""/);
app.storage.setLightState('hv3_step_'+id,null);

const iso='CABLE_LATERAL';
history([row(50,[15,15,15],null)],iso,0);
assert.match(plan([],iso,0).text,/last set/);
history([row(50,[15,15,15],1),row(50,[15,15,15],1)],iso,0);
app.logs.at(-1).sets[2].rpe=10;
assert.equal(plan([],iso,0).kind,'trial','0 RIR can qualify only on the last isolation set');
app.logs.at(-1).sets[0].rpe=10;
assert.equal(plan([],iso,0).kind,'hold');
const nearTop = (rir=2)=>row(100,[12,12,11],rir);
history([nearTop(),nearTop(),nearTop()]);
assert.equal(plan().weight,100,'Near misses never qualify automatically');
assert.equal(plan().option,105,'Three near misses with reserve allow a manual trial only');
assert.equal(ref([set(105,10)]).draft.weight_kg,100);
history([nearTop(),nearTop(1),nearTop()]);
assert.equal(plan().option,undefined,'Do not offer a heavier test without reserve on all three visits');
history([row(60),row(60),row([65,60,60],[10,10,9],null)]);
assert.equal(plan().kind,'confirm');
assert.equal(ref().draft.weight_kg,60,'An unverified trial cannot shift the confirmed baseline');
app.state.training[app.summaries.at(-1).id]={clean:[id]};
assert.equal(ref().draft.weight_kg,65);
assert.equal(ref([set(65,10)]).draft.weight_kg,65);
history([row(100),row([105,100,100],[7,10,10],0),nearTop(),nearTop(),nearTop()]);
assert.equal(plan().option,undefined,'Near misses cannot bypass failed-trial safeguards');

// Apply the same equipment and safety rules to upward and downward drafts.
// Boundary cases include an exact 5%, an exact 10%, and fractional stacks.
for(const unit of [0.25,1,1.5,2.5,3,4,5,7.5,10]) {
    app.storage.setLightState('hv3_step_'+id,unit);
    const step=loadStep(false,unit);
    assert(step>=5 && Number.isInteger(step/unit) && step-unit<5);
    for(const kg of [15,30,49.75,50,60,99.75,100,125,200]) {
        history([row(kg)]);
        assert.equal(plan().weight,step<=kg*.05 ? kg+step : kg);
        history([row(kg),row(kg)]);
        assert.equal(plan().weight,step<=kg*.1 ? kg+step : kg);
        assert.equal(plan().option,step>kg*.1 ? kg+step : undefined);
        history([row(kg,[6,6,6]),row(kg,[6,6,6])]);
        assert.equal(plan().weight,step<=kg*.1 ? kg-step : kg);
        assert.equal(plan().option,step>kg*.1 ? kg-step : undefined);
    }
}
app.storage.setLightState('hv3_step_'+id,null);
history([row(100,[13,12,11])]);
assert.equal(plan().kind,'reps','A 12-rep average can conceal a short set');
history([row(100),row(100)]);
app.logs.forEach(l=>{l.day_id='OTHER_SPLIT';});
const otherSplit = new ExerciseCards(null,app).renderLogForm(app.protocolData[1].exercises[3],false);
assert.match(otherSplit,/Different split/,'A different split is reference-only with a real engine');
history([row(100)]);
app.summaries[0].exercises[3].reps='10-15';
assert.match(new ExerciseCards(null,app).renderLogForm(app.protocolData[1].exercises[3],false),/prescription changed/);
history([row(5),row([10,5,5],[6,6,6]),row([10,5,5],[6,6,6])]);
assert.equal(plan().option,undefined,'Do not offer a 0 kg back-off on external loads');
console.log('Equipment step boundaries, split and prescription references passed.');

environment();
let db=await engine();
const first=db.protocolData[0].exercises[0];
const lift=first._exerciseId;
const session=db.currentSession.session_id;
const raw=await db.exportHistory();
const setMode=(key,on)=>db.setTrainingMode(key,lift,on);
assert.equal(await db.setTrainingMode('practice','NO_SUCH_ID',true),false);
assert.equal(db.state.training,undefined);
for(const field of ['practice','easy']) {
    assert(await setMode(field,true));
    db=await engine();
    assert(db.state.training[session]);
    assert(await setMode(field,false));
    assert.equal(db.state.training,undefined);
}
await db.restoreHistory(JSON.stringify(raw));
const mutate=db.storage.mutateWorkout;
db.storage.mutateWorkout=()=>Promise.reject(new Error('interrupted'));
assert.equal(await setMode('practice',true),false);
db.storage.mutateWorkout=mutate;
assert.equal(db.state.training,undefined);
assert(await setMode('practice',true));
assert.equal(db.progression(lift).kind,'practice');
assert(await setMode('practice',false));
for(let i=0;i<3;i++) assert(await db.logSet(lift,60,10));
assert.equal(db.progression(lift).kind,'confirm');
assert.equal(await setMode('easy',true),false,'Do not silently re-plan an active workout');
assert(await setMode('clean',true));
db=await engine();
assert.equal(db.progression(lift).kind,'confirmed');
assert(db.getExerciseLogs(lift).every(s=>s.rpe===null && s.rpe_source==='unreported'));
assert(!Object.hasOwn(db.logs[0],'training'));
const other=await engine();
assert(await other.editSet(lift,1,60,9,other.getExerciseLogs(lift)[0],session));
assert.equal(await setMode('clean',false),false,'A stale confirmation edit must fail');
assert.equal(db.state.training,undefined);
assert(await db.editSet(lift,1,60,10,db.getExerciseLogs(lift)[0],session));
assert(await setMode('clean',true));
assert(await setMode('practice',true));
assert.equal(db.state.training[session].clean,undefined);
assert(await db.finishSession());
const backup=await db.exportHistory();
environment();
db=await engine();
await db.restoreHistory(JSON.stringify(backup));
assert.deepEqual(db.state.training[session].practice,[lift]);
assert(await db.reopenLastDay());
assert.equal(db.progression(lift).kind,'practice');
assert(await setMode('practice',false));
assert(await db.deleteSet(lift,db.getExerciseLogs(lift)[2],session));
assert.equal(db.getExerciseLogs(lift).length,2);

environment();
db=await engine();
const easyId=db.currentSession.session_id;
assert(await setMode('easy',true));
assert.equal(db.exerciseTarget(first).sets,2);
assert.equal(db.exerciseTarget(first).rir,'3-4');
assert.equal(first.sets,3);
assert(await db.logSet(lift,55,7));
assert(!db.state.done[0]?.['ex-0-0']);
assert(await db.logSet(lift,55,7));
assert.equal(db.state.done[0]['ex-0-0'],true);
assert.equal(db.resumeSlot(),1);
assert(await db.finishSession());
const easyBackup=await db.exportHistory();
assert.equal(easyBackup.workouts[0].exercises[0].sets,3);
const stats=muscleSummary(db.trainingStatsSnapshot(easyBackup),db.exerciseLibrary,date,28);
assert.equal(stats.reduce((n,r)=>n+r.current,0),9,'Estimate only the lighter work that was planned');
environment();
db=await engine();
await db.restoreHistory(JSON.stringify(easyBackup));
assert(db.state.training[easyId].easy);
assert.equal(db.exerciseTarget(first).sets,2);
await db.continueWorkout();
assert.equal(db.exerciseTarget(db.protocolData[1].exercises[0]).sets,3,'No automatic second easy session');
assert(await db.reopenLastDay());
assert.equal(db.exerciseTarget(first).sets,2);
assert.equal(await setMode('easy',false),false,'Undo keeps actual work and its target');
environment();
db=await engine();
for(const invalid of [{easy:'yes'},{recovery:true},{easy:true,recovery:2},{practice:['INVALID']},{clean:'all'},{easy:true,weight:100}]) {
    const bad=structuredClone(easyBackup);
    bad.active.training[easyId]=invalid;
    await assert.rejects(db.restoreHistory(JSON.stringify(bad)),/Invalid/);
    assert.equal(db.logs.length,0);
}
console.log('Load units, pull-ups, recovery signals, isolated local modes, effort provenance, interruption, correction, restore, Undo and estimates passed.');

// Recovery follows completed workouts, not the number of enabled draft flags.
// A light plan can span the last day of a cycle, Undo and the next draft.
environment();
db=await engine();
for(let i=0;i<3;i++) {
    assert(await db.finishSession());
    assert(await db.continueWorkout());
}
assert(await db.toggleSkip(3,3));
const chooseRecovery = ()=>db.setTrainingMode('recovery',undefined,true);
assert(await chooseRecovery());
const lastDay = db.currentSession.session_id;
assert(await db.logSet('LAT_PULLDOWN',60,8));
assert(await db.finishSession());
assert.equal(db.recoveryCheck().completed,1);
assert.equal(db.exerciseTarget(first).sets,3,'Every lighter workout requires a fresh choice');
assert(await chooseRecovery());
assert(await db.reopenLastDay());
assert.equal(db.recoveryCheck(),undefined,'Undo leaves zero completed light days');
assert(db.isSkipped(3,3));
assert(await db.finishSession());
assert(db.state.training[lastDay].recovery);
assert.equal(db.recoveryCheck().completed,1,'Retained draft is not yet a completion');
assert(await db.finishSession());
assert(await db.continueWorkout());
assert.equal(db.recoveryCheck().completed,2);
const afterTwo=await db.exportHistory();
assert(await db.finishSession());
assert(await db.continueWorkout());
assert.equal(db.recoveryCheck(),undefined,'Normal check-only workout ends a recovery run');
environment();
db=await engine();
await db.restoreHistory(JSON.stringify(afterTwo));
assert.equal(db.recoveryCheck().completed,2,'Restored mid-rotation');
assert(await chooseRecovery());
assert(await db.setTrainingMode('easy',undefined,false));
assert.equal(db.state.training[db.currentSession.session_id],undefined);
for(let count=3;count<=4;count++){
    assert(await chooseRecovery());
    assert(await db.finishSession());
    assert(await db.continueWorkout());
    assert.equal(db.recoveryCheck()?.completed,count===4?undefined:count);
}
environment();
db=await engine();
await db.restoreHistory(JSON.stringify(afterTwo));
db.summaries.forEach(s=>s.sessionId=addDays(date,-7));
assert.equal(db.recoveryCheck(),undefined,'Time away ends an optional lighter rotation');
console.log('Opt-in recovery, return to normal, intervening rest, four-workout limit, rollover, Undo and restore passed.');

history([row(100,[10,10,9]),row(100,[10,10,9]),row(100,[10,10,9])]);
assert.match(plan().text,/Steady/);
history([row(100,[12,12,12],0),row(100,[12,12,12],0)]);
assert.equal(plan().kind,'hold','Keep effort and trim reps before cutting weight');
history([row(100,[8,8,8],0),row(100,[8,8,8],0)]);
assert.equal(plan().kind,'reduce','Cannot maintain prescribed effort even at the floor');
history([row(60),row(60)]);
app.storage.setLightState('hv3_step_'+id,5);
const coach=Object.create(ChatAssistant.prototype);
Object.assign(coach,{engine:app,focusedExerciseId:id,history:[],sendBtn:{},input:{value:'Should I increase the weight?'},addMsg(){}});
let sent;
coach.connection={request:async (_,options)=>{sent=options.body; return {cue:'Use your working target.',source:'provider'};}};
await coach.send();
assert.match(sent.last_session_log,/Current working target.*65 kg/);
assert.match(sent.last_session_log,/60 kg × 12/);
app.currentSession.logs[id]={sets:[set(65,7,0)]};
assert.match(await coach.generateCoachingCue(id,'Chest-Supported Row',{localOnly:true}),/60 kg.*Tough increase/);
app.state.training[app.currentSession.session_id]={practice:[id]};
assert.match(await coach.generateCoachingCue(id,'Chest-Supported Row',{localOnly:true}),/Technique only/);
assert.doesNotMatch(JSON.stringify(sent),/session0|session1|training_mode/);
console.log('Plateau, effort floor, actual Coach context and local cues passed.');
