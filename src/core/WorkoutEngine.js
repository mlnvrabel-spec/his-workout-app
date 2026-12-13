import { setTypes } from './SetRecord.js';
/**
 * WorkoutEngine.js
 *
 * The Single Source of Truth for Hypertrophy Protocol.
 * Acts as the State Machine containing no UI rendering logic.
 */
import { StorageManager } from './StorageManager.js';
import { buildProtocolData, resolveExercise } from './ProtocolData.js';
import { trainingAverages } from './TrainingStats.js';
import { recordCalendarEdit, calendarUndoFor, undoCalendarEdit } from './CalendarEdits.js';
import { planningSummary, schedulePreferences } from './TrainingSchedule.js';
import { arrangeExercises, sequenceConflict } from './ExerciseOrder.js';
import { reconcileSchedule, proposeSchedule, restartGymSchedule, scheduleEntries, nextScheduleCycleId, firstScheduleDay, scheduleDaySkipped, suggestedRunDate } from './TrainingSchedule.js';

const GARMIN_LINKS_KEY = 'hv3_garmin_workout_links';

export class WorkoutEngine {
    constructor() {
        this.storage = new StorageManager();
        this.protocolData = null;
        /** @type {Object} Raw exercise_library from core_protocol.json */
        this.exerciseLibrary = null;
        /** @type {Object} Swap group lookup. */
        this.swapGroupMap = {};
        /** @type {Object} Swap group lookup. */
        this.exerciseToGroup = {};
        /** @type {Object} Raw workout definitions from core_protocol.json */
        this.rawWorkouts = null;
        this.currentSession = {
            session_id: null,
            day_id: null,
            logs: {} // Mapping of exerciseId -> WorkoutLog
        };
        this.state = {
            day: 0,
            done: {},
            completedDays: {}
        };
        this.cycleId = null;
        this.lastCompletedSummaryId = null;
        this.syncQueued = false;
        this.pending = false;
        this._operations = Promise.resolve();
        this.summaries = [];
        this.logs = [];
        this.garminActivities = [];
        if (typeof window.BroadcastChannel === 'function') {
            this.channel = new window.BroadcastChannel('hypertrophy-workout');
            this.channel.onmessage = () => this.refresh();
        }
        window.addEventListener('focus', () => this.refresh());

        window.addEventListener('workout:sync_completed', () => this.refresh());
        window.addEventListener('storage', event => {
            if (event.key === GARMIN_LINKS_KEY) window.dispatchEvent(new Event('garmin:activities_updated'));
        });
    }

    get StorageManager() {
        return this.storage;
    }

    setGarminActivities(activities) {
        this.garminActivities = activities.slice();
        window.dispatchEvent(new Event('garmin:activities_updated'));
    }

    get garminWorkoutLinks() {
        return this.storage.getLightState(GARMIN_LINKS_KEY) || {};
    }

    getGarminWorkoutMatches(entries) {
        const links = this.garminWorkoutLinks;
        const matches = new Map();
        const strength = this.garminActivities.filter(activity => activity.kind === 'strength');
        const workouts = entries.filter(entry => entry.kind === 'gym');
        for (const activity of strength) {
            if (!/^\d+$/.test(activity.id || '')) continue;
            const date = activity.started.slice(0, 10);
            if (Object.hasOwn(links, activity.id)) {
                if (typeof links[activity.id] === 'string' && links[activity.id].startsWith('split:')) {
                    matches.set(activity.id, links[activity.id]);
                    continue;
                }
                const workout = workouts.find(entry => entry.id === links[activity.id] && entry.date === date);
                if (workout) matches.set(activity.id, workout.id);
                continue;
            }
            if (strength.filter(recording => recording.started.slice(0, 10) === date).length !== 1) continue;
            const sameDay = workouts.filter(entry => entry.date === date);
            const actuals = sameDay.filter(entry => ['started', 'completed'].includes(entry.status));
            const candidates = actuals.length ? actuals : sameDay;
            if (candidates.length === 1 && !Object.values(links).includes(candidates[0].id)) {
                matches.set(activity.id, candidates[0].id);
            } else if (!sameDay.length) {
                const earlier = workouts.filter(entry => entry.status === 'completed' && entry.date < date);
                const lastDate = earlier.map(entry => entry.date).sort().at(-1);
                const last = earlier.filter(entry => entry.date === lastDate);
                if (last.length !== 1 || !this.protocolData?.length || !Number.isInteger(last[0].day)) continue;
                // A second Garmin-only session between the last confirmed workout and this one makes the split uncertain.
                const intervening = strength.some(recording => {
                    const recordedDate = recording.started.slice(0, 10);
                    return recordedDate > lastDate && recordedDate < date;
                });
                if (!intervening) matches.set(activity.id, `split:${(last[0].day + 1) % this.protocolData.length}`);
            }
        }
        return matches;
    }

    linkGarminWorkout(activityId, workoutId) {
        const activity = this.garminActivities.find(item => item.id === activityId && item.kind === 'strength');
        if (!activity || !/^\d+$/.test(activityId)) throw new Error('Refresh your Garmin activities and try again.');
        const links = this.garminWorkoutLinks;
        if (workoutId?.startsWith('split:')) {
            const day = Number(workoutId.slice(6));
            if (workoutId !== `split:${day}` || !Number.isInteger(day) || !this.protocolData?.[day]) {
                throw new Error('Choose a workout from your split.');
            }
            links[activityId] = workoutId;
        } else if (workoutId) {
            const date = activity.started.slice(0, 10);
            const workout = this.getScheduleView(date).entries.find(entry => entry.id === workoutId);
            if (!workout || workout.kind !== 'gym' || workout.date !== date) {
                throw new Error('Choose a gym workout on the same calendar date.');
            }
            if (Object.entries(links).some(([id, linkedWorkout]) => id !== activityId && linkedWorkout === workoutId)) {
                throw new Error('That workout already has a Garmin recording.');
            }
            links[activityId] = workoutId;
        } else {
            links[activityId] = null;
        }
        if (!this.storage.setLightState(GARMIN_LINKS_KEY, links)) throw new Error('Could not save your Garmin link.');
        window.dispatchEvent(new Event('garmin:activities_updated'));
    }

    getExerciseOrder(day = this.state.day, workout = this.state) {
        const fallback = this.protocolData[day].exercises.map((_, slot) => slot);
        const order = workout.orders?.[day];
        return Array.isArray(order) && order.length === fallback.length && new Set(order).size === fallback.length && order.every(slot => fallback.includes(slot)) ? [...order] : fallback;
    }

    isSkipped(day, slot, workout = this.state) {
        const key = `${workout.cycleId}:${day}`;
        return workout.skipped?.[key]?.[slot] === this.storage.getDateKey();
    }

