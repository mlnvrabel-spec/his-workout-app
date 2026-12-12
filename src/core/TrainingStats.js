import { isWorking } from './SetRecord.js';
import { addDays, dateKey } from './TrainingSchedule.js';

/** Recorded sessions per calendar week, never planned or inferred activity. */
export function trainingAverages(entries, today) {
    const end = dateKey(today);
    const actuals = new Map();
    for (const entry of entries) {
        const kind = entry.extraRun ? 'run' : entry.kind;
        if (entry.status !== 'completed' || !['gym', 'run'].includes(kind) || !entry.date || entry.date > end) continue;
        actuals.set(`${kind}:${entry.id}`, { kind, date: entry.date });
    }
    return [2, 4].map(weeks => {
        const start = addDays(end, 1 - weeks * 7);
        const counts = { gym: 0, run: 0 };
        for (const entry of actuals.values()) if (entry.date >= start) counts[entry.kind]++;
        return { weeks, start, end, gym: { count: counts.gym, perWeek: counts.gym / weeks }, run: { count: counts.run, perWeek: counts.run / weeks } };
    });
}

// Use the date of the logged effort, including sets in an unfinished session.
export function muscleVolume(snapshot, library, today, days) {
    const start = addDays(today, 1 - days);
    const previous = addDays(start, -days);
    const counts = new Map();
    const seen = new Set();
    for (const log of snapshot.logs) {
        const primary = library[log.exercise_id]?.sequencing?.primary || 'unclassified';
        for (const set of log.sets) {
            if (!isWorking(set) || !set.timestamp || !Number.isFinite(Date.parse(set.timestamp))) continue;
            const date = dateKey(new Date(set.timestamp));
            if (date < previous || date > today) continue;
            const key = JSON.stringify([log.session_id || log.workout_id, log.exercise_id, set.set_number, set.timestamp]);
            if (seen.has(key)) continue;
            seen.add(key);
            const row = counts.get(primary) || { muscle: primary, current: 0, prior: 0 };
            row[date >= start ? 'current' : 'prior']++;
            counts.set(primary, row);
        }
    }
    return [...counts.values()].sort((a,b) => Number(b.muscle === 'chest') - Number(a.muscle === 'chest')
        || b.current - a.current || a.muscle.localeCompare(b.muscle));
}

// Compare completed exercises independently of logging habits.
export function checkedByMuscle(snapshot, library, today, days) {
    const start = addDays(today, 1 - days);
    const previous = addDays(start, -days);
    const counts = new Map();
    for (const w of snapshot.workouts) {
        if (!w.sessionId || w.sessionId < previous || w.sessionId > today) continue;
        (w.exercises || []).forEach((exercise, index) => {
            if (!w.done?.[w.day]?.[`ex-${w.day}-${index}`]) return;
            const muscle = library[exercise._exerciseId]?.sequencing?.primary || 'unclassified';
            const row = counts.get(muscle) || { muscle, current: 0, prior: 0 };
            row[w.sessionId >= start ? 'current' : 'prior']++;
            counts.set(muscle, row);
        });
    }
    return [...counts.values()].sort((a,b) => Number(b.muscle === 'chest') - Number(a.muscle === 'chest')
        || b.current - a.current || a.muscle.localeCompare(b.muscle));
}
