import { watchCandidates, watchExercise } from './GarminFit.js';
import { atPosition, isWorking, typeOfSet } from './SetRecord.js';
import { resolveExercise } from './ProtocolData.js';
import { targetFor } from './Progression.js';

// Keep the wire format numeric. In particular, category 0, exercise 0,
// step 0 and a zero added load are valid, unlike a missing value.
const uint = (n,limit) => Number.isInteger(n) && n >= 0 && n <= limit;
export function validWatchSets(rows) {
    return Array.isArray(rows) && rows.length <= 150 && rows.every(r => r &&
        uint(r.reps,1000) && r.reps > 0 && (r.kg === undefined || Number.isFinite(r.kg) && r.kg >= 0 && r.kg <= 2000) &&
        (r.offset === undefined || uint(r.offset,86399)) && (r.step === undefined || uint(r.step,65534)) &&
        (r.pair === undefined || Array.isArray(r.pair) && r.pair.length === 2 && r.pair.every(n=>uint(n,65534))) &&
        (r.smith === undefined || typeof r.smith === 'boolean') && [undefined,'warmup','work'].includes(r.phase) &&
        (r.position === undefined && r.total === undefined ||
            r.phase === 'work' && uint(r.total,99) && uint(r.position,r.total) && r.position > 0) &&
        Object.keys(r).every(k=>['kg','reps','step','pair','smith','offset','phase','position','total'].includes(k)));
}

// Older watch firmware can omit workout_step messages. Our export always
// alternates exercise and rest, with one warm-up before the working sets.
// Check the recorded exercise against the step. Never zip observations to
// prescriptions by array position (a skipped set would shift every lift).
function stepMap(summary, easy, order = summary.order) {
    const result = [];
    for (const slot of order) {
        if (summary.skippedSlots?.includes(slot)) continue;
        const total = targetFor(summary.exercises[slot],easy).sets;
        result.push({slot,phase:'warmup',position:1});
        for (let position=1; position<=total; position++) result.push({slot,phase:'work',position,total});
    }
    return result;
}

// On older recordings only a complete, numbered sequence can establish
// a different order. A partial overlap can put a warm-up into a work slot.
function numberedSteps(summary, easy, observations) {
    const expected = stepMap(summary,easy);
    const consistent = steps => observations.every(({row,slot}) => {
        if (row.step === undefined || slot < 0) return true;
        const target = steps[row.step / 2];
        return target?.slot === slot && (!row.phase || row.phase === target.phase) &&
            (!row.position || row.position === target.position && row.total === target.total);
    });
    if (consistent(expected)) {
        // A later pair of numbers can look like work 1 and 2 even when a
        // different ordering put the warm-up there. Require evidence of
        // the start of that lift before inferring its working positions.
        const anchored = new Set([expected[0]?.slot]);
        for (const {row,slot} of observations) {
            const step = expected[row.step / 2];
            if (step?.slot === slot && (step.phase === 'warmup' || row.position)) anchored.add(slot);
        }
        return expected.map(step => anchored.has(step.slot) ? step : undefined);
    }
    const ordered = [...observations].sort((a,b) => a.row.step - b.row.step);
    if (ordered.length !== expected.length || ordered.some(({row,slot},i) => row.step !== 2*i || slot < 0)) return [];
    const order = [...new Set(ordered.map(item => item.slot))];
    const reordered = stepMap(summary,easy,order);
    if (reordered.length !== ordered.length || !consistent(reordered)) return [];
    if (summary.source === 'garmin') summary.order = [...order,...summary.order.filter(slot => !order.includes(slot))];
    return reordered;
}

// Offer only empty positions on this workout. Known identity, phase and
// position remain fixed, even if the user reopens a stale History sheet.
export function watchChoices(engine,workout,summary,logs,row) {
    const choices = new Map();
    if (row.kg === undefined) return choices;
    const {day, id:session} = summary;
    const candidates = watchCandidates(row);
    for (const slot of summary.order) {
        if (summary.skippedSlots?.includes(slot)) continue;
        const exercise = summary.exercises[slot], current = exercise._exerciseId;
        const total = targetFor(exercise,workout.training?.[session]?.easy).sets;
        const log = logs.find(l => l.session_id === session && l.exercise_id === current);
        const group = engine.swapGroupMap[exercise._swapGroup] || [current];
        const fixed = log || Object.hasOwn(summary.done?.[day] || {},'ex-'+day+'-'+slot);
        for (const id of fixed || !candidates.length ? [current] : group) {
            if (candidates.length && !candidates.includes(id)) continue;
            for (let n=0; n<=total; n++) {
                const phase = n ? 'work' : 'warmup';
                if ((row.phase && row.phase !== phase) || (row.position && row.position !== n)) continue;
                if (log && atPosition(log.sets.filter(s => typeOfSet(s) === phase), n ? n-1 : 0)) continue;
                choices.set(id+':'+n,{id,slot,row,phase,position:n || 1});
            }
        }
    }
    return choices;
}

