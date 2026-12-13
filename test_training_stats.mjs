import assert from 'node:assert/strict';
import { trainingAverages, muscleVolume, checkedByMuscle } from './src/core/TrainingStats.js';

const actual = (id, date, kind = 'gym', status = 'completed') => ({ id, date, kind, status });
const entries = [actual('a', '2026-10-07'), actual('b', '2026-10-20'), actual('b', '2026-10-20'),
    actual('c', '2026-09-23'), actual('old', '2026-09-22'), actual('future', '2026-10-21'),
    actual('plan', '2026-10-18', 'gym', 'planned'), actual('start', '2026-10-19', 'gym', 'started'),
    actual('run1', '2026-10-18', 'run'), actual('run2', '2026-10-06', 'run'), actual('walk', '2026-10-19', 'activity')];
const [two, four] = trainingAverages(entries, '2026-10-20');
assert.deepEqual([two.start, four.start], ['2026-10-07', '2026-09-23']);
assert.deepEqual(two.gym, { count: 2, perWeek: 1 });
assert.deepEqual(four.gym, { count: 3, perWeek: .75 });
assert.deepEqual(two.run, { count: 1, perWeek: .5 });
assert.deepEqual(four.run, { count: 2, perWeek: .5 });
assert.equal(trainingAverages([], '2026-03-30')[0].start, '2026-03-17', 'Calendar windows cross DST without fractional days');
assert.equal(trainingAverages(entries.filter(e => e.id !== 'run1'), '2026-10-20')[0].run.count, 0, 'Removing/undoing a recorded run changes the actual average');
console.log('Recorded 14/28-day averages, boundaries, identity and exclusions: OK');

const press = { exercise_id: 'p', session_id: 's', sets: ['01','06','13','14','20','21'].map((day, i) =>
    ({ timestamp: `2026-10-${day}T08:00:00`, set_number: i+1 })) };
assert.deepEqual(muscleVolume({ logs:[press, press], workouts:[{completedExercises:6}] },
    {p:{sequencing:{primary:'chest',muscles:['chest','triceps']}}}, '2026-10-20', 7),
    [{ muscle:'chest', current:2, prior:1 }]);
assert.equal(trainingAverages([{...actual('easy','2026-10-19','activity'),extraRun:true}], '2026-10-20')[0].run.count,1);

import { nextSet } from './src/core/SetRecord.js';
const phases = ['warmup','ramp','work','work'].map((set_type,i) =>
    ({set_type, weight_kg:[5,10,20,25][i], timestamp:'2026-10-19T13:00:00', set_number:i+1}));
for (let i=0;i<4;i++) assert.equal(nextSet(phases, phases.slice(0,i)).draft,phases[i]);
assert.equal(nextSet(phases,[phases[2]]).draft,phases[3]);
assert.equal(muscleVolume({logs:[{...press,sets:phases}]},{p:{sequencing:{primary:'chest'}}},'2026-10-20',7)[0].current,2);

const checked = {day:0, exercises:[{_exerciseId:'p'},{_exerciseId:'p'}], done:{0:{'ex-0-0':true}}};
assert.deepEqual(checkedByMuscle({workouts:['13','14','20'].map(day=>({...checked,sessionId:'2026-10-'+day}))},
    {p:{sequencing:{primary:'chest'}}},'2026-10-20',7), [{muscle:'chest',current:2,prior:1}]);

// Checks and logged sets use the same muscle grouping and chest-first ordering.
const exercises = ['row', 'unknown', 'press', 'row'].map(_exerciseId => ({ _exerciseId }));
const library = { row: { sequencing: { primary: 'back' } }, press: { sequencing: { primary: 'chest' } } };
const snapshot = {
    workouts: [{ day: 0, sessionId: '2026-10-20', exercises,
        done: { 0: Object.fromEntries(exercises.map((_, i) => [`ex-0-${i}`, true])) } }],
    logs: exercises.map(({ _exerciseId }, i) => ({ exercise_id: _exerciseId, session_id: 's',
        sets: [{ set_number: i + 1, timestamp: '2026-10-20T12:00:00' }] }))
};
for (const measure of [muscleVolume, checkedByMuscle]) {
    assert.deepEqual(measure(snapshot, library, '2026-10-20', 7), [
        { muscle: 'chest', current: 1, prior: 0 },
        { muscle: 'back', current: 2, prior: 0 },
        { muscle: 'unclassified', current: 1, prior: 0 }
    ]);
}
