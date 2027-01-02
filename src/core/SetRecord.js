export const setTypes = { warmup: 'Warm-up', ramp: 'Prep only', work: 'Working (incl. ramp-up)' };
export const typeOfSet = set => Object.hasOwn(setTypes, set?.set_type) ? set.set_type : 'work';
export const isWorking = set => typeOfSet(set) === 'work';

export function setProgress(sets, target, type = 'work') {
    const count = sets.filter(isWorking).length;
    const reached = count >= target;
    const step = type === 'warmup' ? 'Warm-up' : type === 'ramp' ? 'Prep set' : `Working set ${count + 1} of ${target}`;
    const summary = count > target ? `${count} working sets logged · target ${target}` : `${count} of ${target} working sets logged`;
    return {
        reached, summary, next: reached ? summary : step,
        action: reached && type === 'work' ? 'Add extra set' : `Log ${step.toLowerCase()}`
    };
}

// Keep saved identities absolute. Only the displayed position is phase-relative.
export function phaseLabel(sets, index) {
    const type = typeOfSet(sets[index]);
    const number = sets[index].garmin_position ?? sets.slice(0,index+1).filter(set => typeOfSet(set) === type).length;
    return `${type === 'work' ? 'Working' : setTypes[type]} ${number}`;
}

// A recording can contain sets 1 and 3 without a set 2. Local entries
// without a recorded position keep their existing phase-relative order.
export function atPosition(phaseSets, index) {
    return phaseSets.find((set,i)=>(set.garmin_position ?? i+1)===index+1);
}

// Match by position within a phase so skipping a warm-up never shifts heavy sets.
export function nextSet(previous, today, requested) {
    const type = requested || (!previous.length && !today.length && 'warmup') || Object.keys(setTypes).find(key =>
        previous.filter(s => typeOfSet(s) === key).length > today.filter(s => typeOfSet(s) === key).length
        && (!today.length || Object.keys(setTypes).indexOf(key) >= Object.keys(setTypes).indexOf(typeOfSet(today.at(-1))))) || 'work';
    const history = previous.filter(s => typeOfSet(s) === type);
    const current = today.filter(s => typeOfSet(s) === type);
    const match = atPosition(history,current.length);
    const last = current.at(-1);
    const prior = atPosition(history,current.length-1);
    const changed = last && prior && match && prior.weight_kg === match.weight_kg && last.weight_kg !== prior.weight_kg;
    // Carry a load adjustment across equal loads, but keep this position's reps.
    return { type, match, draft: changed ? { ...last, reps: match.reps } : match || last };
}

export const knownLoad = (set, entry) => !entry?.addedLoad || set?.load_kind === 'added';

// Keep the most recent session available for inspection even when a different
// one supplies this phase and position. Never assemble a progression from rows.
export function setReference(engine, id, today, requested, day = engine.state?.day) {
    const split = engine.protocolData?.[day]?.id ?? engine.currentSession?.day_id;
    const entry = engine.exerciseLibrary?.[id];
    const history = engine.exerciseHistory?.(id, day) || [engine.getPreviousLog?.(id,true,day)].filter(Boolean);
    const same = history.filter(log => log.day_id === split);
    const previous = same[0] || history[0];
    const usable = log => log.sets.every(set => knownLoad(set,entry));
    const ordered = [...same, ...history.filter(log => log.day_id !== split)].filter(usable);
    const latest = ordered[0];
    let {type} = nextSet(latest?.sets || [], today, requested);
    // A preparation-only visit tells us where it stopped, not that prep was skipped.
    if (!requested && type === 'work' && latest && !latest.sets.some(isWorking) && !today.some(isWorking)) {
        const routine = ordered.find(log => log.day_id === latest.day_id && log.sets.some(isWorking));
        if (routine) type = nextSet(routine.sets, today).type;
    }
    const phase = set => typeOfSet(set) === type;
    const position = today.filter(phase).length;
    const source = ordered.find(log => atPosition(log.sets.filter(phase),position));
    const {match, draft} = nextSet(source?.sets || [], today, type);
    const latestWork = same.find(log => log.sets.some(isWorking));
    const priorPlan = latestWork && engine.summaries?.find(s => s.id === latestWork.session_id)
        ?.exercises?.find(ex => ex._exerciseId === id);
    const plan = engine.protocolData?.[day]?.exercises?.find(ex => ex._exerciseId === id);
    const samePlan = !priorPlan || ['sets','reps','rir'].every(key => priorPlan[key] === plan?.[key]);
    const comparable = latestWork && latestWork === source && samePlan && today.every(set => knownLoad(set,entry));
    const decision = type==='work' && engine.protocolData?.[day] ? engine.progression?.(id,today,day,history) : undefined;
    const proposed = decision?.weight!==undefined ? {
        weight_kg:decision.weight, reps:decision.clearReps ? undefined : match?.reps,
        ...(entry?.addedLoad && {load_kind:'added'})
    } : decision?.clearReps && draft ? {...draft,reps:undefined} : draft;
    return { previous, source, type, match, decision, draft: knownLoad(proposed,entry) ? proposed : undefined,
        otherSplit: Boolean(source && source.day_id !== split), samePlan,
        progression: comparable ? latestWork.sets.filter(isWorking) : [] };
}

// Prescribed effort is not an observation. Missing provenance on older records
// must never be upgraded to a user report.
export function effortLabel(set) {
    if (!Number.isFinite(set.rpe)) return 'Effort unreported';
    return `RPE ${set.rpe} · ${set.rpe_source === 'reported' ? 'reported' : 'unverified'}`;
}

export function pairHint(value) {
    return value === '' || value == null || !Number.isFinite(Number(value)) || Number(value) < 0
        ? '' : `${Number(value)/2} kg each`;
}

export function actualRir(set) {
    if (!Number.isFinite(set.rpe)) return '';
    return `${10 - set.rpe} RIR${set.rpe_source === 'reported' ? '' : ' · unverified'}`;
}

export function setResult(set, paired = false, addedLoad = false) {
    if (set.load_kind === 'added') return `BW${set.weight_kg ? ' + ' + set.weight_kg + ' kg' : ''} × ${set.reps}`;
    if (addedLoad) return `${set.weight_kg} kg × ${set.reps} · old load basis unknown`;
    return `${set.weight_kg} kg${paired ? ' pair' : ''} × ${set.reps}${paired ? ' · ' + pairHint(set.weight_kg) : ''}`;
}

export function describeSet(set, paired = false) {
    return `${isWorking(set) ? '' : setTypes[typeOfSet(set)] + ' '}${setResult(set, paired === true)} · ${effortLabel(set)}`;
}