export function importWatchSets(engine,workout,summary,logs,rows,started) {
    const {id:session,day} = summary;
    const easy = workout.training?.[session]?.easy;
    const observations = rows.map(row => {
        const id = watchExercise(row);
        const slot = id ? engine.rawWorkouts[day].exercises.findIndex(ex=>ex.id===id ||
            engine.swapGroupMap[ex.swap_group]?.includes(id)) : -1;
        return {row,id,slot};
    });
    const expected = numberedSteps(summary,easy,observations);
    const byLift = new Map(), review = [];
    for (const {row,id,slot} of observations) {
        const planned = expected[row.step / 2];
        const sameSlot = planned?.slot === slot;
        const phase = row.phase || (sameSlot && planned.phase);
        const position = phase==='warmup' ? 1 : row.position || (sameSlot && planned.phase===phase && planned.position);
        // Phone observations win at a matching phase and position, including
        // when the watch lacks a load or recorded a different effort.
        if (phase && position) {
            const local = logs.find(l => l.session_id === session && l.exercise_id === id && l.workout_id);
            if (local && atPosition(local.sets.filter(s => typeOfSet(s) === phase),position-1)) continue;
        }
        if (row.kg===undefined || slot<0 || !phase || !position || summary.skippedSlots?.includes(slot) ||
            observations.some(item => item.slot === slot && item.id !== id)) {
            review.push(row);
            continue;
        }
        if (!byLift.has(id)) byLift.set(id,[]);
        byLift.get(id).push({row,slot,phase,position});
    }
    summary.watchSetCount = rows.length;
    const changedLogs = saveWatchSets(engine,workout,summary,logs,byLift,review,started);
    if (review.length) {
        summary.watchReview = rows.filter(row => review.includes(row));
        summary.watchStarted = started;
    }
    return changedLogs;
}

export function matchWatchSets(engine,workout,summary,logs,choices) {
    const byLift = new Map(), assigned = new Set(), slots = new Map();
    for (const [index,key] of Object.entries(choices)) {
        const row = summary.watchReview[index];
        if (!row || assigned.has(key)) return false;
        const item = watchChoices(engine,workout,summary,logs,row).get(key);
        if (!item || (slots.has(item.slot) && slots.get(item.slot) !== item.id)) return false;
        assigned.add(key);
        slots.set(item.slot,item.id);
        if (!byLift.has(item.id)) byLift.set(item.id,[]);
        byLift.get(item.id).push(item);
    }
    if (!assigned.size) return false;
    const review = [];
    const logsToSave = saveWatchSets(engine,workout,summary,logs,byLift,review,summary.watchStarted);
    if (review.length) throw new Error('Review the recording and choose an empty set.');
    summary.watchReview = summary.watchReview.filter((_,i) => !Object.hasOwn(choices,i));
    if (!summary.watchReview.length) {
        delete summary.watchReview;
        delete summary.watchStarted;
    }
    return {summary,logsToSave,automatic:true};
}

function saveWatchSets(engine,workout,summary,logs,byLift,review,started) {
    const {id:session,day,exercises} = summary;
    const easy = workout.training?.[session]?.easy;
    const changed = [];
    const checks = ((summary.done ||= {})[day] ||= {});
    const current = summary.cycleId===workout.cycleId;
    for (const [id,items] of byLift) {
        const {slot} = items[0], key = 'ex-'+day+'-'+slot, previous = exercises[slot]._exerciseId;
        const duplicate = items.some((item,i)=>items.slice(0,i).some(other=>
            item.phase===other.phase && item.position===other.position));
        const local = logs.find(l=>l.session_id===session && l.exercise_id===id);
        if (duplicate || (local && (!local.workout_id || local.day_id!==engine.protocolData[day].id)) ||
            (id!==previous && (Object.hasOwn(checks,key) ||
                logs.some(l=>l.session_id===session && l.exercise_id===previous)))) {
            review.push(...items.map(item=>item.row));
            continue;
        }
        if (id!==previous) {
            // A recorded substitution belongs to this snapshot alone.
            (summary.sessionSwaps ||= {})[day+'_'+slot]=id;
            exercises[slot]=resolveExercise({...engine.rawWorkouts[day].exercises[slot],id},engine.exerciseLibrary);
        }
        const log = local || {session_id:session,workout_id:session,day_id:engine.protocolData[day].id,
            exercise_id:id,sets:[],sync_status:'synced'};
        const before=log.sets.length;
        let addedWork=false;
        for (const {row,phase,position} of items.sort((a,b)=>a.position-b.position)) {
            const set = {set_number:log.sets.length+1, set_type:phase, weight_kg:row.kg, reps:row.reps,
                ...(engine.exerciseLibrary[id].addedLoad && {load_kind:'added'}),
                timestamp:new Date(Date.parse(started)+(row.offset||0)*1000).toISOString(),
                source:'garmin', garmin_position:position, ...(row.total && {garmin_total:row.total}),
                rpe:null, rpe_source:'unreported'};
            if (phase==='warmup') log.sets.unshift(set);
            else {
                const next = log.sets.findIndex(s=>isWorking(s) && s.garmin_position > position);
                log.sets.splice(next < 0 ? log.sets.length : next,0,set);
                addedWork=true;
            }
        }
        if (log.sets.length===before) continue;
        if (!local) logs.push(log);
        changed.push(log);
        if (!addedWork) continue;
        engine._clearConfirmation(workout,session,id);
        const target = targetFor(exercises[slot],easy).sets;
        const work=log.sets.filter(isWorking);
        if (work.length<target || Object.hasOwn(checks,key) ||
            work.slice(0,target).some((s,i)=>s.garmin_position && s.garmin_position!==i+1)) continue;
        checks[key]=true;
        ((summary.checkSources ||= {})[day] ||= {})[key]='auto';
        if (current) {
            (workout.done[day] ||= {})[key]=true;
            ((workout.checkSources ||= {})[day] ||= {})[key]='auto';
        }
    }
    summary.completedExercises=Math.max(summary.completedExercises || 0,Object.values(checks).filter(Boolean).length);
    return changed;
}