    toggleSkip(day, slot) {
        if (this.pending) return false;
        const cycle = this.cycleId, date = this.storage.getDateKey();
        return this._commit('exercise_skip', (workout, summaries, logs) => {
            if (cycle !== workout.cycleId || date !== this.storage.getDateKey() || this.isDaySealed(day, workout)) return false;
            const key = `${cycle}:${day}`;
            if (this.isSkipped(day, slot, workout)) {
                delete workout.skipped[key][slot];
            } else {
                if (!this.busySlots(day, workout, logs).includes(slot)) return false;
                workout.skipped ||= {};
                workout.skipped[key] ||= {};
                workout.skipped[key][slot] = date;
            }
            return true;
        });
    }

    busySlots(day, workout = this.state, logs = this.logs) {
        const started = new Set(logs.filter(l => l.session_id === `${workout.cycleId}:${day}` && l.sets.length).map(l => l.exercise_id));
        return this.getExerciseOrder(day, workout).filter(slot =>
            !this.isSkipped(day, slot, workout) && !workout.done[day]?.[`ex-${day}-${slot}`] &&
            !started.has(workout.swaps?.[`${day}_${slot}`] || this.rawWorkouts[day].exercises[slot].id));
    }

    // Both the drag preview and the transaction use the same ordering policy.
    previewExerciseOrder(day, slot, destination, workout = this.state, logs = this.logs) {
        const order = this.getExerciseOrder(day, workout);
        const busy = destination === 'busy';
        if (this.isDaySealed(day, workout) || !order.includes(slot)) return null;
        if (!busy && (!Number.isInteger(destination) || destination < 0 || destination >= order.length || order.indexOf(slot) === destination)) return null;
        const locked = new Set(order.filter(value => this.isSkipped(day,value,workout) || workout.done[day]?.[`ex-${day}-${value}`]));
        if (locked.has(slot)) return null;
        if (busy) {
            const movable = this.busySlots(day, workout, logs);
            if (!movable.includes(slot) || movable.at(-1) === slot) return null;
            for (const value of order) if (!movable.includes(value)) locked.add(value);
        }
        const relationships = this.rawWorkouts[day].exercises.map((ex, index) => this.exerciseLibrary[workout.swaps?.[`${day}_${index}`] || ex.id].sequencing);
        const next = arrangeExercises(order, slot, destination, locked, relationships, this.rawWorkouts[day].priority_slot);
        return next && { order, next, relationships };
    }

    async reorderExercise(day, slot, destination) {
        if (this.pending) return false;
        const cycle = this.cycleId;
        return this._commit('exercise_reorder', (workout, summaries, logs) => {
            const busy = destination === 'busy';
            if (workout.cycleId !== cycle) return false;
            const preview = this.previewExerciseOrder(day, slot, destination, workout, logs);
            if (!preview) return false;
            const { order, next, relationships } = preview;
            workout.orders ||= {};
            workout.orderUndo ||= {};
            workout.orderUndo[day] = { before: order, after: next, busy };
            workout.orders[day] = next;
            workout.orderNotice = busy
                ? `Moved to #${next.indexOf(slot) + 1}. Do ${this.protocolData[day].exercises[next[order.indexOf(slot)]].name} instead.`
                : next.slice(1).some((value, index) => sequenceConflict(relationships[next[index]], relationships[value]) > 0) ? 'Order saved. Some muscle overlap remains.' : 'Order saved. Non-competing exercises separated.';
            return true;
        });
    }

    async undoExerciseOrder(day = this.state.day) {
        const cycle = this.cycleId;
        return this._commit('exercise_reorder_undo', (workout, summaries, logs) => {
            const undo = workout.orderUndo?.[day];
            if (workout.cycleId !== cycle || this.isDaySealed(day, workout) || !undo || JSON.stringify(this.getExerciseOrder(day, workout)) !== JSON.stringify(undo.after)) return false;
            if (undo.busy) {
                const movable = this.busySlots(day, workout, logs);
                if (undo.before.some((slot, i) => !movable.includes(slot) && undo.after[i] !== slot)) return false;
            }
            if (undo.before.some((slot, index) => (this.isSkipped(day,slot,workout) || workout.done[day]?.[`ex-${day}-${slot}`]) && undo.after[index] !== slot)) return false;
            workout.orders[day] = undo.before;
            delete workout.orderUndo[day];
            return true;
        });
    }

    /**
     * Fetches the core protocol and initializes the storage manager.
     */
    async init() {
        await this.storage.init();
        try {
            const response = await fetch('/src/data/core_protocol.json');
            const data = await response.json();

            // Store raw reference data for swap operations
            this.exerciseLibrary = data.exercise_library;
            this.rawWorkouts = data.workouts;

            // Build swap group lookup maps
            (data.swap_groups || []).forEach(sg => {
                this.swapGroupMap[sg.id] = sg.options;
                sg.options.forEach(exId => {
                    this.exerciseToGroup[exId] = sg.id;
                });
            });

            // Reconstruct the payload Kai.js expects
            this.protocolData = buildProtocolData(data);

            // Restore any persisted exercise swaps
            this._restoreSwaps();

            this.defaultProtocol = structuredClone(this.protocolData);
            await this._restoreWorkoutCycle();

            console.log('[WorkoutEngine] Protocol loaded');
            window.dispatchEvent(new CustomEvent('engine:ready', { detail: { state: this.state, session: this.currentSession } }));
        } catch (e) {
            console.error('[WorkoutEngine] Failed to load protocol:', e);
            this._error(e);
        }
    }

    /** Resolve snapshots from the latest transaction's swaps, not a stale window. */
    _snapshotExercises(day, workout) {
        return (this.defaultProtocol || this.protocolData)[day].exercises.map((exercise, slot) => {
            const id = workout.swaps?.[`${day}_${slot}`];
            return id ? resolveExercise({ ...this.rawWorkouts[day].exercises[slot], id }, this.exerciseLibrary) : structuredClone(exercise);
        });
    }

    /**
     * Returns the swap alternatives for a given exercise (excludes the current one).
     * @param {string} exerciseId - e.g., "PENDULUM_SQUAT"
     * @returns {{ id: string, name: string }[]} array of alternatives, or [] if none
     */
    getSwapOptions(exerciseId) {
        const groupId = this.exerciseToGroup[exerciseId];
        if (!groupId) return [];
        const options = this.swapGroupMap[groupId] || [];
        return options
            .filter(id => id !== exerciseId)
            .map(id => ({
                id,
                name: this.exerciseLibrary[id]?.name || id
            }));
    }

    /**
     * Returns the full swap group and current position for a given exercise.
     * Used by the UI to render position indicators.
     * @param {string} exerciseId
     * @returns {{ options: string[], currentIndex: number } | null}
     */
    getSwapGroupInfo(exerciseId) {
        const groupId = this.exerciseToGroup[exerciseId];
        if (!groupId) return null;
        const options = this.swapGroupMap[groupId] || [];
        return {
            options,
            currentIndex: options.indexOf(exerciseId)
        };
    }

