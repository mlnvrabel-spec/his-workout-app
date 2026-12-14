export const setTypes = { warmup: 'Warm-up', ramp: 'Prep only', work: 'Working (incl. ramp-up)' };
export const typeOfSet = set => Object.hasOwn(setTypes, set?.set_type) ? set.set_type : 'work';
export const isWorking = set => typeOfSet(set) === 'work';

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

export function describeSet(set) {
    return `${isWorking(set) ? '' : setTypes[typeOfSet(set)] + ' '}${set.weight_kg} kg × ${set.reps} · ${effortLabel(set)}`;
}
