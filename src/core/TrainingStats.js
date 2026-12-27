import { isWorking } from './SetRecord.js';
import { addDays, dateKey } from './TrainingSchedule.js';

// Keep the frequency tiles and their detail lists on the same recorded identities.
export function recordedSessions(entries, start, end) {
    const actuals = new Map();
    for (const entry of entries) {
        const kind = entry.extraRun ? 'run' : entry.kind;
        if (entry.status !== 'completed' || !['gym','run'].includes(kind) || !entry.date || entry.date > end) continue;
        actuals.set(`${kind}:${entry.id}`, {...entry, kind});
    }
    return [...actuals.values()].filter(e => e.date >= start).sort((a,b) => b.date.localeCompare(a.date));
}

export function trainingAverages(entries, today) {
    const end = dateKey(today);
    const actuals = recordedSessions(entries, addDays(end,-27), end);
    return [2, 4].map(weeks => {
        const start = addDays(end, 1 - weeks * 7);
        const counts = { gym: 0, run: 0 };
        for (const entry of actuals.values()) if (entry.date >= start) counts[entry.kind]++;
        return { weeks, start, end, gym: { count: counts.gym, perWeek: counts.gym / weeks }, run: { count: counts.run, perWeek: counts.run / weeks } };
    });
}

function countExercise(counts, library, exerciseId, period) {
    const muscle = library[exerciseId]?.sequencing?.primary || 'unclassified';
    const row = counts.get(muscle) || { muscle, current: 0, prior: 0 };
    row[period]++;
    counts.set(muscle, row);
}

function sortedMuscles(counts) {
    return [...counts.values()].sort((a,b) => Number(b.muscle === 'chest') - Number(a.muscle === 'chest')
        || b.current - a.current || a.muscle.localeCompare(b.muscle));
}

// Use the date of the logged effort, including sets in an unfinished session.
export function muscleVolume(snapshot, library, today, days) {
    return muscleSummary(snapshot, library, today, days, false)
        .map(({muscle,current,prior}) => ({muscle,current,prior}));
}

export function muscleSummary(snapshot, library, today, days, estimates = true) {
    const start = addDays(today, 1 - days);
    const previous = addDays(start, -days);
    const counts = new Map();
    const seen = new Set();
    const recorded = new Set();
    function add(id, date, total, estimated) {
        if (date < previous || date > today) return;
        const muscle = library[id]?.sequencing?.primary || 'unclassified';
        const row = counts.get(muscle) || {muscle, current:0, prior:0, estimated:0, priorEstimated:0, dates:new Set(), sources:[]};
        if (date >= start) {
            row.current += total;
            if (estimated) row.estimated += total;
            row.dates.add(date);
            const source = row.sources.find(s => s.id === id && s.date === date && s.estimated === estimated);
            if (source) source.total += total;
            else row.sources.push({id,date,total,estimated});
        } else {
            row.prior += total;
            if (estimated) row.priorEstimated += total;
        }
        counts.set(muscle, row);
    }
    for (const log of snapshot.logs) {
        for (const set of log.sets) {
            if (!isWorking(set) || !set.timestamp || !Number.isFinite(Date.parse(set.timestamp))) continue;
            recorded.add(JSON.stringify([log.workout_id || log.session_id, log.exercise_id]));
            const date = dateKey(new Date(set.timestamp));
            if (date < previous || date > today) continue;
            const key = JSON.stringify([log.session_id || log.workout_id, log.exercise_id, set.set_number, set.timestamp]);
            if (seen.has(key)) continue;
            seen.add(key);
            add(log.exercise_id, date, 1, false);
        }
    }
    // A real working log wins even when partial. Never fabricate missing
    // repetitions, effort, weights or set records for progression.
    if (estimates) for (const w of snapshot.workouts || []) {
        if (!w.sessionId || w.sessionId < previous || w.sessionId > today) continue;
        const session = w.id || (w.cycleId && w.cycleId + ':' + w.day);
        if (!session) continue;
        (w.exercises || []).forEach((exercise, index) => {
            const id = exercise._exerciseId;
            if (!id || !w.done?.[w.day]?.[`ex-${w.day}-${index}`] || w.skippedSlots?.includes(index)) return;
            if (!Number.isInteger(exercise.sets) || exercise.sets < 1) return;
            const key = JSON.stringify([session, id]);
            if (recorded.has(key)) return;
            recorded.add(key);
            add(id, w.sessionId, snapshot.training?.[session]?.easy ? Math.max(1,exercise.sets-1) : exercise.sets, true);
        });
    }
    return sortedMuscles(counts).map(({dates, ...row}) => ({
        ...row, sources: row.sources.sort((a,b) => b.date.localeCompare(a.date)), frequency: dates.size * 7 / days, last: [...dates].sort().at(-1)
    }));
}

export function loggingCoverage(snapshot, start, end) {
    const key = (session,id) => JSON.stringify([session,id]);
    const work = new Set(snapshot.logs.filter(log => log.sets.some(isWorking))
        .map(log => key(log.workout_id || log.session_id,log.exercise_id)));
    const checks = new Set();
    for (const w of snapshot.workouts) {
        if (!w.sessionId || w.sessionId < start || w.sessionId > end) continue;
        (w.exercises || []).forEach((exercise,index) => {
            if (!w.done?.[w.day]?.[`ex-${w.day}-${index}`] || w.skippedSlots?.includes(index)) return;
            checks.add(key(w.id || `${w.cycleId}:${w.day}`,exercise._exerciseId));
        });
    }
    return {checked:checks.size, logged:[...checks].filter(id => work.has(id)).length};
}

// Compare completed exercises independently of logging habits.
export function checkedByMuscle(snapshot, library, today, days) {
    const start = addDays(today, 1 - days);
    const previous = addDays(start, -days);
    const counts = new Map();
    for (const w of snapshot.workouts) {
        if (!w.sessionId || w.sessionId < previous || w.sessionId > today) continue;
        (w.exercises || []).forEach((exercise, index) => {
            if (!w.done?.[w.day]?.[`ex-${w.day}-${index}`] || w.skippedSlots?.includes(index)) return;
            countExercise(counts, library, exercise._exerciseId, w.sessionId >= start ? 'current' : 'prior');
        });
    }
    return sortedMuscles(counts);
}
