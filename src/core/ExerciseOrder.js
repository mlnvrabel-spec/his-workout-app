// Pure sequencing policy. Slot identity never changes when display order changes.
export function sequenceConflict(a, b) {
    if (!a || !b) return 0;
    const shared = a.muscles.filter(muscle => b.muscles.includes(muscle));
    return shared.reduce((score, muscle) => score + (muscle === a.primary || muscle === b.primary ? 3 : 1), 0);
}

export function arrangeExercises(order, moved, destination, locked, relationships, priority = 0) {
    const busy = destination === 'busy';
    const start = order.indexOf(moved);
    if (busy && (start < 0 || locked.has(moved))) return null;
    const requested = order.filter(slot => slot !== moved);
    requested.splice(busy ? start : destination, 0, moved);
    const fixed = new Map(order.flatMap((slot, index) => locked.has(slot) ? [[index, slot]] : []));
    if (fixed.has(destination)) return null;
    if (busy) order.slice(0, start).forEach((slot, i) => fixed.set(i, slot));
    else fixed.set(destination, moved);
    const remaining = order.filter(slot => ![...fixed.values()].includes(slot));
    let best, bestScore;
    function visit(candidate, available) {
        const index = candidate.length;
        if (index === order.length) {
            const conflict = candidate.slice(1).reduce((sum, slot, i) => sum + sequenceConflict(relationships[candidate[i]], relationships[slot]), 0);
            const distance = candidate.reduce((sum, slot, i) => sum + Math.abs(requested.indexOf(slot) - i), 0);
            if (busy) {
                // App preferences, not physiological estimates. A primary overlap
                // costs more than delaying a compound one place for a spacer.
                const compounds = candidate.reduce((sum, slot, i) =>
                    sum + (relationships[slot]?.kind === 'compound' ? i : 0), 0);
                const score = 2 * conflict + 3 * compounds + 4 * candidate.indexOf(priority);
                if (!bestScore || score < bestScore[0] || (score === bestScore[0] && distance < bestScore[1])) {
                    best = candidate;
                    bestScore = [score, distance];
                }
                return;
            }
            const priorityPenalty = moved !== priority && destination !== 0 && order[0] === priority && candidate[0] !== priority ? 1 : 0;
            if (!bestScore || conflict < bestScore[0] || (conflict === bestScore[0] && (priorityPenalty < bestScore[1] || (priorityPenalty === bestScore[1] && distance < bestScore[2])))) {
                best = candidate; bestScore = [conflict, priorityPenalty, distance];
            }
            return;
        }
        if (fixed.has(index)) visit([...candidate, fixed.get(index)], available);
        else for (const slot of available) if (!busy || index !== start || slot !== moved) visit([...candidate, slot], available.filter(value => value !== slot));
    }
    visit([], remaining);
    return best || null;
}
