/** Convert protocol prescriptions into the exercise data consumed by the UI. */
export function buildProtocolData(data) {
    return data.workouts.map(workout => ({
        id: workout.id,
        title: workout.title,
        subtitle: workout.subtitle,
        exercises: workout.exercises.map(slot => resolveExercise(slot, data.exercise_library))
    }));
}

// Keep pre-1.2 machine work attached to its original exercise on restore and
// Undo. Only the protocol's known previous default is eligible for this rule.
export function preserveLateralSnapshot(record, rawWorkouts, target = record) {
    const day = record.day;
    rawWorkouts[day].exercises.forEach(({previous_id}, slot) => {
        if (!previous_id || record.exercises?.[slot]?._exerciseId !== previous_id) return;
        const key = day + '_' + slot;
        if (!target.swaps?.[key] && !target.sessionSwaps?.[key]) {
            (target.sessionSwaps ||= {})[key] = previous_id;
        }
    });
}

// Pin an already started push session once. A session swap expires at rollover,
// so unstarted sessions use cable and persistent user selections still win.
export function preserveLateralDefaults(workout, summaries, logs, rawWorkouts, defaults) {
    if (workout.cableDefaults || !rawWorkouts?.some(d => d.exercises.some(e => e.previous_id))) return;
    workout.cableDefaults = true;
    for (const draft of [workout, workout.nextCycleDraft].filter(Boolean)) {
        rawWorkouts.forEach(({exercises}, day) => {
            const id = draft.cycleId + ':' + day;
            const summary = summaries.find(s => s.id === id);
            if (summary?.exercises) return preserveLateralSnapshot(summary, rawWorkouts, draft);
            if (!Object.values(draft.done?.[day] || {}).some(Boolean) &&
                !logs.some(l => l.session_id === id && l.sets.length)) return;
            exercises.forEach(({id,previous_id}, slot) => {
                const key = day + '_' + slot;
                if (previous_id && defaults[day].exercises[slot]._exerciseId === id &&
                    !draft.swaps?.[key] && !draft.sessionSwaps?.[key]) {
                    (draft.sessionSwaps ||= {})[key] = previous_id;
                }
            });
        });
    }
}

/** A substitution changes the library entry while retaining the slot's prescription. */
export function resolveExercise(slot, exerciseLibrary) {
    const entry = exerciseLibrary[slot.id];
    const prescription = {
        _exerciseId: slot.id,
        _swapGroup: slot.swap_group,
        name: entry ? entry.name : slot.id,
        sets: slot.sets,
        reps: slot.reps,
        rir: slot.rir,
        rirClass: slot.rir == '0' ? '0' : '1',
        rest: formatRest(slot.rest_sec)
    };

    if (!entry) {
        console.warn(`[WorkoutEngine] Missing library entry for exercise: ${slot.id}`);
        return {
            ...prescription, technique: [], mistakes: [],
            visualization: '', vizText: '', proTip: ''
        };
    }

    return { ...prescription, ...exerciseGuide(entry) };
}

export function exerciseGuide(entry) {
    const [visualization, vizText] = entry.visualization.split(':');
    return {
        technique: entry.technique,
        mistakes: entry.mistakes,
        visualization,
        vizText: vizText ? vizText.trim() : '',
        proTip: entry.proTip
    };
}

function formatRest(seconds) {
    const restSeconds = Number.isFinite(seconds) ? seconds : 90;
    return restSeconds % 60 === 0 ? `${restSeconds / 60}m` : `${restSeconds}s`;
}
