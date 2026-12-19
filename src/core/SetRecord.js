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
    const number = sets.slice(0,index+1).filter(set => typeOfSet(set) === type).length;
    return `${type === 'work' ? 'Working' : setTypes[type]} ${number}`;
}

// Match by position within a phase so skipping a warm-up never shifts heavy sets.
export function nextSet(previous, today, requested) {
    const type = requested || (!previous.length && !today.length && 'warmup') || Object.keys(setTypes).find(key =>
        previous.filter(s => typeOfSet(s) === key).length > today.filter(s => typeOfSet(s) === key).length
        && (!today.length || Object.keys(setTypes).indexOf(key) >= Object.keys(setTypes).indexOf(typeOfSet(today.at(-1))))) || 'work';
    const history = previous.filter(s => typeOfSet(s) === type);
    const current = today.filter(s => typeOfSet(s) === type);
    const match = history[current.length];
    const last = current.at(-1);
    const prior = history[current.length - 1];
    const changed = last && prior && prior.weight_kg === match?.weight_kg && last.weight_kg !== prior.weight_kg;
    return { type, match, draft: changed ? last : match || last };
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

export function setResult(set, paired = false) {
    return `${set.weight_kg} kg${paired ? ' pair' : ''} × ${set.reps}${paired ? ' · ' + pairHint(set.weight_kg) : ''}`;
}

export function describeSet(set, paired = false) {
    return `${isWorking(set) ? '' : setTypes[typeOfSet(set)] + ' '}${setResult(set, paired === true)} · ${effortLabel(set)}`;
}
