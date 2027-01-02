import { isWorking, knownLoad } from './SetRecord.js';
import { dateKey, addDays } from './TrainingSchedule.js';
import { watchCandidates } from './GarminFit.js';

// Weights in the log are totals. The saved equipment step for a pair is per hand.
export function loadStep(paired, custom) {
    const unit = Number.isInteger(custom * 4) && custom >= .25 && custom <= 100
        ? custom * (paired ? 2 : 1) : 5;
    return unit * Math.ceil(5 / unit);
}

export function targetFor(exercise, easy) {
    return easy ? { ...exercise, sets: Math.max(1,exercise.sets - 1), rir:'3-4' } : exercise;
}

const effort = set => set.rpe_source === 'reported' && Number.isFinite(set.rpe) ? 10 - set.rpe : null;
const same = (a,b) => a.length === b.length && a.every((kg,i) => kg === b[i]);
const work = sets => sets.filter(isWorking);
const sum = sets => sets.reduce((n,s) => n+s.reps,0);
const required = (plan,i) => Math.max(i < plan.sets-1 ? 1 : 0, parseInt(plan.rir,10));
const tooHard = (plan,s,i) => effort(s) !== null && effort(s) < required(plan,i);
const missed = (plan,s,i) => s.reps < parseInt(plan.reps,10) || tooHard(plan,s,i);
const cap = plan => Number(plan.reps.split('-').at(-1));
const effortQuestion = (plan,when='') => parseInt(plan.rir,10)===0 ?
    'All sets clean'+when+'? Only the last set can reach 0 RIR.' : 'All sets clean at the target effort'+when+'?';

function performance(plan, sets, confirmed) {
    const floor = parseInt(plan.reps,10);
    const complete = sets.length === plan.sets;
    const hard = sets.some((s,i)=>tooHard(plan,s,i));
    const rated = sets.every(s=>effort(s)!==null);
    const full = complete && sets.every(s=>s.reps >= cap(plan));
    const maxRir = Number(plan.rir.split('-').at(-1));
    const short = sets.filter(s=>s.reps < floor && (effort(s)===null || effort(s)<=maxRir));
    return {
        sets, misses:sets.map((s,i)=>missed(plan,s,i)), loads:sets.map(s=>s.weight_kg), complete, hard, full, rated,
        clean: complete && !hard && (rated || confirmed),
        significant: complete && (short.includes(sets[0]) || short.length>=2 ||
            short.some(s=>s.reps<=floor-2) || sets.filter((s,i)=>s.reps<=floor && tooHard(plan,s,i)).length>=2),
        late: complete && short.length===1 && short[0]===sets.at(-1),
        inRange: complete && sets.every(s=>s.reps>=floor) && !hard
    };
}

// A dated position match can still be useful for Reuse even if it is too
// ambiguous to drive a load change. Stop at a boundary instead of joining logs.
function visitsFor(engine,day,slot,plan,history,byId,returning=false) {
    const id=plan._exerciseId, entry=engine.exerciseLibrary[id];
    let newer=engine.storage.getDateKey();
    const visits=[];
    // A skip, practice or accepted easier day can be check-only. In that case
    // there is no exercise log to stop the search through older results.
    let cutoff='';
    for(const s of engine.summaries) {
        if(s.day!==day || s.exercises?.[slot]?._exerciseId!==id || !(s.sessionId>cutoff)) continue;
        const mode=engine.state.training?.[s.id];
        // A more recent incomplete recording cannot justify repeating an
        // increase earned on an older visit. Keep those values for reference.
        const unresolved = s.watchReview?.some(row => {
            if (row.phase === 'warmup') return false;
            const candidates = watchCandidates(row);
            return candidates.length ? candidates.includes(id) :
                !history.some(log => log.session_id === s.id && log.sets.some(isWorking));
        });
        if(unresolved || s.skippedSlots?.includes(slot) || mode?.practice?.includes(id) || (!returning && mode?.easy))
            cutoff=s.sessionId;
    }
    for (const log of history) {
        if(log.day_id!==engine.protocolData[day].id) continue;
        const sets=work(log.sets).slice(0,plan.sets);
        if(!sets.length) continue;
        const summary=byId.get(log.session_id);
        const previous=summary?.exercises?.[slot];
        const mode=engine.state.training?.[log.session_id];
        if(!previous || summary.day!==day || summary.skippedSlots?.includes(slot) ||
            !['_exerciseId','reps','sets','rir'].every(k=>previous[k]===plan[k]) ||
            mode?.easy || mode?.practice?.includes(id) ||
            sets.some((s,i)=>s.set_type!=='work' || !knownLoad(s,entry) || !Number.isFinite(Date.parse(s.timestamp)) ||
                s.garmin_position && s.garmin_position!==i+1 || s.garmin_total && s.garmin_total!==plan.sets)) break;
        const date=dateKey(new Date(sets[0].timestamp));
        if(date<=cutoff || date>newer || date<addDays(newer,-21) || sets.some(s=>dateKey(new Date(s.timestamp))!==date)) break;
        if(visits.length && newer===date) break;
        visits.push({ ...performance(plan,sets,mode?.clean?.includes(id)), date, session:log.session_id });
        // A partial visit cannot earn a vote. Keep one older pattern only
        // to recognize an abandoned heavier attempt and restore its load.
        if(visits.length===12 || !visits[0].complete && visits.length===2 ||
            !visits.at(-1).complete && visits.length>1) break;
        newer=date;
    }
    return visits;
}