    /**
     * Cycles through the swap group for a given exercise slot by +1 or -1, wrapping around.
     * @param {number} dayIndex
     * @param {number} exerciseSlot
     * @param {number} direction - +1 for next, -1 for previous
     */
    cycleSwap(dayIndex, exerciseSlot, direction) {
        const ex = this.protocolData[dayIndex]?.exercises[exerciseSlot];
        if (!ex) return;
        const info = this.getSwapGroupInfo(ex._exerciseId);
        if (!info || info.options.length < 2) return;
        const nextIdx = (info.currentIndex + direction + info.options.length) % info.options.length;
        this.swapExercise(dayIndex, exerciseSlot, info.options[nextIdx]);
    }


    /**
     * Swaps an exercise at a given day/slot to a new exercise from the same swap group.
     * Persists the swap to localStorage and dispatches an event.
     * @param {number} dayIndex - index into protocolData
     * @param {number} exerciseSlot - index into exercises array
     * @param {string} newExerciseId - the new exercise ID from the swap group
     */
    async swapExercise(dayIndex, exerciseSlot, newExerciseId) {
        const expectedCycle = this.cycleId;
        const slot = this.rawWorkouts?.[dayIndex]?.exercises[exerciseSlot];
        if (!slot || !this.swapGroupMap[slot.swap_group]?.includes(newExerciseId)) return false;
        return this._commit('exercise_swap', (workout) => {
            if (workout.cycleId !== expectedCycle || this.isSkipped(dayIndex,exerciseSlot,workout) || this.isDaySealed(dayIndex, workout)) return false;
            workout.swaps ||= {};
            workout.swaps[`${dayIndex}_${exerciseSlot}`] = newExerciseId;
            workout.activeDay = dayIndex;
            // A substitution is a different exercise; don't carry over its check.
            if (workout.done[dayIndex]) delete workout.done[dayIndex][`ex-${dayIndex}-${exerciseSlot}`];
            return true;
        });
    }

    /**
     * Persists the current swap configuration to localStorage.
     */
    _saveSwap(dayIndex, exerciseSlot, newExerciseId) {
        const key = 'hv3_swaps';
        const swaps = this.storage.getLightState(key) || {};
        const slotKey = `${dayIndex}_${exerciseSlot}`;
        swaps[slotKey] = newExerciseId;
        localStorage.setItem(key, JSON.stringify(swaps));
    }

    /**
     * Restores saved exercise swaps from localStorage on init.
     */
    _restoreSwaps() {
        const key = 'hv3_swaps';
        const swaps = this.storage.getLightState(key) || {};
        Object.entries(swaps).forEach(([slotKey, newExId]) => {
            const [dayIdx, exSlot] = slotKey.split('_').map(Number);
            const dayData = this.protocolData[dayIdx];
            if (!dayData || !dayData.exercises[exSlot]) return;

            const rawSlot = this.rawWorkouts[dayIdx]?.exercises[exSlot];
            if (!rawSlot) return;

            // Ignore stale swaps from an earlier protocol order or an incompatible group.
            const expectedGroup = rawSlot.swap_group;
            const allowedOptions = this.swapGroupMap[expectedGroup] || [];
            if (!this.exerciseLibrary[newExId] || !allowedOptions.includes(newExId)) return;

            const newSlot = { ...rawSlot, id: newExId };
            dayData.exercises[exSlot] = resolveExercise(newSlot, this.exerciseLibrary);
        });
        console.log(`[WorkoutEngine] Restored ${Object.keys(swaps).length} saved swaps`);
    }

    /**
     * Initializes a session payload based on the WorkoutLog schema.
     * @param {string} day_id - The ID of the workout day (e.g., "D1_Push_A")
     */
    startWorkout(day_id) {
        const session_id = `${this.cycleId}:${this.state.day}`;
        this.currentSession = {
            session_id, day_id,
            logs: Object.fromEntries(this.logs.filter(log => log.session_id === session_id).map(log => [log.exercise_id, log]))
        };
    }