function failedAt(attempt,base) {
    if(!base?.inRange) return -1;
    return attempt.sets.findIndex((s,i)=>s.weight_kg >= base.loads[i]+5 && attempt.misses[i]);
}

function nextPattern(plan,visits,step,added) {
    const [last,prior]=visits;
    const base=last.loads;
    const hold=text=>({kind:'hold',text,loads:base});
    const confirm={kind:'confirm',text:effortQuestion(plan,' last time'),confirm:last.session,loads:base};
    const failures=visits.map((v,i)=>failedAt(v,visits[i+1]));
    if(failures[0]>=0) {
        return {kind:'fallback',loads:prior.loads,text:'Last increase was too hard. Return to the previous working load.'};
    }
    if(!last.complete) return hold(last.sets.some(s=>s.reps<parseInt(plan.reps,10)) ?
        'Below range last time. Consider a lighter load.' : 'Incomplete visit. Check your working weight today.');
    const repeated=prior?.complete && same(base,prior.loads);
    const firstHeavy=base[0]<base[1] ? 1 : 0;
    const load=base[firstHeavy];
    const steady=base.slice(firstHeavy).every(kg=>kg===load);
    // Identify a staged increase by matching its unchanged back-off positions.
    const transition=visits.find(v=>v.complete && !same(v.loads,base));
    const stage=base.findIndex((kg,i)=>i>firstHeavy && kg<load);
    const origin=stage>firstHeavy && visits.find(v=>v.complete && v.loads[stage]===base[stage] &&
        v.loads.some((kg,i)=>kg<base[i]) && v.loads.every((kg,i)=>kg<=base[i]));
    const recovering=stage===base.length-1 && transition?.late && transition.loads[stage]===load;
    const staged=stage>firstHeavy && base.slice(firstHeavy,stage).every(kg=>kg===load) &&
        base.slice(stage).every(kg=>kg===base[stage]) && load-base[stage]>=5 && (origin || recovering);
    if(!steady && !staged) return hold('Mixed loads. Repeat by set and check your technique.');
    if(repeated && ((last.significant && prior.significant) || (last.late && prior.late))) {
        if(transition?.loads.some((kg,i)=>kg>base[i])) return hold('Still struggling after a change. Review technique and recovery.');
        const late=last.late && prior.late;
        const down=late ? base.length-1 : firstHeavy;
        if(base.slice(down).some(kg=>kg-step<(added?0:0.25)))
            return hold('Repeated misses. Review the load or assistance.');
        const loads=base.map((kg,i)=>i<down?kg:kg-step);
        const text=late?'Last set short twice. Ease that set.':'Two difficult visits. Ease this lift.';
        if(added || base.slice(down).some(kg=>step>kg*.10))
            return {kind:'review',text:text+' Check the large step first.',loads:base,option:loads};
        return {kind:'reduce',text,loads};
    }
    if(!last.inRange) return hold(last.hard?'Keep the intended reserve, even with fewer reps.':'Check rest and form before changing weight.');
    // Until effort is confirmed, a successful-looking test set must not
    // replace the last verified pattern in the next visit's draft.
    if(!last.clean && prior?.clean && prior.inRange && base.some((kg,i)=>kg>=prior.loads[i]+5) &&
        base.every((kg,i)=>kg>=prior.loads[i])) return {...confirm,loads:prior.loads};
    if(staged) {
        if(!last.clean) return confirm;
        const retries=failures.filter((i,j)=>i===stage && same(visits[j+1].loads,base)).length;
        if(retries>=2) return hold('This step missed twice. Check the load and technique.');
        if((recovering || retries) && !(repeated && prior.clean && prior.inRange))
            return hold('Repeat this pattern cleanly before restoring the heavier set.');
        const loads=base.slice();
        loads[stage]=load;
        if(load-base[stage]!==step) return hold('Mixed loads. Check your equipment step before changing sets.');
        if(added || step>base[stage]*.10)
            return {kind:'review',loads:base,option:loads,text:'Large step. Review set '+(stage+1)+' before going heavier.'};
        return {kind:'stage',text:'New weight held. Try it through set '+(stage+1)+'.',loads};
    }
    if(!last.full) {
        const flat=visits.length>=3 && visits.slice(0,3).every(v=>v.inRange && same(base,v.loads) &&
            v.sets.every((s,i)=>s.reps===last.sets[i].reps));
        const pos=last.sets.findIndex(s=>s.reps<cap(plan));
        const reps=last.sets[pos].reps+1;
        const near=visits.length>=3 && visits.slice(0,3).every(v=>same(base,v.loads) && v.inRange &&
            v.sets.reduce((n,s)=>n+Math.max(0,cap(plan)-s.reps),0)===1);
        const reserve=Number(plan.rir.split('-').at(-1));
        if(near && !added && step<=load*.05 && load+step<=2000 && failures.every(i=>i<0) &&
            visits.slice(0,3).every(v=>v.rated && v.sets.every(s=>effort(s)>=reserve))) {
            const option=base.slice();
            option[firstHeavy]+=step;
            return {kind:'review',loads:base,option,text:'One rep short with reserve three times. Check tempo or test one set.'};
        }
        return {kind:'reps',loads:base,pos,reps,text:near?'One rep short again. Check rest and tempo. No need to force it.':
            flat?'Steady for three visits. Keep the tempo consistent. Add a rep when ready.':
            'Set '+(pos+1)+' · aim for '+reps+' reps if you can keep '+plan.rir+' RIR.'};
    }
    if(!last.clean) return confirm;
    if(load+step>2000 || (!added && load<=0)) return hold('Check the working load before increasing.');
    const retry=failures.filter((i,j)=>i>=0 && same(visits[j+1].loads,base) && visits[j].loads[i]===base[i]+step).length;
    if(retry>=2) return hold('This jump missed twice. Review equipment, technique and range.');
    const votes=[];
    for(const v of visits.slice(0,3)) {
        if(!same(base,v.loads)) break;
        if(v.full && v.clean) votes.push(v);
    }
    const reversing=transition?.loads[firstHeavy]===load+step && (transition.significant || transition.late);
    const trial=added || step>load*.05 || retry>0 || reversing;
    if(trial && votes.length<2) return hold('Top of range once. Repeat cleanly before the next jump.');
    const loads=base.map((kg,i)=>i===firstHeavy || (!trial && i>firstHeavy) ? kg+step : kg);
    if(added || step>load*.10) return {kind:'review',loads:base,option:loads,
        text:added?'Check bodyweight and the added load first.':'Large jump. Stay here or try one heavier set.'};
    return {kind:trial?'trial':'increase',loads,text:trial?
        'Top of range twice. Try the increase on set '+(firstHeavy+1)+' only.':'All sets at the top. Try one weight step.'};
}

// Decide from saved evidence only. A recommendation is an editable draft,
// never an observed set or a reason to synthesize RPE.
export function progression(engine,id,today,day,history) {
    const split=engine.protocolData[day];
    const slot=split.exercises.findIndex(e=>e._exerciseId===id);
    if(slot<0 || engine.isSkipped(day,slot) || engine.isDaySealed(day)) return;
    const plan=split.exercises[slot], entry=engine.exerciseLibrary[id];
    const session=engine.cycleId+':'+day;
    const mode=engine.state.training?.[session];
    const current=work(today), pos=current.length;
    const hold=text=>({kind:'hold',text});
    if(mode?.easy) return {...hold('Lighter workout · leave 3–4 reps in reserve.'),clearReps:true};
    if(mode?.practice?.includes(id)) return {kind:'practice',text:'Technique only · excluded from progression and fatigue checks.'};
    if(current.some(s=>!knownLoad(s,entry) || s.set_type!=='work' || !Number.isFinite(Date.parse(s.timestamp)) ||
        dateKey(new Date(s.timestamp))!==engine.storage.getDateKey())) return hold('Check your working load for today.');
    const byId=new Map(engine.summaries.map(s=>[s.id,s]));
    const visits=visitsFor(engine,day,slot,plan,history,byId);
    const last=visits[0];
    if(pos>=plan.sets) {
        const result=performance(plan,current.slice(0,plan.sets),mode?.clean?.includes(id));
        if(!result.clean && result.inRange && (result.full || last?.loads.some((kg,i)=>current[i].weight_kg>kg)))
            return {kind:'confirm',confirm:session,text:effortQuestion(plan)};
        if(mode?.clean?.includes(id)) return {kind:'confirmed',text:'Effort confirmed for this lift.',confirmed:session};
        return hold('');
    }
    const below=current.at(-1)?.reps<parseInt(plan.reps,10);
    const shortCue='Last set below '+plan.reps+'. Rest and consider a lighter load.';
    if(!last && below) return {...hold(shortCue),clearReps:true};
    if(!last) {
        const previous=history.find(l=>l.day_id===split.id && work(l.sets).length);
        if(engine.state.training?.[previous?.session_id]?.easy) {
            const normal = history.filter(l=>!engine.state.training?.[l.session_id]?.easy);
            const [baseline] = visitsFor(engine,day,slot,plan,normal,byId,true);
            if(baseline?.inRange && current.every((s,i)=>s.weight_kg===baseline.loads[i] && !missed(plan,s,i)))
                return {...hold('Previous normal load. Check it after warming up.'),weight:baseline.loads[pos],loads:baseline.loads,clearReps:true};
        }
    }
    if(!last) return hold(history.some(l=>l.day_id===split.id && work(l.sets).length)?
        'Fresh baseline · check the weight and tempo today.':'Choose a comfortable load for '+plan.reps+' reps.');
    const previous=last.loads;
    const step=loadStep(entry.paired,engine.storage.getLightState('hv3_step_'+id));
    const choice=nextPattern(plan,visits,step,entry.addedLoad);
    const prior=current.at(-1);
    const fallback=(kg,text)=>({kind:'fallback',weight:kg,text,clearReps:true});
    const label=kg=>entry.addedLoad?'BW + '+kg+' kg':kg+' kg'+(entry.paired?' pair':'');
    const low=Number.isFinite(engine.readiness) && engine.readiness<40;
    if(prior && previous[pos-1]!==undefined) {
        const jump=prior.weight_kg-previous[pos-1];
        const marginal=prior.reps===parseInt(plan.reps,10) && effort(prior)===required(plan,pos-1);
        const nextBase=previous[pos]??previous[pos-1];
        const tough=missed(plan,prior,pos-1) || marginal;
        if(tough && (jump>=5 || prior.weight_kg-nextBase>=5)) {
            const kg=Math.min(nextBase,previous[pos-1]);
            return fallback(kg,'Tough increase. Return to '+label(kg)+' after rest.');
        }
        if(low && prior.weight_kg-nextBase>=5)
            return fallback(nextBase,'Low readiness. Return to '+label(nextBase)+'.');
        if(tough && choice.loads[pos]>nextBase)
            return fallback(nextBase,'Hold the previous weight on this set.');
        // Keep a deliberate adjustment. Do not spread an opt-in trial across sets.
        if(prior.weight_kg!==choice.loads[pos-1]) {
            if(choice.option?.[pos-1]===prior.weight_kg && choice.option[pos]!==undefined)
                return fallback(choice.option[pos],'One-set trial. Use '+label(choice.option[pos])+' now.');
            return hold('Keep your adjustment if technique and effort feel right.');
        }
        if(missed(plan,prior,pos-1) && choice.loads[pos]>prior.weight_kg)
            return fallback(prior.weight_kg,'Below target. Avoid a further increase.');
        if(below && choice.loads[pos]>=prior.weight_kg)
            return fallback(prior.weight_kg,shortCue);
        if(tooHard(plan,prior,pos-1) && choice.loads[pos]>=prior.weight_kg)
            return fallback(prior.weight_kg,'Keep the intended reserve, even with fewer reps.');
    }
    if(low && !['reduce','fallback'].includes(choice.kind))
        return {...hold('Low readiness · hold or ease the weight today.'),weight:previous[pos]};
    const kg=choice.loads[pos];
    if(kg===undefined) return hold('Check the next working weight.');
    const change=kg!==previous[pos];
    const trialReturn=prior && prior.weight_kg!==kg && ['stage','trial'].includes(choice.kind);
    const proposal=choice.option?.[pos];
    const text=choice.kind==='confirm' && pos>0?'Keep the weight and check your effort.':
        trialReturn?'Use '+label(kg)+' for this set.':
        choice.kind==='reps' && pos>choice.pos?'Stay within '+plan.reps+' at '+plan.rir+' RIR.':choice.text;
    // Export the same planned positions without pretending future sets were logged.
    return {kind:choice.kind,text,weight:kg,loads:choice.loads,repPosition:choice.pos,repTarget:choice.reps,
        clearReps:change || trialReturn || last.sets[pos].reps<parseInt(plan.reps,10),
        confirm:pos===0?choice.confirm:undefined,option:proposal!==kg?proposal:undefined,
        confirmed:!pos && engine.state.training?.[last.session]?.clean?.includes(id) ? last.session : undefined,
        previous:change && !['fallback','confirm'].includes(choice.kind)?previous[pos]:undefined};
}