    _newCycleId() {
        return `cycle-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
    }

    _scheduleContext(workout = this.state, summaries = this.summaries, logs = this.logs) {
        return { today: this.storage.getDateKey(), cycleId: workout.cycleId, activeDay: workout.activeDay,
            workout, summaries, logs, protocolData: this.protocolData };
    }

    _reconcileSchedule(workout, summaries, logs) {
        workout.schedule = reconcileSchedule(workout.schedule, this._scheduleContext(workout, summaries, logs));
        const schedule = workout.schedule;
        const cycleIndex = schedule.cycleIds.indexOf(workout.cycleId);
        const pending = schedule.entries.filter(entry => entry.kind === 'gym' && entry.status === 'planned'
            && schedule.cycleIds.indexOf(entry.cycleId) >= cycleIndex);
        const hasProgress = Object.values(workout.done || {}).some(checks => Object.values(checks).some(Boolean))
            || Object.values(workout.completedDays || {}).some(Boolean)
            || Object.values(workout.nextCycleDraft?.done || {}).some(checks => Object.values(checks).some(Boolean))
            || logs.some(log => log.session_id?.startsWith(`${workout.cycleId}:`) && log.sets?.length)
            || schedule.entries.some(entry => entry.kind === 'gym' && entry.status !== 'planned'
                && schedule.cycleIds.indexOf(entry.cycleId) >= cycleIndex);
        const previous = summaries.filter(summary => schedule.cycleIds.indexOf(summary.cycleId) >= 0
            && schedule.cycleIds.indexOf(summary.cycleId) < cycleIndex)
            .sort((a, b) => String(a.sessionId || a.completedAt).localeCompare(String(b.sessionId || b.completedAt))
                || String(a.completedAt).localeCompare(String(b.completedAt))).at(-1);
        if (workout.manualRestartCycleId !== workout.cycleId && !hasProgress && pending.length && cycleIndex >= 0) {
            const successor = previous ? (previous.day + 1) % this.protocolData.length : 0;
            if (firstScheduleDay(schedule, workout.cycleId) !== successor) {
                const oldPosition = entry => schedule.cycleOrders?.[entry.cycleId]?.indexOf(entry.day) ?? entry.day;
                const dates = pending.sort((a, b) => schedule.cycleIds.indexOf(a.cycleId) - schedule.cycleIds.indexOf(b.cycleId)
                    || oldPosition(a) - oldPosition(b)).map(entry => entry.date);
                schedule.cycleOrders ||= {};
                for (const id of schedule.cycleIds.slice(cycleIndex)) {
                    schedule.cycleOrders[id] = this.protocolData.map((_, index) => (successor + index) % this.protocolData.length);
                }
                pending.sort((a, b) => schedule.cycleIds.indexOf(a.cycleId) - schedule.cycleIds.indexOf(b.cycleId)
                    || schedule.cycleOrders[a.cycleId].indexOf(a.day) - schedule.cycleOrders[b.cycleId].indexOf(b.day));
                pending.forEach((entry, index) => { entry.date = dates[index]; });
                workout.activeDay = workout.day = successor;
                workout.schedule = reconcileSchedule(schedule, this._scheduleContext(workout, summaries, logs));
            }
        }
        let advanced = false;
        while (scheduleDaySkipped(workout.schedule, workout.cycleId, workout.activeDay)) {
            if (this._cycleComplete(workout)) {
                const draft = workout.nextCycleDraft;
                workout.cycleId = draft?.cycleId || nextScheduleCycleId(workout.schedule, workout.cycleId) || this._newCycleId();
                workout.done = draft?.done || {}; workout.completedDays = {}; workout.autoCompletedDays = {};
                workout.swaps = draft?.swaps || workout.swaps || {};
                workout.orders = draft?.orders || {}; workout.orderUndo = {};
                delete workout.nextCycleDraft;
                workout.activeDay = firstScheduleDay(workout.schedule, workout.cycleId);
            } else workout.activeDay = this._nextDay(workout, workout.activeDay);
            workout.day = workout.activeDay;
            advanced = true;
        }
        if (advanced) workout.schedule = reconcileSchedule(workout.schedule, this._scheduleContext(workout, summaries, logs));
    }

    // A preview is invalidated by training progress, date rollover or another
    // calendar edit, not by merely browsing a split or refreshing the window.
    _scheduleToken(workout = this.state, summaries = this.summaries, logs = this.logs) {
        return JSON.stringify([this.storage.getDateKey(), workout.cycleId, workout.schedule,
            workout.done, workout.completedDays, summaries.map(s => [s.id, s.sessionId, s.completedExercises]).sort((a, b) => a[0].localeCompare(b[0])),
            logs.map(log => [log.session_id, log.exercise_id, log.sets]).sort((a, b) => a[0].localeCompare(b[0]) || a[1].localeCompare(b[1]))]);
    }

    getScheduleView(since = null) {
        const context = this._scheduleContext();
        const schedule = this.state.schedule;
        if (!schedule) return { entries: [], today: context.today, officeDays: [1, 4], canUndo: false };
        const rule = schedule.officeRules?.filter(rule => rule.from <= context.today).at(-1);
        const entries = scheduleEntries(schedule, since ? { ...context, since } : context);
        const trainingToken = this._calendarTrainingToken();
        const undoFor = selection => calendarUndoFor(schedule, trainingToken, selection);
        const undoDates = Object.fromEntries([...new Set((schedule.editHistory || []).flatMap(edit => edit.scopes.filter(scope => scope.startsWith('date:')).map(scope => scope.slice(5))))].map(date => [date, undoFor({ date })]));
        const legacy = this.state.scheduleUndo;
        if (legacy?.token === this._scheduleToken() && legacy.date && (!undoDates[legacy.date] || legacy.record)) undoDates[legacy.date] = { id: null, available: true, reason: '' };
        return { entries: entries.map(entry => ({ ...entry, undo: legacy?.record && undoDates[entry.date]?.id === null ? undoDates[entry.date] : undoFor(entry) || undoDates[entry.date] || null })), undoDates,
            settingsUndo: undoFor({ scope: 'settings' }), recurrenceUndo: undoFor({ scope: 'recurrence' }),
            preferences: schedulePreferences(schedule), planning: planningSummary(schedule, context),
            averages: trainingAverages(entries, context.today), today: context.today, currentCycleId: this.cycleId, currentDay: this.state.activeDay,
            workouts: this.protocolData.map((day, index) => ({ day: index, title: day.title, nextTitle: this.protocolData[(index + 1) % this.protocolData.length].title })),
            officeDays: rule?.days || [], restExceptions: schedule.officeExceptions || [], canUndo: Boolean(this.state.scheduleUndo && this.state.scheduleUndo.token === this._scheduleToken()),
            runSuggestion: suggestedRunDate(schedule, context) };
    }

    previewSchedule(intent) {
        if (this.pending) throw new Error('Wait for the workout to finish saving.');
        const result = proposeSchedule(this.state.schedule, intent, this._scheduleContext());
        return { ...result, intent: structuredClone(intent), token: this._scheduleToken() };
    }

    _calendarTrainingToken(workout = this.state, summaries = this.summaries, logs = this.logs) {
        return JSON.stringify([workout.cycleId, workout.done, workout.completedDays, workout.nextCycleDraft,
            summaries.map(value => [value.id, value.sessionId, value.completedExercises]).sort((a, b) => a[0].localeCompare(b[0])),
            logs.map(value => [value.session_id, value.exercise_id, value.sets]).sort((a, b) => a[0].localeCompare(b[0]) || a[1].localeCompare(b[1])),
            workout.schedule?.entries.filter(entry => entry.kind !== 'gym' && entry.status === 'completed')]);
    }

    async applySchedule(preview) {
        if (!preview || this.pending) return false;
        return this._commit('schedule_changed', (workout, summaries, logs) => {
            if (preview.token !== this._scheduleToken(workout, summaries, logs)) {
                throw new Error('Your training or calendar changed. Try the edit again.');
            }
            const before = structuredClone(workout.schedule);
            const beforeWorkout = structuredClone(workout);
            delete beforeWorkout.scheduleUndo;
            // Recompute inside the durable transaction; never trust UI-owned state.
            const result = proposeSchedule(workout.schedule, preview.intent, this._scheduleContext(workout, summaries, logs));
            workout.schedule = result.schedule;
            let summary;
            if (result.removedRecord) {
                const removed = result.removedRecord;
                summaries.splice(summaries.findIndex(value => value.id === removed.id), 1);
                if (removed.cycleId === workout.cycleId) {
                    delete workout.completedDays[removed.day];
                    delete workout.autoCompletedDays[removed.day];
                }
                if (workout.lastCompletedSummaryId === removed.id) workout.lastCompletedSummaryId = null;
                if (result.correctedGym) {
                    const entry = result.correctedGym;
                    summary = { ...removed, id: entry.id, cycleId: entry.cycleId, day: entry.day, title: entry.title,
                        totalExercises: this.protocolData[entry.day].exercises.length };
                    summaries.push(summary);
                }
                if (result.restartedCycleId) {
                    workout.cycleId = result.restartedCycleId;
                    workout.done = {}; workout.completedDays = {}; workout.autoCompletedDays = {};
                    workout.orders = {}; workout.orderUndo = {};
                    workout.lastCompletedSummaryId = null;
                    workout.workoutDate = this.storage.getDateKey();
                    delete workout.nextCycleDraft;
                    workout.activeDay = workout.day = firstScheduleDay(workout.schedule, workout.cycleId);
                }
                this._reconcileSchedule(workout, summaries, logs);
            }
            if (result.recordedGym) {
                const entry = result.recordedGym;
                summary = { id: entry.id, cycleId: entry.cycleId, day: entry.day,
                    sessionId: entry.date, completedAt: `${entry.date}T12:00:00`,
                    title: entry.title, completionType: 'recorded', source: 'manual_backfill',
                    totalExercises: this.protocolData[entry.day].exercises.length, completedExercises: 0 };
                summaries.push(summary);
                if (result.restartedCycleId) {
                    workout.cycleId = result.restartedCycleId;
                    workout.done = {}; workout.completedDays = {}; workout.autoCompletedDays = {};
                    workout.orders = {}; workout.orderUndo = {};
                    workout.lastCompletedSummaryId = null;
                    workout.workoutDate = this.storage.getDateKey();
                    delete workout.nextCycleDraft;
                    workout.activeDay = workout.day = firstScheduleDay(workout.schedule, workout.cycleId);
                } else {
                    workout.completedDays[entry.day] = true;
                    delete workout.autoCompletedDays[entry.day];
                }
                if (!result.restartedCycleId && this._cycleComplete(workout)) {
                    const draft = workout.nextCycleDraft;
                    workout.cycleId = draft?.cycleId || nextScheduleCycleId(workout.schedule, workout.cycleId) || this._newCycleId();
                    workout.done = draft?.done || {}; workout.completedDays = {}; workout.autoCompletedDays = {};
                    workout.swaps = draft?.swaps || workout.swaps || {};
                    workout.orders = draft?.orders || {}; workout.orderUndo = {};
                    delete workout.nextCycleDraft;
                    workout.activeDay = workout.day = firstScheduleDay(workout.schedule, workout.cycleId);
                } else if (!result.restartedCycleId) workout.activeDay = workout.day = this._nextDay(workout, entry.day);
                this._reconcileSchedule(workout, summaries, logs);
            }
            if (result.removedGym) this._reconcileSchedule(workout, summaries, logs);
            recordCalendarEdit(workout.schedule, before, preview.intent, this._calendarTrainingToken(workout, summaries, logs), this.storage.getDateKey());
            workout.scheduleUndo = { before, date: preview.intent.date || before.entries.find(entry => entry.id === preview.intent.id)?.date,
                record: Boolean(preview.intent.performed || ['complete', 'watchRun', 'recordGym', 'correctGym', 'removeGymRecord'].includes(preview.intent.type)),
                ...(summary || result.removedGym || result.removedRecord ? { beforeWorkout, addedSummaryId: summary?.id, restoreWorkout: Boolean(result.removedGym || result.removedRecord), removedSummary: result.removedRecord } : {}), token: this._scheduleToken(workout, summaries, logs) };
            return summary || result.removedRecord ? { ...(summary ? { summary, summariesToSave: [summary], automatic: true } : {}), ...(result.removedRecord ? { deleteSummary: result.removedRecord.id } : {}) } : true;
        });
    }

    async undoSchedule(editId = null) {
        if (this.pending) return false;
        return this._commit('schedule_undo', (workout, summaries, logs) => {
            if (editId) {
                workout.schedule = undoCalendarEdit(workout.schedule, editId, this._calendarTrainingToken(workout, summaries, logs));
                this._reconcileSchedule(workout, summaries, logs);
                delete workout.scheduleUndo;
                return true;
            }
            const undo = workout.scheduleUndo;
            if (!undo || undo.token !== this._scheduleToken(workout, summaries, logs)) {
                throw new Error('Training or calendar changes prevent Undo. Move the remaining planned session instead.');
            }
            if (undo.addedSummaryId || undo.restoreWorkout) {
                if (undo.addedSummaryId) {
                    const index = summaries.findIndex(summary => summary.id === undo.addedSummaryId);
                    if (index < 0) throw new Error('The recorded workout changed. Refresh the calendar.');
                    summaries.splice(index, 1);
                }
                if (undo.removedSummary) summaries.push(structuredClone(undo.removedSummary));
                for (const key of Object.keys(workout)) delete workout[key];
                Object.assign(workout, structuredClone(undo.beforeWorkout));
            } else workout.schedule = undo.before;
            delete workout.scheduleUndo;
            return undo.addedSummaryId || undo.removedSummary ? { ...(undo.addedSummaryId ? { deleteSummary: undo.addedSummaryId } : {}), ...(undo.removedSummary ? { summariesToSave: [undo.removedSummary] } : {}) } : true;
        });
    }

    _normalize(saved, summaries = []) {
        const count = this.protocolData.length;
        const workout = saved ? structuredClone(saved) : {
            cycleId: this._newCycleId(), day: 0, activeDay: 0, done: {}, completedDays: {}, lastCompletedSummaryId: null
        };
        workout.done ||= {};
        workout.completedDays ||= {};
        workout.day = Number.isInteger(workout.day) && workout.day >= 0 && workout.day < count ? workout.day : 0;
        workout.activeDay ??= workout.day;
        if (workout.completedDays[workout.activeDay] && !workout.autoCompletedDays?.[workout.activeDay]) {
            workout.activeDay = this._nextDay(workout, workout.activeDay);
        }
        if (!Object.hasOwn(workout, 'lastCompletedSummaryId')) {
            workout.lastCompletedSummaryId = summaries.filter(s => s.cycleId === workout.cycleId).sort((a,b) => b.completedAt.localeCompare(a.completedAt))[0]?.id || null;
        }
        if (!Array.isArray(workout.legacyDates)) {
            const represented = new Set(summaries.map(s => s.sessionId));
            workout.legacyDates = (this.storage.getLightState('hv3_completed_sessions') || []).filter(d => !represented.has(d));
        }
        workout.workoutDate ??= saved ? '' : this.storage.getDateKey();
        workout.autoCompletedDays ||= {};
        return workout;
    }

    isDaySealed(day = this.state.day, workout = this.state) {
        return Boolean(workout.completedDays[day] && (!workout.autoCompletedDays?.[day] || workout.workoutDate !== this.storage.getDateKey()));
    }

    _reconcileCompletion(workout, summaries) {
        const today = this.storage.getDateKey();
        const day = workout.activeDay;
        const total = this.protocolData[day].exercises.length;
        const checked = Array.from({ length: total }, (_, i) => workout.done[day]?.[`ex-${day}-${i}`]).filter(Boolean).length;
        let changes = {};
        if (!this.isDaySealed(day, workout) || workout.workoutDate === '') {
            const id = `${workout.cycleId}:${day}`;
            const index = summaries.findIndex(s => s.id === id);
            if (total > 0 && checked >= Math.ceil(total / 2)) {
                const exercises = this._snapshotExercises(day, workout);
                const summary = {
                    ...(summaries[index] || {}), id, cycleId: workout.cycleId, day, completionType: 'counted',
                    sessionId: workout.workoutDate || today, completedAt: summaries[index]?.completedAt || new Date().toISOString(),
                    title: this.protocolData[day].title, subtitle: this.protocolData[day].subtitle,
                    exercises, totalExercises: total, completedExercises: checked,
                    skippedSlots: exercises.flatMap((_,i) => workout.skipped?.[`${workout.cycleId}:${day}`]?.[i] === (workout.workoutDate || today) ? [i] : []),
                    done: structuredClone(workout.done), swaps: structuredClone(workout.swaps || {}),
                    orders: structuredClone(workout.orders || {}), order: this.getExerciseOrder(day, workout),
                    completedDaysBefore: summaries[index]?.completedDaysBefore || { ...workout.completedDays }
                };
                const previous = summaries[index];
                const changed = !workout.autoCompletedDays[day] || !previous || previous.completedExercises !== checked || JSON.stringify(previous.skippedSlots || []) !== JSON.stringify(summary.skippedSlots) || JSON.stringify(previous.done) !== JSON.stringify(summary.done) || JSON.stringify(previous.exercises) !== JSON.stringify(exercises) || JSON.stringify(previous.order) !== JSON.stringify(summary.order);
                if (index < 0) summaries.push(summary); else summaries[index] = summary;
                workout.completedDays[day] = true;
                workout.autoCompletedDays[day] = true;
                workout.lastCompletedSummaryId = id;
                if (changed) changes = { summary, changed: true, automatic: true };
            } else if (workout.autoCompletedDays[day]) {
                delete workout.completedDays[day];
                delete workout.autoCompletedDays[day];
                if (index >= 0) summaries.splice(index, 1);
                if (workout.lastCompletedSummaryId === id) workout.lastCompletedSummaryId = null;
                changes = { deleteSummary: id, changed: true };
            }
        }
        if (workout.workoutDate !== today) {
            workout.skipped = {};
            const last = summaries.find(s => s.id === workout.lastCompletedSummaryId);
            if (workout.completedDays[day] || (last && last.sessionId !== today)) {
                if (this._cycleComplete(workout)) {
                    workout.cycleId = nextScheduleCycleId(workout.schedule, workout.cycleId) || this._newCycleId();
                    workout.done = {};
                    workout.orders = {}; workout.orderUndo = {};
                    workout.completedDays = {};
                    workout.autoCompletedDays = {};
                    workout.activeDay = firstScheduleDay(workout.schedule, workout.cycleId);
                } else if (workout.completedDays[day]) workout.activeDay = this._nextDay(workout, day);
                workout.day = workout.activeDay;
                changes.changed = true;
            }
            workout.autoCompletedDays = {};
            workout.workoutDate = today;
        }
        return changes;
    }

    _cycleComplete(workout) {
        return this.protocolData.every((_, day) => workout.completedDays[day] || scheduleDaySkipped(workout.schedule, workout.cycleId, day));
    }

    _nextDay(workout, from) {
        for (let offset = 1; offset <= this.protocolData.length; offset++) {
            const day = (from + offset) % this.protocolData.length;
            if (!workout.completedDays[day] && !scheduleDaySkipped(workout.schedule, workout.cycleId, day)) return day;
        }
        return 0;
    }

    _adopt(workout, summaries, logs = this.logs) {
        this.cycleId = workout.cycleId;
        this.lastCompletedSummaryId = workout.lastCompletedSummaryId;
        this.state = workout;
        this.summaries = summaries;
        this.logs = logs;
        if (this.defaultProtocol) {
            this.protocolData = structuredClone(this.defaultProtocol);
            for (const [key, id] of Object.entries(workout.swaps || {})) {
                const [day, slot] = key.split('_').map(Number);
                const raw = this.rawWorkouts?.[day]?.exercises[slot];
                if (raw && this.swapGroupMap[raw.swap_group]?.includes(id)) this.protocolData[day].exercises[slot] = resolveExercise({ ...raw, id }, this.exerciseLibrary);
            }
            for (const summary of summaries) {
                if (summary.cycleId === workout.cycleId && workout.completedDays[summary.day] && summary.exercises) {
                    this.protocolData[summary.day].exercises = structuredClone(summary.exercises);
                }
            }
        }
        this.storage.rebuildCompletionViews(summaries, workout.legacyDates);
        this.startWorkout(this.protocolData[workout.day].id);
    }

    _emit(type) {
        window.dispatchEvent(new CustomEvent('engine:state_updated', { detail: { type, state: this.state, session: this.currentSession } }));
        window.dispatchEvent(new CustomEvent('workoutStateUpdated', { detail: {
            title: this.protocolData[this.state.activeDay]?.title,
            logsText: this.logs.map(l => `${l.exercise_id}: ${l.sets.map(s => `${s.weight_kg}kg × ${s.reps}`).join(', ')}`).join('; ')
        } }));
    }

    _error(error) {
        window.dispatchEvent(new CustomEvent('engine:error', { detail: { message: error.message || 'Could not save. Please try again.' } }));
    }

    async _restoreWorkoutCycle() {
        const result = await this.storage.mutateWorkout((saved, summaries, logs) => {
            const workout = this._normalize(saved, summaries);
            const changes = this._reconcileCompletion(workout, summaries);
            this._reconcileSchedule(workout, summaries, logs);
            return { workout, summaries, logs, ...changes };
        });
        this._adopt(result.workout, result.summaries, result.logs);
    }

    async refresh() {
        if (!this.protocolData || this.pending) return;
        return this._commit('refresh', () => false);
    }

    _commit(type, change) {
        const operation = async () => {
            try {
                const result = await this.storage.mutateWorkout((saved, summaries, logs) => {
                    const workout = this._normalize(saved, summaries);
                    const restored = this._reconcileCompletion(workout, summaries);
                    this._reconcileSchedule(workout, summaries, logs);
                    const changeResult = change(workout, summaries, logs);
                    const changes = typeof changeResult === 'object' && changeResult !== null ? changeResult : {};
                    const reconciled = this._reconcileCompletion(workout, summaries);
                    this._reconcileSchedule(workout, summaries, logs);
                    if (type === 'cycle_restarted' && workout.schedule.planningConflict) {
                        throw new Error(workout.schedule.planningConflict);
                    }
                    return { workout, summaries, logs, changed: Boolean(changeResult), ...restored, ...changes, ...reconciled };
                });
                this._adopt(result.workout, result.summaries, result.logs);
                if (result.summary && !result.automatic) {
                    window.dispatchEvent(new CustomEvent('workout:finished', { detail: { session: result.summary, state: this.state, cycleCompleted: result.cycleCompleted } }));
                }
                this._emit(type);
                if (result.changed) this.channel?.postMessage({ revision: result.workout.revision });
                return result.changed;
            } catch (error) {
                this._error(error);
                return false;
            }
        };
        this._operations = this._operations.then(operation, operation);
        return this._operations;
    }

    async setDay(day) {
        if (!Number.isInteger(day) || !this.protocolData[day] || this.pending) return false;
        return this._commit('day_change', workout => { workout.day = day; return true; });
    }

    async continueWorkout() { return this.setDay(this.state.activeDay); }

    async toggleComplete(id, day) {
        if (this.pending) return false;
        const cycle = this.cycleId;
        return this._commit('exercise_complete', workout => {
            if (workout.cycleId !== cycle || this.isDaySealed(day, workout) || !this.protocolData[day]?.exercises.some((_,i) => id === `ex-${day}-${i}`)) return false;
            if (this.isSkipped(day, Number(id.split('-').at(-1)), workout)) return false;
            workout.done[day] ||= {};
            workout.done[day][id] = !workout.done[day][id];
            workout.activeDay = day;
            return true;
        });
    }

    async toggleAll(day, isDone, exercises) {
        if (this.pending) return false;
        const cycle = this.cycleId;
        return this._commit('exercise_complete', workout => {
            if (workout.cycleId !== cycle || this.isDaySealed(day, workout)) return false;
            workout.done[day] = Object.fromEntries(exercises.map((_, i) => [`ex-${day}-${i}`, isDone && !this.isSkipped(day,i,workout)]));
            workout.activeDay = day;
            return true;
        });
    }

    async resetDayLogs(day) {
        if (this.pending) return false;
        const cycle = this.cycleId;
        return this._commit('readiness_shift', workout => {
            if (workout.cycleId !== cycle || this.isDaySealed(day, workout)) return false;
            workout.done[day] = {};
            if (workout.skipped) delete workout.skipped[`${cycle}:${day}`];
            if (workout.orders) delete workout.orders[day];
            if (workout.orderUndo) delete workout.orderUndo[day];
            workout.activeDay = day;
            return true;
        });
    }

    async restartCycle(expectedCycle = this.cycleId) {
        if (this.pending || !expectedCycle) return false;
        this.pending = true;
        try {
            return await this._commit('cycle_restarted', (workout, summaries, logs) => {
                if (workout.cycleId !== expectedCycle) throw new Error('The active cycle changed. Open the restart confirmation again.');
                const { schedule, cycleId } = restartGymSchedule(workout.schedule, this._scheduleContext(workout, summaries, logs));
                Object.assign(workout, {
                    schedule, cycleId, manualRestartCycleId: cycleId, day: 0, activeDay: 0,
                    done: {}, completedDays: {}, autoCompletedDays: {}, orderUndo: {},
                    lastCompletedSummaryId: null, workoutDate: this.storage.getDateKey()
                });
                delete workout.nextCycleDraft;
                delete workout.scheduleUndo;
                return true;
            });
        } finally {
            this.pending = false;
            this._emit('saved');
        }
    }

    getCompletionSummary(day = this.state.day) {
        const total = this.protocolData?.[day]?.exercises.length || 0;
        const completed = Array.from({length:total}, (_,i) => this.state.done[day]?.[`ex-${day}-${i}`]).filter(Boolean).length;
        return { total, completed, required: Math.ceil(total / 2), eligible: total > 0, isFinished: this.isDayCompleted(day) };
    }

    isDayCompleted(day = this.state.day) { return Boolean(this.state.completedDays?.[day]); }
    getLastCompletion() { return this.summaries.find(s => s.id === this.lastCompletedSummaryId) || null; }
    canUndoLastCompletion() { return Boolean(this.getLastCompletion()); }
    getDaySummary(day = this.state.day) { return this.summaries.find(s => s.cycleId === this.cycleId && s.day === day) || null; }

    getSessionStatus(day = this.state.day, cycleId = this.cycleId) {
        const summary = this.summaries.find(s => s.cycleId === cycleId && s.day === day);
        if (summary?.completionType === 'finished') return 'Finished';
        if (summary?.completionType === 'counted' || (cycleId === this.cycleId && this.state.autoCompletedDays?.[day])) {
            return cycleId === this.cycleId && !this.isDaySealed(day)
                ? 'Counted toward training · Still editable today' : 'Counted toward training';
        }
        if (summary) return 'Recorded';
        const started = cycleId === this.cycleId && (Object.values(this.state.done[day] || {}).some(Boolean)
            || this.logs.some(log => log.session_id === `${cycleId}:${day}` && log.sets.length));
        return started ? 'In progress' : 'Planned';
    }

    async finishSession() {
        if (this.pending) return false;
        const cycle = this.cycleId, day = this.state.day;
        this.pending = true;
        this._emit('saving');
        try {
            return await this._commit('workout_finished', (workout, summaries) => {
                if (workout.cycleId !== cycle || this.isDaySealed(day, workout)) return false;
                // Resolve the current persisted substitutions, not this window's stale view.
                const exercises = this._snapshotExercises(day, workout);
                const skippedSlots = exercises.flatMap((_,i) => this.isSkipped(day,i,workout) ? [i] : []);
                if (skippedSlots.length === exercises.length) return false;
                workout.done[day] = Object.fromEntries(exercises.map((_, i) => [`ex-${day}-${i}`, !skippedSlots.includes(i)]));
                const summary = {
                    id: `${cycle}:${day}`, cycleId: cycle, day, completionType: 'finished',
                    sessionId: this.storage.getDateKey(), completedAt: new Date().toISOString(),
                    title: this.protocolData[day].title, subtitle: this.protocolData[day].subtitle,
                    exercises, totalExercises: exercises.length,
                    completedExercises: exercises.length - skippedSlots.length, skippedSlots,
                    done: structuredClone(workout.done), swaps: structuredClone(workout.swaps || {}),
                    orders: structuredClone(workout.orders || {}), order: this.getExerciseOrder(day, workout),
                    completedDaysBefore: Object.fromEntries(Object.entries(workout.completedDays).filter(([key]) => Number(key) !== day))
                };
                delete workout.autoCompletedDays[day];
                workout.completedDays[day] = true;
                const cycleCompleted = this._cycleComplete(workout);
                if (cycleCompleted) {
                    const draft = workout.nextCycleDraft;
                    summary.nextCycleId = draft?.cycleId || nextScheduleCycleId(workout.schedule, workout.cycleId) || this._newCycleId();
                    workout.cycleId = summary.nextCycleId;
                    workout.done = draft?.done || {};
                    workout.swaps = draft?.swaps || workout.swaps || {};
                    workout.orders = draft?.orders || {}; workout.orderUndo = {};
                    workout.completedDays = {};
                    workout.autoCompletedDays = {};
                    delete workout.nextCycleDraft;
                    workout.activeDay = workout.day = firstScheduleDay(workout.schedule, workout.cycleId);
                } else {
                    // Keep the saved day visible so its sole bottom action can become Undo.
                    // The next unfinished day remains ready in the background.
                    workout.activeDay = this._nextDay(workout, day);
                    workout.day = day;
                }
                workout.lastCompletedSummaryId = summary.id;
                const existing = summaries.findIndex(s => s.id === summary.id);
                if (existing < 0) summaries.push(summary); else summaries[existing] = summary;
                return { summary, cycleCompleted, automatic: false };
            });
        } finally { this.pending = false; this._emit('saved'); }
    }

    async reopenLastDay() {
        if (this.pending || !this.canUndoLastCompletion()) return false;
        const target = this.lastCompletedSummaryId;
        this.pending = true;
        this._emit('saving');
        try {
            return await this._commit('day_reopened', (workout, summaries) => {
                const index = summaries.findIndex(s => s.id === target);
                if (index < 0 || workout.lastCompletedSummaryId !== target) return false;
                const summary = summaries[index];
                if (summary.cycleId !== workout.cycleId) {
                    workout.nextCycleDraft = { cycleId: workout.cycleId, done: workout.done, swaps: workout.swaps || {}, orders: workout.orders || {} };
                    workout.cycleId = summary.cycleId;
                    workout.done = structuredClone(summary.done || {});
                    workout.swaps = structuredClone(summary.swaps || {});
                    workout.orders = structuredClone(summary.orders || {}); workout.orderUndo = {};
                    workout.completedDays = { ...summary.completedDaysBefore };
                } else delete workout.completedDays[summary.day];
                // Undo returns this day's checklist to a clean 0/total state. Logged
                // sets and checks on later days remain durable and untouched.
                delete workout.autoCompletedDays[summary.day];
                workout.done[summary.day] = {};
                workout.day = workout.activeDay = summary.day;
                workout.lastCompletedSummaryId = null;
                summaries.splice(index, 1);
                return { deleteSummary: target };
            });
        } finally { this.pending = false; this._emit('saved'); }
    }

    async logExercise(name, weight, reps, rpe = null, type = 'work') {
        const exercise = this.protocolData[this.state.day].exercises.find(ex => ex.name === name);
        if (!exercise) return false;
        return this.logSet(exercise._exerciseId, Number(weight), Number(reps), rpe, type);
    }

    async logSet(exerciseId, weight, reps, rpe = null, type = 'work') {
        if (this.pending) return false;
        if (!Number.isFinite(weight) || weight < 0 || weight > 2000 || !Number.isInteger(reps) || reps < 1 || reps > 1000 || (rpe !== null && (!Number.isFinite(rpe) || rpe < 0 || rpe > 10))) {
            this._error(new Error('Enter a valid load and a whole number of reps.'));
            return false;
        }
        if (!Object.hasOwn(setTypes, type)) return false;
        const cycle = this.cycleId, day = this.state.day;
        let savedLog;
        const success = await this._commit('set_saved', (workout, summaries, logs) => {
            if (workout.cycleId !== cycle || this.isDaySealed(day, workout)) return false;
            const slot = this.protocolData[day].exercises.findIndex(ex => ex._exerciseId === exerciseId);
            if (slot < 0 || this.isSkipped(day,slot,workout) || (workout.swaps?.[`${day}_${slot}`] && workout.swaps[`${day}_${slot}`] !== exerciseId)) return false;
            const sessionId = `${cycle}:${day}`;
            savedLog = logs.find(l => l.session_id === sessionId && l.exercise_id === exerciseId) || {
                session_id: sessionId, workout_id: sessionId, day_id: this.protocolData[day].id,
                exercise_id: exerciseId, sets: [], sync_status: 'pending'
            };
            savedLog.sets.push({ set_type: type, set_number: savedLog.sets.length + 1, weight_kg: weight, reps, rpe, rpe_source: rpe === null ? 'unreported' : 'reported', timestamp: new Date().toISOString() });
            savedLog.sync_status = 'pending';
            if (!logs.includes(savedLog)) logs.push(savedLog);
            workout.activeDay = day;
            return { log: savedLog };
        });
        if (success) {
            window.dispatchEvent(new CustomEvent('set:logged', { detail: { exerciseId, exerciseName: this.exerciseLibrary?.[exerciseId]?.name || exerciseId, weight, reps } }));
            window.dispatchEvent(new CustomEvent('workout:sync_queued', { detail: [savedLog] }));
        }
        return success;
    }

    getExerciseLogs(exerciseId) { return this.currentSession.logs[exerciseId]?.sets || []; }

    async editSet(exerciseId, setNumber, weight, reps, expectedSet, sessionId, type = expectedSet?.set_type) {
        if (type !== undefined && !Object.hasOwn(setTypes, type)) return false;
        if (this.pending) return false;
        if (!Number.isFinite(weight) || weight < 0 || weight > 2000 || !Number.isInteger(reps) || reps < 1 || reps > 1000) {
            this._error(new Error('Enter a valid load and a whole number of reps.'));
            return false;
        }
        const day = this.state.day;
        let savedLog;
        const success = await this._commit('set_corrected', (workout, summaries, logs) => {
            if (`${workout.cycleId}:${day}` !== sessionId || this.isDaySealed(day, workout)) {
                throw new Error('This session is no longer editable. Reopen the workout before editing.');
            }
            savedLog = logs.find(log => log.session_id === sessionId && log.exercise_id === exerciseId);
            const set = savedLog?.sets.find(item => item.set_number === setNumber);
            if (!set || JSON.stringify(set) !== JSON.stringify(expectedSet)) {
                throw new Error('This set changed in another view. Cancel and open Edit again to use the latest values.');
            }
            set.weight_kg = weight;
            set.reps = reps;
            if (type !== undefined) set.set_type = type;
            savedLog.sync_status = 'pending';
            return { log: savedLog };
        });
        if (success) window.dispatchEvent(new CustomEvent('workout:sync_queued', { detail: [savedLog] }));
        return success;
    }

    getPreviousLog(exerciseId, preferSplit = false) {
        const history = this.logs.filter(l => l.exercise_id === exerciseId && l.session_id !== this.currentSession.session_id && l.sets.length)
            .sort((a,b) => b.sets.at(-1).timestamp.localeCompare(a.sets.at(-1).timestamp));
        const matched = preferSplit && history.find(log => log.day_id === this.currentSession.day_id);
        return matched || history[0] || null;
    }

    async exportHistory() {
        return this.storage.exportSnapshot();
    }
}