// A full-program suggestion requires multiple actual workouts. Gaps and
// lighter sessions clear the signal. Skipped/check-only lifts never count.
export function recoveryCheck(engine) {
    const byId=new Map(engine.summaries.map(s=>[s.id,s]));
    const logged=new Map();
    const today=engine.storage.getDateKey();
    // A recommendation can continue across a split rollover. A draft can
    // survive Undo, so count actual consecutive completions only.
    if(Object.values(engine.state.training || {}).some(mode=>mode.recovery)) {
        const ordered=[...byId.values()].filter(s=>s.sessionId && s.sessionId<=today)
            .sort((a,b)=>b.sessionId.localeCompare(a.sessionId) || String(b.completedAt).localeCompare(String(a.completedAt)));
        let completed=0, previous=today;
        for(const s of ordered) {
            if(!engine.state.training[s.id]?.recovery || s.sessionId<addDays(previous,-6) ||
                engine.state.manualRestartCycleId===engine.cycleId && s.cycleId!==engine.cycleId) break;
            completed++;
            previous=s.sessionId;
        }
        if(completed) return completed<4 && engine.state.day===engine.state.activeDay ? {completed} : undefined;
    }
    for(const log of engine.logs) {
        if(log.session_id===engine.currentSession.session_id || !byId.has(log.session_id)) continue;
        const t=log.sets.findLast(isWorking)?.timestamp;
        if(!Number.isFinite(Date.parse(t))) continue;
        const d=dateKey(new Date(t));
        if(d<=today && d>(logged.get(log.session_id)||'')) logged.set(log.session_id,d);
    }
    for(const s of engine.summaries) {
        if(engine.state.training?.[s.id]?.easy && !logged.has(s.id) && s.sessionId<=today)
            logged.set(s.id,s.sessionId);
    }
    const recent=new Set(), block=new Set();
    let newer=today;
    for(const [key,d] of [...logged].sort((a,b)=>b[1].localeCompare(a[1]))) {
        if(d<addDays(newer,-6) || engine.state.training?.[key]?.easy) break;
        block.add(key);
        if(recent.size<4) recent.add(key);
        newer=d;
    }
    if(recent.size<2) return;
    const names=new Set(), muscles=new Set(), sessions=new Set();
    engine.protocolData.forEach((split,day)=>split.exercises.forEach((plan,slot)=>{
        const id=plan._exerciseId;
        if(engine.isSkipped(day,slot) || engine.state.training?.[engine.currentSession.session_id]?.practice?.includes(id)) return;
        const history=engine.logs.filter(l=>l.exercise_id===id && l.session_id!==engine.currentSession.session_id && l.sets.length)
            .sort((a,b)=>b.sets.at(-1).timestamp.localeCompare(a.sets.at(-1).timestamp));
        const [last,...earlier]=visitsFor(engine,day,slot,plan,history,byId);
        if(!last?.complete || !recent.has(last.session)) return;
        const prior=earlier.slice(0,3).filter(v=>block.has(v.session));
        if(!prior.length || !prior[0].complete || !same(prior[0].loads,last.loads)) return;
        const median=values=>values.sort((a,b)=>a-b)[1];
        const hardest=v=>Math.min(...v.sets.map(effort));
        const baseline=median(prior.map(v=>sum(v.sets)));
        const decline=prior.length===3 && last.rated && prior.every(v=>v.rated && v.complete && same(v.loads,last.loads)) &&
            sum(last.sets)<=baseline-Math.max(2,baseline*.1) && hardest(last)<=median(prior.map(hardest));
        if(!decline && !(last.significant && prior[0].significant)) return;
        const muscle=engine.exerciseLibrary[id]?.sequencing?.primary;
        if(!muscle || names.has(id)) return;
        names.add(id);
        muscles.add(muscle);
        sessions.add(last.session);
    }));
    if(names.size>=3 && muscles.size>=2 && sessions.size>=2)
        return {count:names.size, lifts:[...names].map(id=>engine.exerciseLibrary[id].name)};
}
