import { progression, recoveryCheck, targetFor } from './Progression.js';
import { isWorking, setTypes } from './SetRecord.js';
import { importWatchSets, matchWatchSets, validWatchSets } from './GarminSets.js';
/**
 * WorkoutEngine.js
 *
 * The Single Source of Truth for Hypertrophy Protocol.
 * Acts as the State Machine containing no UI rendering logic.
 */
import { StorageManager } from './StorageManager.js';
import { buildProtocolData, resolveExercise, preserveLateralDefaults, preserveLateralSnapshot } from './ProtocolData.js';
import { trainingAverages } from './TrainingStats.js';
import { recordCalendarEdit, calendarUndoFor, undoCalendarEdit } from './CalendarEdits.js';
import { arrangeExercises, sequenceConflict } from './ExerciseOrder.js';
import {
    dateKey, validatePreferences, firstScheduleDay, nextScheduleCycleId, planningSummary, proposeSchedule, reconcileSchedule,
    restartGymSchedule, scheduleDaySkipped, scheduleEntries, schedulePreferences, suggestedRunDate
} from './TrainingSchedule.js';

const GARMIN_LINKS_KEY = 'hv3_garmin_workout_links';
export const HISTORY_FILE_LIMIT = 10_000_000;

function selectedExercise(workout, day, slot) {
    const key = `${day}_${slot}`;
    return workout.sessionSwaps?.[key] ?? workout.swaps?.[key];
}

function watchRows(workout, activity) {
    const pending = workout.garminPending?.[activity.id];
    return pending?.started === activity.started ? pending.sets : activity.sets;
}

// Before the watch importer stored substitutions, the only copy of a swap
// was its resolved exercise in the completed snapshot. Trust that ID only
// when it belongs to the original slot's group.
function recoverWatchSwaps(engine, summary) {
    if (summary.source !== 'garmin' || summary.swaps || summary.sessionSwaps) return;
    summary.exercises.forEach((ex, slot) => {
        const raw = engine.rawWorkouts[summary.day].exercises[slot];
        if (ex._exerciseId !== raw.id && engine.swapGroupMap[raw.swap_group]?.includes(ex._exerciseId))
            (summary.sessionSwaps ||= {})[summary.day+'_'+slot] = ex._exerciseId;
    });
}

// Keep the stored field order stable so existing Undo tokens remain valid.
function historyForToken(summaries, logs) {
    return [
        summaries.map(s => [s.id, s.sessionId, s.completedExercises, ...(s.watchStrength ? [s.watchStrength] : [])])
            .sort((a, b) => a[0].localeCompare(b[0])),
        logs.map(log => [log.session_id, log.exercise_id, log.sets])
            .sort((a, b) => a[0].localeCompare(b[0]) || a[1].localeCompare(b[1]))
    ];
}

// History Undo predates card IDs. Resolve its owner from the existing snapshot
// without migrating saved calendars or attaching a deletion to a sibling card.
function ownsHistoryUndo(entry, undo) {
    if (entry.status !== 'completed') return false;
    if (undo.addedSummaryId) return entry.id === undo.addedSummaryId;
    if (!undo.before || undo.removedSummary || entry.kind === 'gym') return false;
    const before = undo.before.entries.find(e => e.id === entry.id);
    return !before || ['status', 'date', 'kind', 'extraRun', 'runOnly', 'watchRun'].some(key => before[key] !== entry[key]);
}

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
        this.pending = false;
        this._operations = Promise.resolve();
        this.summaries = [];
        this.logs = [];
        this.garminActivities = [];
        window.addEventListener('garminReadinessUpdated', ({detail}) => {
            const score = detail?.readiness_score;
            const wasLow = Number.isFinite(this.readiness) && this.readiness<40;
            this.readiness = Number.isFinite(score) ? score : null;
            if (this.protocolData && wasLow !== (this.readiness!==null && this.readiness<40)) this._emit('readiness_changed');
        });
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
        this._includePendingRecordings();
        window.dispatchEvent(new Event('garmin:activities_updated'));
    }

    // A restored backup has no relay connection or localStorage listing.
    // Pending recordings still need an identity for offline review.
    _includePendingRecordings() {
        for (const [id, {started}] of Object.entries(this.state.garminPending || {})) {
            if (!this.garminActivities.some(a => a.kind === 'strength' && a.id === id))
                this.garminActivities.push({kind:'strength', id, started});
        }
    }

    get garminWorkoutLinks() {
        return this.storage.getLightState(GARMIN_LINKS_KEY) || {};
    }

    getGarminWorkoutMatches(entries, summaries = this.summaries || []) {
        const links = this.garminWorkoutLinks;
        const matches = new Map();
        const strength = this.garminActivities.filter(activity => activity.kind === 'strength');
        const workouts = entries.filter(entry => entry.kind === 'gym');
        const claimed = new Set([...Object.values(links), ...summaries.filter(s => s.watchStrength).map(s => s.id)]);
        for (const activity of strength) {
            if (!/^\d+$/.test(activity.id || '')) continue;
            const date = activity.started.slice(0, 10);
            const override = links[activity.id];
            if (override === null) continue;
            if (!override && (activity.conflict || this.state?.garminPending?.[activity.id]?.conflict)) continue;
            const recorded = summaries.find(s => s.watchStrength === activity.id && s.sessionId === date);
            if (recorded) {
                matches.set(activity.id, recorded.id);
                continue;
            }
            if (override && !override.startsWith('split:')) {
                if (workouts.some(entry => entry.id === override && entry.date === date)) matches.set(activity.id, override);
                continue;
            }
            if (!override && strength.filter(recording => recording.started.slice(0, 10) === date).length !== 1) continue;
            const namedDay = override ? Number(override.slice(6)) : (this.protocolData || []).findIndex(day => day.title === activity.split);
            if (!this.protocolData?.[namedDay]) continue;
            const sameDay = workouts.filter(entry => entry.date === date && entry.day === namedDay);
            const actuals = sameDay.filter(entry => ['started', 'completed'].includes(entry.status));
            const candidates = actuals.length ? actuals : sameDay;
            if (candidates.length === 1 && !claimed.has(candidates[0].id)) {
                matches.set(activity.id, candidates[0].id);
            } else if (!sameDay.length) {
                matches.set(activity.id, `split:${namedDay}`);
            }
        }
        return matches;
    }

    async linkGarminWorkout(activityId, workoutId) {
        const activity = this.garminActivities.find(item => item.id === activityId && item.kind === 'strength');
        if (!activity || !/^\d+$/.test(activityId)) throw new Error('Refresh your Garmin activities and try again.');
        const links = this.garminWorkoutLinks;
        const recorded = this.summaries.find(s=>s.watchStrength===activityId);
        if (recorded && workoutId && workoutId!==recorded.id && workoutId!=='split:'+recorded.day) {
            throw new Error('This recording already belongs to a saved workout. Its sets cannot be moved.');
        }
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
            if (Object.entries(links).some(([id, linkedWorkout]) => id !== activityId && linkedWorkout === workoutId)
                || this.summaries.some(s => s.id === workoutId && s.watchStrength && s.watchStrength !== activityId)) {
                throw new Error('That workout already has a Garmin recording.');
            }
            links[activityId] = workoutId;
        } else {
            links[activityId] = null;
        }
        if (!this.storage.setLightState(GARMIN_LINKS_KEY, links)) throw new Error('Could not save your Garmin link.');
        if (workoutId) await this.reconcileGarminStrength([activity]);
        window.dispatchEvent(new Event('garmin:activities_updated'));
        if (workoutId && this.state.garminPending?.[activityId]) {
            throw new Error('The sets are still awaiting a match. Review the date and any in-progress workout in Calendar.');
        }
    }

    // A check-only draft may have inherited the date it was restored.
    // Earlier recordings are choices for review, never automatic matches.
    garminChecklistMatches(draft, workout = this.state, summaries = this.summaries) {
        const entries = workout.schedule.entries;
        const entry = entries.find(e => e.id === draft.id && e.date === draft.date);
        if (!entry || entry.kind !== 'gym' || entry.cycleId !== workout.cycleId ||
            entry.status !== 'started' || entry.archivedByRestart || Object.values(this.garminWorkoutLinks).includes(entry.id)) return [];
        const matches = this.getGarminWorkoutMatches(entries, summaries);
        if ([...matches.values()].includes(entry.id)) return [];
        return this.garminActivities.filter(activity => {
            if (activity.kind !== 'strength' || matches.get(activity.id) !== `split:${entry.day}`) return false;
            const date = activity.started.slice(0, 10);
            return date < entry.date && date <= this.storage.getDateKey() &&
                !summaries.some(s => s.watchStrength === activity.id || (s.day === entry.day && s.sessionId >= date));
        });
    }

    confirmGarminChecklist(draft, recording) {
        return this._commit('garmin_strength_reconciled', (workout, summaries, logs) => {
            const activity = this.garminChecklistMatches(draft, workout, summaries)
                .find(a => a.id === recording.id && a.started === recording.started);
            if (!activity) throw new Error('The workout or recording changed. Review the dates again.');
            const entry = workout.schedule.entries.find(e => e.id === draft.id);
            if (entry.missedDate >= activity.started.slice(0, 10)) delete entry.missedDate;
            return this._recordGarminStrength(workout, summaries, logs, entry, activity);
        });
    }

    _sealGarminDay(workout, day) {
        workout.completedDays[day] = true;
        delete workout.autoCompletedDays[day];
        if (this._cycleComplete(workout)) this._advanceCycle(workout);
        else if (workout.activeDay === day) workout.activeDay = workout.day = this._nextDay(workout, day);
    }

    // A carried checklist can have a different date from its actual sets.
    // Never infer identity from split order or a later completion alone.
    _strengthTarget(activity, matches, workout, summaries, logs) {
        const target = matches.get(activity.id);
        const links = this.garminWorkoutLinks;
        const linked = links[activity.id];
        const date = activity.started.slice(0, 10);
        const onDate = s => Number.isFinite(Date.parse(s.timestamp)) && this.storage.getDateKey(new Date(s.timestamp)) === date;
        // A saved occurrence link survives a shifted checklist date. A split
        // selection alone cannot identify which cycle the user meant.
        if (!target && linked && !linked.startsWith('split:') && /^\d+$/.test(activity.id)
            && workout.schedule.entries.some(e => e.id === linked && e.kind === 'gym' &&
                e.cycleId === workout.cycleId && e.status === 'started' && !e.archivedByRestart)
            && !logs.some(l => l.session_id === linked && !l.sets.every(onDate))
            && !summaries.some(s => s.sessionId === date)
            && Object.values(links).filter(id => id === linked).length === 1
            && ![...matches.values()].includes(linked)) return linked;
        if (!target?.startsWith('split:')) return target;
        const entry = workout.schedule.entries.find(e => e.kind === 'gym' && e.cycleId === workout.cycleId
            && e.status === 'started' && !e.archivedByRestart && target === `split:${e.day}`);
        if (!entry || [...matches.values()].includes(entry.id) || Object.values(links).includes(entry.id)) return target;
        const sets = logs.filter(l => l.session_id === entry.id).flatMap(l => l.sets);
        if (!sets.length || !sets.every(onDate)
            || summaries.some(s => s.day === entry.day && s.sessionId >= date)
            || this.garminActivities.filter(a => a.kind === 'strength' && a.started.slice(0, 10) === date).length !== 1) return target;
        return entry.id;
    }

    hasGarminDetails(activity) {
        return this.summaries.some(s=>s.watchStrength===activity.id && s.watchSetCount!=null) ||
            this.state.garminPending?.[activity.id]?.started===activity.started;
    }

    matchWatchSets(expected, choices) {
        return this._commit('garmin_strength_reconciled', (workout,summaries,logs) => {
            const summary = summaries.find(s => s.id === expected.id && s.watchStrength === expected.watchStrength);
            if (!summary?.watchReview || JSON.stringify(summary.watchReview) !== JSON.stringify(expected.watchReview)) return false;
            return matchWatchSets(this,workout,summary,logs,choices);
        });
    }

    _garminResults(workout, summary, logs, activity) {
        const pending = workout.garminPending?.[activity.id];
        const rows = watchRows(workout, activity);
        const result = {summary, automatic:true};
        if (summary.watchSetCount!=null || !validWatchSets(rows)) return result;
        const day=summary.day, current=summary.cycleId===workout.cycleId;
        summary.exercises ||= this._snapshotExercises(day, current ? workout : {});
        summary.order ||= this.getExerciseOrder(day, current ? workout : {});
        recoverWatchSwaps(this,summary);
        result.logsToSave=importWatchSets(this,workout,summary,logs,rows,activity.started);
        if (pending) {
            delete workout.garminPending[activity.id];
            if (!Object.keys(workout.garminPending).length) delete workout.garminPending;
        }
        return result;
    }

    async reconcileGarminStrength(activities = this.garminActivities, { startedOnly = false } = {}) {
        if (!this.state.schedule) return;
        const started = entry => entry?.status === 'started' && !entry.archivedByRestart;
        const initial = this.state.schedule.entries;
        const matches = this.getGarminWorkoutMatches(initial);
        // Resolve an exact match to an active phone session first. Until it
        // is sealed, an older recording of that split could be the same visit.
        const active = new Set(initial.filter(started).map(e => e.id));
        const priority = a => active.has(matches.get(a.id)) ? 0 : 1;
        const strength = activities.filter(a => a.kind === 'strength')
            .sort((a, b) => priority(a) - priority(b) || a.started.localeCompare(b.started));
        for (const activity of strength) {
            const recorded = this.summaries.find(s=>s.watchStrength===activity.id);
            if (recorded && (recorded.watchSetCount!=null || !validWatchSets(watchRows(this.state,activity)))) continue;
            const entries = this.state.schedule.entries;
            const target = this._strengthTarget(activity, startedOnly ? matches : this.getGarminWorkoutMatches(entries), this.state, this.summaries, this.logs);
            if (!target || (startedOnly && !entries.some(e => e.id === target && started(e)))) continue;
            await this._commit('garmin_strength_reconciled', (workout, summaries, logs) => {
                const date = activity.started.slice(0, 10);
                if (date > this.storage.getDateKey()) return false;
                if (workout.garminPending?.[activity.id]?.conflict && !this.garminWorkoutLinks[activity.id]) return false;
                const entries = workout.schedule.entries;
                const match = this._strengthTarget(activity, this.getGarminWorkoutMatches(entries, summaries), workout, summaries, logs);
                if (!match) return false;
                const recorded = summaries.find(s=>s.watchStrength===activity.id);
                if (recorded) {
                    if (recorded.id!==match || recorded.sessionId!==date || recorded.watchSetCount!=null) return false;
                    return this._garminResults(workout,recorded,logs,activity);
                }
                let entry = entries.find(e => e.id === match);
                if (startedOnly && (match !== target || !started(entry))) return false;
                let restart;
                if (match.startsWith('split:')) {
                    const day=Number(match.slice(6));
                    const gyms=entries.filter(e=>e.kind==='gym');
                    const startedElsewhere=gyms.some(e=>started(e) && e.day===day);
                    if (startedElsewhere) return false;
                    const explicit = this.garminWorkoutLinks[activity.id] === match;
                    const sameDate = gyms.some(e=>e.status!=='planned' && e.date===date);
                    if (date===this.storage.getDateKey() && (!sameDate || explicit)) {
                        // Today can be an off-plan split or a usual rest day.
                        const planned=gyms.find(e=>e.cycleId===workout.cycleId && e.day===day && e.status==='planned' && !e.pinnedDate);
                        if (planned) {
                            if (!gyms.some(started)) workout.activeDay=day;
                            return this._recordGarminStrength(workout,summaries,logs,planned,activity);
                        }
                    }
                    const later = gyms.some(e=>e.status!=='planned' && e.date>date);
                    const pinned = gyms.some(e=>e.status==='planned' && e.pinnedDate);
                    if ((later && !sameDate) || (explicit && (sameDate || pinned))) {
                        // Keep a later cycle or fixed appointment, even when a
                        // second session on this date was explicitly confirmed.
                        const cycleId='garmin-'+activity.id;
                        const past={cycleId,day,id:cycleId+':'+day,title:this.protocolData[day].title};
                        return this._recordGarminStrength(workout,summaries,logs,past,activity,null,true);
                    }
                    // Reuse the guarded history flow when no same-date occurrence exists.
                    // An import cannot retire an explicitly fixed gym appointment.
                    if (pinned || sameDate || later) return false;
                    try {
                        const result = proposeSchedule(workout.schedule, { type: 'recordGym', date, day: Number(match.slice(6)) },
                            this._scheduleContext(workout, summaries, logs));
                        workout.schedule = result.schedule;
                        entry = result.recordedGym;
                        restart = result.restartedCycleId;
                    } catch {
                        return false; // Calendar still offers review for an unsafe match.
                    }
                } else if (entry.status === 'completed') {
                    const summary = summaries.find(s => s.id === entry.id);
                    if (!summary || summary.watchStrength) return false;
                    summary.watchStrength = activity.id;
                    if (entry.cycleId === workout.cycleId && workout.autoCompletedDays[entry.day]) {
                        summary.completionType = 'recorded';
                        this._sealGarminDay(workout, entry.day);
                        if (workout.lastCompletedSummaryId === summary.id) workout.lastCompletedSummaryId = null;
                    }
                    return this._garminResults(workout,summary,logs,activity);
                } else if (entry.cycleId !== workout.cycleId || entry.archivedByRestart) {
                    return false;
                }
                return this._recordGarminStrength(workout, summaries, logs, entry, activity, restart);
            });
        }
        // Keep unresolved observations in IndexedDB for an offline Calendar link.
        const pending=strength.filter(a=>validWatchSets(a.sets) && !this.hasGarminDetails(a) && /^\d+$/.test(a.id));
        if (pending.length) await this._commit('garmin_sets_cached',(workout,summaries)=>{
            for (const a of pending) {
                if (summaries.some(s=>s.watchStrength===a.id && s.watchSetCount!=null)) continue;
                (workout.garminPending ||= {})[a.id] ||= {started:a.started,sets:a.sets,...(a.conflict && {conflict:true})};
            }
            return true;
        });
    }

    _recordGarminStrength(workout, summaries, logs, entry, activity, restart, historical=false) {
        const { id, day, cycleId, title } = entry;
        const checks = cycleId === workout.cycleId ? workout.done[day] : null;
        const snapshot = historical ? {} : workout;
        const exercises = this._snapshotExercises(day, snapshot);
        const summary = { id, cycleId, day, title, sessionId: activity.started.slice(0, 10), completedAt: activity.started,
            source: 'garmin', watchStrength: activity.id, completionType: 'recorded', exercises,
            swaps:structuredClone(snapshot.swaps || {}), sessionSwaps:structuredClone(snapshot.sessionSwaps || {}),
            order:this.getExerciseOrder(day,snapshot),
            skippedSlots:exercises.flatMap((_,i)=>snapshot.skipped?.[id]?.[i]===activity.started.slice(0,10) ? [i] : []),
            ...(checks && {checkSources:{[day]:structuredClone(workout.checkSources?.[day] || {})}}),
            totalExercises: exercises.length, completedExercises: Object.values(checks || {}).filter(Boolean).length,
            ...(checks && { done: { [day]: structuredClone(checks) } }) };
        summaries.push(summary);
        const result=this._garminResults(workout,summary,logs,activity);
        if (restart) this._restartAfterHistoryEdit(workout, restart);
        else if (!historical) this._sealGarminDay(workout, day);
        return result;
    }

    garminActivityView(entries, today) {
        const matches = this.getGarminWorkoutMatches(entries);
        const overrides = this.garminWorkoutLinks;
        const linkedWorkouts = new Map();
        const unlinked = [];
        const completed = [];
        for (const activity of this.garminActivities) {
            const run = activity.kind === 'run';
            const date = activity.started.slice(0, 10);
            const kind = run ? 'run' : 'gym';
            const local = entries.filter(e => e.date === date && (e.kind === kind || run && e.extraRun));
            const match = local.find(e => e.status === 'completed' && (run ? e.watchRun === activity.id : e.id === matches.get(activity.id)));
            if (match) {
                linkedWorkouts.set(match.id, activity);
                continue;
            }
            // Same-day local records could describe the same activity. The review
            // flow resolves these before the watch activity counts separately.
            const alreadyRecorded = !run && this.summaries.some(s => s.watchStrength === activity.id);
            const distinct = !alreadyRecorded && (!run && overrides[activity.id] === null ||
                local.every(e => e.status === 'planned' || (run ? e.watchRun : activity.split && e.title !== activity.split)));
            const counted = distinct && date <= today;
            unlinked.push({ activity, counted });
            if (counted) completed.push({ id: `garmin:${kind}:${activity.id}`, kind, date, status: 'completed',
                title: run ? 'Garmin run' : activity.split || 'Garmin strength' });
        }
        return { matches, linkedWorkouts, unlinked, completed };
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
            !started.has(selectedExercise(workout,day,slot) || this.rawWorkouts[day].exercises[slot].id));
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
        const relationships = this.rawWorkouts[day].exercises.map((ex, index) => this.exerciseLibrary[selectedExercise(workout,day,index) || ex.id].sequencing);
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
            const name = i => this.exerciseLibrary[selectedExercise(workout, day, i) || this.rawWorkouts[day].exercises[i].id].name;
            const position = next.indexOf(slot) + 1;
            if (busy) {
                workout.orderNotice = `Moved to #${position}. Do ${name(next[order.indexOf(slot)])} instead.`;
            } else {
                const overlap = next.slice(1).some((value, index) => sequenceConflict(relationships[next[index]], relationships[value]) > 0);
                workout.orderNotice = `Order saved. ${name(slot)} moved to #${position}.${overlap ? ' Some muscle overlap remains.' : ''}`;
            }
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
            // Older phone versions saved links without completing the local workout.
            // Settle only existing partial sessions before Home first renders.
            if (this.garminActivities.length) await this.reconcileGarminStrength(this.garminActivities, { startedOnly: true });

            window.dispatchEvent(new CustomEvent('engine:ready', { detail: { state: this.state, session: this.currentSession } }));
        } catch (e) {
            console.error('[WorkoutEngine] Failed to load protocol:', e);
            this._error(e);
        }
    }

    /** Resolve snapshots from the latest transaction's swaps, not a stale window. */
    _snapshotExercises(day, workout) {
        return (this.defaultProtocol || this.protocolData)[day].exercises.map((exercise, slot) => {
            const id = selectedExercise(workout,day,slot);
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
     * Swaps an exercise at a given day/slot to a new exercise from the same swap group.
     * Saves the substitution with the current workout.
     * @param {number} dayIndex - index into protocolData
     * @param {number} exerciseSlot - index into exercises array
     * @param {string} newExerciseId - the new exercise ID from the swap group
     */
    async swapExercise(dayIndex, exerciseSlot, newExerciseId, scope = 'split') {
        if (!['session','split'].includes(scope)) return false;
        const expectedCycle = this.cycleId;
        const slot = this.rawWorkouts?.[dayIndex]?.exercises[exerciseSlot];
        if (!slot || !this.swapGroupMap[slot.swap_group]?.includes(newExerciseId)) return false;
        return this._commit('exercise_swap', (workout) => {
            if (workout.cycleId !== expectedCycle || this.isSkipped(dayIndex,exerciseSlot,workout) || this.isDaySealed(dayIndex, workout)) return false;
            const key = `${dayIndex}_${exerciseSlot}`;
            if (scope === 'session') {
                (workout.sessionSwaps ||= {})[key] = newExerciseId;
            } else {
                (workout.swaps ||= {})[key] = newExerciseId;
                delete workout.sessionSwaps?.[key];
            }
            workout.activeDay = dayIndex;
            // A substitution is a different exercise; don't carry over its check.
            if (workout.done[dayIndex]) delete workout.done[dayIndex][`ex-${dayIndex}-${exerciseSlot}`];
            delete workout.checkSources?.[dayIndex]?.[`ex-${dayIndex}-${exerciseSlot}`];
            return true;
        });
    }

    /**
     * Read substitutions from installations predating IndexedDB workout state.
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
                this._advanceCycle(workout);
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
            workout.done, workout.completedDays, ...historyForToken(summaries, logs),
            ...(workout.training ? [workout.training] : [])]);
    }

    getScheduleView(since = null) {
        const context = this._scheduleContext();
        const schedule = this.state.schedule;
        if (!schedule) return { entries: [], today: context.today, officeDays: [1, 4], canUndo: false };
        const rule = schedule.officeRules?.filter(rule => rule.from <= context.today).at(-1);
        const entries = scheduleEntries(schedule, since ? { ...context, since } : context);
        const garmin = this.garminActivityView(entries, context.today);
        const completedActivities = entries.filter(entry => entry.status === 'completed').concat(garmin.completed);
        const edits = schedule.editHistory || [];
        const trainingToken = edits.length ? this._calendarTrainingToken() : null;
        const undoFor = selection => edits.length ? calendarUndoFor(schedule, trainingToken, selection) : null;
        const undoDates = {};
        for (const edit of edits) {
            for (const scope of edit.scopes) {
                if (!scope.startsWith('date:')) continue;
                const date = scope.slice(5);
                undoDates[date] ??= undoFor({ date });
            }
        }
        const legacy = this.state.scheduleUndo;
        const canUndo = Boolean(legacy && legacy.token === this._scheduleToken());
        if (canUndo && legacy.date && (!undoDates[legacy.date] || legacy.record)) {
            undoDates[legacy.date] = { id: null, token: legacy.token, available: true, reason: '' };
        }
        return {
            entries: entries.map(entry => {
                const dateUndo = undoDates[entry.date];
                if (legacy?.record && dateUndo?.id === null) {
                    return { ...entry, undo: ownsHistoryUndo(entry, legacy) ? dateUndo : null };
                }
                return { ...entry, undo: undoFor({ id: entry.id }) };
            }),
            undoDates,
            settingsUndo: undoFor({ scope: 'settings' }), recurrenceUndo: undoFor({ scope: 'recurrence' }),
            preferences: schedulePreferences(schedule), planning: planningSummary(schedule, context),
            garmin, completedActivities, averages: trainingAverages(completedActivities, context.today),
            today: context.today, currentCycleId: this.cycleId, currentDay: this.state.activeDay,
            workouts: this.protocolData.map((day, index) => ({ day: index, title: day.title, nextTitle: this.protocolData[(index + 1) % this.protocolData.length].title })),
            officeDays: rule?.days || [], restExceptions: schedule.officeExceptions || [], canUndo,
            runSuggestion: suggestedRunDate(schedule, context) };
    }

    previewSchedule(intent) {
        if (this.pending) throw new Error('Wait for the workout to finish saving.');
        const result = proposeSchedule(this.state.schedule, intent, this._scheduleContext());
        return { ...result, intent: structuredClone(intent), token: this._scheduleToken() };
    }

    _calendarTrainingToken(workout = this.state, summaries = this.summaries, logs = this.logs) {
        return JSON.stringify([workout.cycleId, workout.done, workout.completedDays, workout.nextCycleDraft,
            ...historyForToken(summaries, logs),
            workout.schedule?.entries.filter(entry => entry.kind !== 'gym' && entry.status === 'completed')]);
    }

    async applySchedule(preview) {
        if (!preview || this.pending) return false;
        return this._commit('schedule_changed', (workout, summaries, logs) => {
            if (preview.token !== this._scheduleToken(workout, summaries, logs)) {
                throw new Error('Your training or calendar changed. Try the edit again.');
            }
            // Recompute inside the durable transaction; never trust UI-owned state.
            const result = proposeSchedule(workout.schedule, preview.intent, this._scheduleContext(workout, summaries, logs));
            const { recordedGym, removedRecord, correctedGym, restartedCycleId } = result;
            const historyChanged = Boolean(recordedGym || removedRecord);
            // Only a history edit can change the active workout. Don't copy a previous Undo into the new one.
            const { scheduleUndo: previousUndo, ...activeWorkout } = workout;
            const beforeWorkout = historyChanged ? structuredClone(activeWorkout) : null;
            const before = beforeWorkout?.schedule || structuredClone(workout.schedule);
            workout.schedule = result.schedule;
            let summary;
            if (removedRecord) {
                summaries.splice(summaries.findIndex(value => value.id === removedRecord.id), 1);
                if (removedRecord.cycleId === workout.cycleId) {
                    delete workout.completedDays[removedRecord.day];
                    delete workout.autoCompletedDays[removedRecord.day];
                }
                if (workout.lastCompletedSummaryId === removedRecord.id) workout.lastCompletedSummaryId = null;
            }
            const entry = recordedGym || correctedGym;
            if (entry) {
                const details = removedRecord || {
                    sessionId: entry.date, completedAt: `${entry.date}T12:00:00`,
                    completionType: 'recorded', source: 'manual_backfill', completedExercises: 0
                };
                summary = { ...details, id: entry.id, cycleId: entry.cycleId, day: entry.day, title: entry.title,
                    totalExercises: this.protocolData[entry.day].exercises.length };
                summaries.push(summary);
            }
            if (restartedCycleId) {
                this._restartAfterHistoryEdit(workout, restartedCycleId);
            } else if (recordedGym) {
                workout.completedDays[recordedGym.day] = true;
                delete workout.autoCompletedDays[recordedGym.day];
                if (this._cycleComplete(workout)) this._advanceCycle(workout);
                else workout.activeDay = workout.day = this._nextDay(workout, recordedGym.day);
            }
            // Capture Undo against the reconciled schedule so it survives a reload.
            if (historyChanged) this._reconcileSchedule(workout, summaries, logs);
            recordCalendarEdit(workout.schedule, before, preview.intent, this._calendarTrainingToken(workout, summaries, logs), this.storage.getDateKey());
            workout.scheduleUndo = {
                before,
                date: preview.intent.date || before.entries.find(entry => entry.id === preview.intent.id)?.date,
                record: Boolean(preview.intent.performed || ['complete', 'watchRun', 'correctRun', 'recordGym', 'correctGym', 'removeGymRecord'].includes(preview.intent.type)),
                token: this._scheduleToken(workout, summaries, logs)
            };
            if (!historyChanged) return true;
            Object.assign(workout.scheduleUndo, {
                beforeWorkout, addedSummaryId: summary?.id, restoreWorkout: Boolean(removedRecord), removedSummary: removedRecord
            });
            return {
                ...(summary ? { summary, summariesToSave: [summary], automatic: true } : {}),
                ...(removedRecord ? { deleteSummary: removedRecord.id } : {})
            };
        });
    }

    async undoSchedule(editId = null, expectedToken = this.state.scheduleUndo?.token) {
        if (this.pending) return false;
        return this._commit('schedule_undo', (workout, summaries, logs) => {
            if (editId) {
                workout.schedule = undoCalendarEdit(workout.schedule, editId, this._calendarTrainingToken(workout, summaries, logs));
                this._reconcileSchedule(workout, summaries, logs);
                delete workout.scheduleUndo;
                return true;
            }
            const undo = workout.scheduleUndo;
            // Another window may have replaced the snapshot since the dialog opened.
            if (!undo || undo.token !== expectedToken || undo.token !== this._scheduleToken(workout, summaries, logs)) {
                throw new Error('Training or calendar changes prevent Undo. Move the remaining planned session instead.');
            }
            if (undo.discardedLogs) {
                logs.push(...undo.discardedLogs);
                const { day, id } = undo.discardedEntry;
                for (const key of ['done','checkSources','orders','orderUndo']) {
                    if (undo.beforeWorkout[key]?.[day]) (workout[key] ||= {})[day] = undo.beforeWorkout[key][day];
                }
                if (undo.beforeWorkout.training?.[id]) (workout.training ||= {})[id] = undo.beforeWorkout.training[id];
                if (undo.beforeWorkout.skipped?.[id]) (workout.skipped ||= {})[id] = undo.beforeWorkout.skipped[id];
                for (const [key,value] of Object.entries(undo.beforeWorkout.sessionSwaps || {})) {
                    if (key.startsWith(day + '_')) (workout.sessionSwaps ||= {})[key] = value;
                }
                workout.schedule = undo.beforeWorkout.schedule;
                delete workout.scheduleUndo;
                return { restoredLogs: undo.discardedLogs };
            }
            if (undo.addedSummaryId || undo.restoreWorkout) {
                if (undo.addedSummaryId) {
                    const index = summaries.findIndex(summary => summary.id === undo.addedSummaryId);
                    if (index < 0) throw new Error('The recorded workout changed. Refresh the calendar.');
                    summaries.splice(index, 1);
                }
                if (undo.removedSummary) summaries.push(structuredClone(undo.removedSummary));
                const pending = workout.garminPending;
                for (const key of Object.keys(workout)) delete workout[key];
                Object.assign(workout, structuredClone(undo.beforeWorkout));
                if (pending) workout.garminPending = pending;
                else delete workout.garminPending;
            } else workout.schedule = undo.before;
            delete workout.scheduleUndo;
            return undo.addedSummaryId || undo.removedSummary ? { ...(undo.addedSummaryId ? { deleteSummary: undo.addedSummaryId } : {}), ...(undo.removedSummary ? { summariesToSave: [undo.removedSummary] } : {}) } : true;
        });
    }

    _normalize(saved, summaries = [], logs = []) {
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
        preserveLateralDefaults(workout, summaries, logs, this.rawWorkouts, this.defaultProtocol);
        return workout;
    }

    isDaySealed(day = this.state.day, workout = this.state) {
        return Boolean(workout.completedDays[day] && (!workout.autoCompletedDays?.[day] || workout.workoutDate !== this.storage.getDateKey()));
    }

    _reconcileCompletion(workout, summaries) {
        // A cycle-boundary Undo can restore a checklist snapshot taken before a
        // Garmin completion. The durable summary belongs to one exact occurrence.
        const cycle = workout.cycleId;
        for (const summary of summaries) {
            if (!summary.watchStrength || summary.cycleId !== cycle ||
                summary.id !== `${cycle}:${summary.day}` || this.isDaySealed(summary.day, workout)) continue;
            this._sealGarminDay(workout, summary.day);
            if (workout.cycleId !== cycle) break;
        }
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
                    sessionSwaps: structuredClone(workout.sessionSwaps || {}),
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
                    this._advanceCycle(workout);
                } else if (workout.completedDays[day]) workout.activeDay = this._nextDay(workout, day);
                workout.day = workout.activeDay;
                changes.changed = true;
            }
            workout.autoCompletedDays = {};
            workout.workoutDate = today;
        }
        return changes;
    }

    // A history correction can replace the planned cycle. Keep substitutions,
    // but discard the superseded draft and its completion Undo target.
    _restartAfterHistoryEdit(workout, cycleId) {
        delete workout.sessionSwaps;
        workout.cycleId = cycleId;
        workout.done = {};
        workout.checkSources = {};
        workout.completedDays = {};
        workout.autoCompletedDays = {};
        workout.orders = {};
        workout.orderUndo = {};
        workout.lastCompletedSummaryId = null;
        workout.workoutDate = this.storage.getDateKey();
        delete workout.nextCycleDraft;
        workout.activeDay = workout.day = firstScheduleDay(workout.schedule, cycleId);
    }

    // Undo across a cycle boundary may have saved progress in the next cycle.
    _advanceCycle(workout) {
        const draft = workout.nextCycleDraft;
        workout.cycleId = draft?.cycleId || nextScheduleCycleId(workout.schedule, workout.cycleId) || this._newCycleId();
        workout.done = draft?.done || {};
        workout.checkSources = draft?.checkSources || {};
        workout.swaps = draft?.swaps || workout.swaps || {};
        workout.sessionSwaps = draft?.sessionSwaps || {};
        workout.orders = draft?.orders || {};
        workout.orderUndo = {};
        workout.completedDays = {};
        workout.autoCompletedDays = {};
        delete workout.nextCycleDraft;
        workout.activeDay = workout.day = firstScheduleDay(workout.schedule, workout.cycleId);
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
        this._includePendingRecordings();
        this.summaries = summaries;
        this.logs = logs;
        if (this.defaultProtocol) {
            this.protocolData = structuredClone(this.defaultProtocol);
            for (const [key, id] of Object.entries({...workout.swaps, ...workout.sessionSwaps})) {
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
            const workout = this._normalize(saved, summaries, logs);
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
                    const workout = this._normalize(saved, summaries, logs);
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
            ((workout.checkSources ||= {})[day] ||= {})[id] = 'manual';
            workout.activeDay = day;
            return true;
        });
    }

    previewDiscard(id) {
        const entry = this.state.schedule.entries.find(e => e.id === id && e.kind === 'gym' &&
            e.status === 'started' && e.cycleId === this.cycleId && !e.archivedByRestart);
        if (!entry || this.isDayCompleted(entry.day) || this.summaries.some(s => s.id === id)) return null;
        const count = this.logs.filter(l => l.session_id === id).reduce((n,l) => n + l.sets.length, 0);
        return { id, count, token: this._scheduleToken() };
    }

    discardWorkout(preview) {
        return this._commit('workout_discarded', (workout, summaries, logs) => {
            const entry = workout.schedule.entries.find(e => e.id === preview.id && e.kind === 'gym' &&
                e.cycleId === workout.cycleId && e.status === 'started' && !e.archivedByRestart);
            if (!entry || workout.completedDays[entry.day] || summaries.some(s => s.id === entry.id)
                || preview.token !== this._scheduleToken(workout, summaries, logs)) throw new Error('Workout changed. Review it again.');
            const { day, id, date } = entry;
            delete workout.scheduleUndo;
            const beforeWorkout = structuredClone(workout);
            const discardedLogs = logs.filter(l => l.session_id === id);
            for (const log of discardedLogs) logs.splice(logs.indexOf(log), 1);
            for (const field of ['done','checkSources','orders','orderUndo']) delete workout[field]?.[day];
            delete workout.skipped?.[id];
            delete workout.training?.[id];
            this._pruneMode(workout,id);
            for (const key of Object.keys(workout.sessionSwaps || {})) if (key.startsWith(day + '_')) delete workout.sessionSwaps[key];
            this._reconcileSchedule(workout, summaries, logs);
            workout.scheduleUndo = { beforeWorkout, discardedLogs, discardedEntry:{day,id}, date, record:true, token:this._scheduleToken(workout, summaries, logs) };
            return { deletedLogs:discardedLogs };
        });
    }

    async resetDayLogs(day) {
        if (this.pending) return false;
        const cycle = this.cycleId;
        return this._commit('readiness_shift', workout => {
            if (workout.cycleId !== cycle || this.isDaySealed(day, workout)) return false;
            workout.done[day] = {};
            delete workout.checkSources?.[day];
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
                    sessionSwaps: {},
                    done: {}, checkSources: {}, completedDays: {}, autoCompletedDays: {}, orderUndo: {},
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
        const sealed = this.isDaySealed(day);
        const skipped = sealed ? this.getDaySummary(day)?.skippedSlots?.length || 0 :
            (this.protocolData?.[day]?.exercises || []).filter((_,slot) => this.isSkipped(day,slot)).length;
        const required = Math.ceil(total / 2);
        const remaining = total - skipped - completed;
        const label = `${completed} of ${total} checked` + (skipped ? ` · ${skipped} skipped` : '');
        const needed = required - completed;
        const hint = sealed || needed <= 0 ? '' : needed > remaining
            ? 'Restore a skipped exercise to keep going'
            : `${needed} more check${needed === 1 ? '' : 's'} to count`;
        return { total, completed, skipped, remaining, label, hint, required, eligible: total > 0, isFinished: this.isDayCompleted(day) };
    }

    isDayCompleted(day = this.state.day) { return Boolean(this.state.completedDays?.[day]); }
    getLastCompletion() { return this.summaries.find(s => s.id === this.lastCompletedSummaryId && !s.watchStrength) || null; }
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
                    sessionSwaps: structuredClone(workout.sessionSwaps || {}),
                    orders: structuredClone(workout.orders || {}), order: this.getExerciseOrder(day, workout),
                    completedDaysBefore: Object.fromEntries(Object.entries(workout.completedDays).filter(([key]) => Number(key) !== day))
                };
                delete workout.autoCompletedDays[day];
                workout.completedDays[day] = true;
                const cycleCompleted = this._cycleComplete(workout);
                if (cycleCompleted) {
                    this._advanceCycle(workout);
                    summary.nextCycleId = workout.cycleId;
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
                if (index < 0 || summaries[index].watchStrength || workout.lastCompletedSummaryId !== target) return false;
                const summary = summaries[index];
                if (summary.cycleId !== workout.cycleId) {
                    workout.nextCycleDraft = { cycleId: workout.cycleId, done: workout.done, checkSources: workout.checkSources, swaps: workout.swaps || {}, sessionSwaps: workout.sessionSwaps || {}, orders: workout.orders || {} };
                    workout.cycleId = summary.cycleId;
                    workout.done = structuredClone(summary.done || {});
                    workout.checkSources = {};
                    workout.swaps = structuredClone(summary.swaps || {});
                    workout.sessionSwaps = structuredClone(summary.sessionSwaps || {});
                    workout.orders = structuredClone(summary.orders || {}); workout.orderUndo = {};
                    workout.completedDays = { ...summary.completedDaysBefore };
                } else delete workout.completedDays[summary.day];
                preserveLateralSnapshot(summary, this.rawWorkouts, workout);
                // Undo returns this day's checklist to a clean 0/total state. Logged
                // sets and checks on later days remain durable and untouched.
                delete workout.autoCompletedDays[summary.day];
                workout.done[summary.day] = {};
                delete workout.checkSources?.[summary.day];
                workout.day = workout.activeDay = summary.day;
                workout.lastCompletedSummaryId = null;
                summaries.splice(index, 1);
                return { deleteSummary: target };
            });
        } finally { this.pending = false; this._emit('saved'); }
    }

    progression(id, today = this.getExerciseLogs(id), day = this.state.day, history = this.exerciseHistory(id,day)) {
        return progression(this,id,today,day,history);
    }

    recoveryCheck() { return recoveryCheck(this); }

    exerciseTarget(plan, day = this.state.day) {
        return targetFor(plan,this.state.training?.[this.cycleId+':'+day]?.easy);
    }

    // Local session context stays outside synchronized set records. An effort
    // confirmation applies to the exact saved work and never writes an RPE.
    async setTrainingMode(field, id, enabled, session = this.currentSession.session_id) {
        const day = this.state.day, current = this.currentSession.session_id;
        if (this.pending || !['practice','clean','easy','recovery'].includes(field) || typeof enabled!=='boolean') return false;
        const expected = this.state.training?.[session];
        const rows = logs => logs.find(l=>l.session_id===session && l.exercise_id===id)?.sets || [];
        const before = rows(this.logs);
        if (field==='clean' && enabled && this.progression(id)?.confirm!==session) return false;
        return this._commit('training_mode', (workout,summaries,logs) => {
            if (current!==workout.cycleId+':'+day || this.isDaySealed(day,workout) ||
                JSON.stringify(expected)!==JSON.stringify(workout.training?.[session])) return false;
            const mode = workout.training?.[session] || {};
            if (field==='easy' || field==='recovery') {
                if (session!==current || Object.values(workout.done[day] || {}).some(Boolean) ||
                    logs.some(l=>l.session_id===session && l.sets.length)) return false;
                if (enabled) {
                    mode.easy = true;
                    if (field==='recovery') mode.recovery = true;
                } else {
                    delete mode.easy;
                    delete mode.recovery;
                }
            } else {
                const slot = this._snapshotExercises(day,workout).findIndex(e=>e._exerciseId===id);
                if (slot<0 || this.isSkipped(day,slot,workout) || mode.easy ||
                    (session!==current && (field!=='clean' || !summaries.some(s=>s.id===session && s.day===day))) ||
                    JSON.stringify(before)!==JSON.stringify(rows(logs))) return false;
                if (field==='clean' && (!before.length || mode.practice?.includes(id))) return false;
                const ids = new Set(mode[field]);
                if (enabled) ids.add(id); else ids.delete(id);
                if (ids.size) mode[field] = [...ids];
                else delete mode[field];
                if (field==='practice' && enabled) this._clearConfirmation(workout, session, id);
            }
            if (Object.keys(mode).length) (workout.training ||= {})[session] = mode;
            else this._pruneMode(workout,session);
            return true;
        });
    }

    _pruneMode(workout,session) {
        if (!workout.training) return;
        if (!Object.keys(workout.training[session] || {}).length) delete workout.training[session];
        if (!Object.keys(workout.training).length) delete workout.training;
    }

    _clearConfirmation(workout,session,id) {
        const mode = workout.training?.[session];
        if (!mode?.clean) return;
        mode.clean = mode.clean.filter(key=>key!==id);
        if (!mode.clean.length) delete mode.clean;
        this._pruneMode(workout,session);
    }

    async logExercise(name, weight, reps, rpe = null, type = 'work') {
        const exercise = this.protocolData[this.state.day].exercises.find(ex => ex.name === name);
        if (!exercise) return false;
        return this.logSet(exercise._exerciseId, Number(weight), Number(reps), rpe, type);
    }

    // Only a threshold crossing may change a check. A stored boolean without
    // provenance predates this rule and could be a deliberate override.
    _updateSetCheck(workout, day, slot, sets, delta) {
        if (!delta) return;
        const target = targetFor(this.protocolData[day].exercises[slot],workout.training?.[workout.cycleId+':'+day]?.easy).sets;
        const count = sets.filter(isWorking).length;
        if ((count >= target) === (count - delta >= target)) return;
        const id = `ex-${day}-${slot}`;
        const checks = workout.done[day] ||= {};
        const sources = (workout.checkSources ||= {})[day] ||= {};
        if (sources[id] === 'manual' || (!sources[id] && Object.hasOwn(checks, id))) return;
        if (count < target && sources[id] !== 'auto') return;
        checks[id] = count >= target;
        sources[id] = 'auto';
        workout.activeDay = day;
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
            if (slot < 0 || this.isSkipped(day,slot,workout) ||
                (selectedExercise(workout,day,slot) || this.defaultProtocol[day].exercises[slot]._exerciseId) !== exerciseId) return false;
            const sessionId = `${cycle}:${day}`;
            savedLog = logs.find(l => l.session_id === sessionId && l.exercise_id === exerciseId) || {
                session_id: sessionId, workout_id: sessionId, day_id: this.protocolData[day].id,
                exercise_id: exerciseId, sets: [], sync_status: 'pending'
            };
            const basis = this.exerciseLibrary[exerciseId]?.addedLoad ? {load_kind: 'added'} : {};
            savedLog.sets.push({ set_type: type, set_number: savedLog.sets.length + 1, weight_kg: weight, ...basis, reps, rpe, rpe_source: rpe === null ? 'unreported' : 'reported', timestamp: new Date().toISOString() });
            savedLog.sync_status = 'pending';
            if (!logs.includes(savedLog)) logs.push(savedLog);
            workout.activeDay = day;
            this._updateSetCheck(workout, day, slot, savedLog.sets, Number(type === 'work'));
            return { log: savedLog };
        });
        if (success) {
            window.dispatchEvent(new CustomEvent('set:logged', { detail: { exerciseId, exerciseName: this.exerciseLibrary?.[exerciseId]?.name || exerciseId, weight, reps } }));
            window.dispatchEvent(new CustomEvent('workout:sync_queued', { detail: [savedLog] }));
        }
        return success;
    }

    getExerciseLogs(exerciseId) { return this.currentSession.logs[exerciseId]?.sets || []; }

    resumeSlot(day = this.state.day) {
        if (this.isDaySealed(day)) return;
        const remaining = this.getExerciseOrder(day).filter(slot =>
            !this.isSkipped(day,slot) && !this.state.done[day]?.[`ex-${day}-${slot}`]);
        const exercises = this.protocolData[day].exercises;
        let next = remaining[0], latest = '';
        for (const log of this.logs) {
            if (log.session_id !== `${this.cycleId}:${day}`) continue;
            const timestamp = log.sets.at(-1)?.timestamp;
            if (!timestamp || timestamp <= latest) continue;
            const slot = remaining.find(i => exercises[i]._exerciseId === log.exercise_id);
            if (slot === undefined) continue;
            next = slot;
            latest = timestamp;
        }
        return next;
    }

    async deleteSet(exerciseId, expected, sessionId) {
        const day = this.state.day;
        let updated;
        const saved = await this._commit('set_deleted', (workout, summaries, logs) => {
            const log = logs.find(l => l.session_id === sessionId && l.exercise_id === exerciseId && l.workout_id);
            const index = log?.sets.findIndex(s => s.set_number === expected.set_number);
            const slot = this._snapshotExercises(day, workout).findIndex(ex => ex._exerciseId === exerciseId);
            if (!log || index < 0 || slot < 0 || sessionId !== `${workout.cycleId}:${day}` || this.isDaySealed(day, workout)
                || JSON.stringify(log.sets[index]) !== JSON.stringify(expected)) throw new Error('Set changed. Reopen Edit.');
            this._clearConfirmation(workout,sessionId,exerciseId);
            log.sets.splice(index, 1);
            log.sets.forEach((s,i) => { s.set_number = i + 1; });
            this._updateSetCheck(workout, day, slot, log.sets, -Number(isWorking(expected)));
            if (!log.sets.length) {
                logs.splice(logs.indexOf(log), 1);
                return { deletedLogs:[log] };
            }
            log.sync_status = 'pending';
            updated = log;
            return { log };
        });
        if (saved && updated) window.dispatchEvent(new CustomEvent('workout:sync_queued', {detail:[updated]}));
        return saved;
    }

    async editSet(exerciseId, setNumber, weight, reps, expectedSet, sessionId, type = expectedSet?.set_type, rir = undefined) {
        if (type !== undefined && !Object.hasOwn(setTypes, type)) return false;
        if (rir != null && (!Number.isInteger(rir) || rir < 0 || rir > 5)) return false;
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
            const slot = this._snapshotExercises(day, workout).findIndex(ex => ex._exerciseId === exerciseId);
            if (slot < 0 || this.isSkipped(day,slot,workout)) throw new Error('The active exercise changed. Reopen the workout.');
            this._clearConfirmation(workout,sessionId,exerciseId);
            const wasWorking = isWorking(set);
            set.weight_kg = weight;
            set.reps = reps;
            if (type !== undefined) set.set_type = type;
            if (rir !== undefined) {
                set.rpe = rir === null ? null : 10 - rir;
                set.rpe_source = rir === null ? 'unreported' : 'reported';
            }
            this._updateSetCheck(workout, day, slot, savedLog.sets, Number(isWorking(set)) - Number(wasWorking));
            savedLog.sync_status = 'pending';
            return { log: savedLog };
        });
        if (success) window.dispatchEvent(new CustomEvent('workout:sync_queued', { detail: [savedLog] }));
        return success;
    }

    trainingStatsSnapshot(snapshot = {active:this.state, workouts:this.summaries, logs:this.logs}) {
        const {active, logs} = snapshot;
        const workouts = [...snapshot.workouts];
        const recorded = new Set(workouts.map(w => w.id));
        // Include checks below the session completion threshold, without
        // turning the session into a finished workout or changing its dates.
        for (const entry of active?.schedule?.entries || []) {
            if (entry.kind !== 'gym' || entry.status !== 'started' || entry.cycleId !== active.cycleId ||
                recorded.has(entry.id) || !Object.values(active.done?.[entry.day] || {}).some(Boolean)) continue;
            workouts.push({id:entry.id, sessionId:entry.date, day:entry.day, done:active.done,
                exercises:this._snapshotExercises(entry.day, active)});
        }
        return {workouts, logs, training:active?.training};
    }

    exerciseHistory(exerciseId, day = this.state.day) {
        const sessionId = `${this.cycleId}:${day}`;
        return this.logs.filter(l => l.exercise_id === exerciseId && l.session_id !== sessionId && l.sets.length)
            .sort((a,b) => b.sets.at(-1).timestamp.localeCompare(a.sets.at(-1).timestamp));
    }

    getPreviousLog(exerciseId, preferSplit = false, day = this.state.day) {
        const history = this.exerciseHistory(exerciseId, day);
        const matched = preferSplit && history.find(log => log.day_id === this.protocolData[day].id);
        return matched || history[0] || null;
    }

    async restoreHistory(json) {
        if (this.pending) throw new Error('Wait for the current save to finish.');
        const invalid = () => { throw new Error('Invalid or incompatible training backup.'); };
        if (typeof json !== 'string' || json.length > HISTORY_FILE_LIMIT) invalid();
        const data = JSON.parse(json, (key, value) => {
            if (['__proto__','constructor','prototype'].includes(key) || /[<>"]/.test(key) ||
                typeof value === 'string' && /[<>]/.test(value)) invalid();
            return value;
        });
        const { active, workouts, logs } = data || {};
        if (active?.scheduleUndo?.discardedLogs) delete active.scheduleUndo;
        const id = value => typeof value === 'string' && /^[a-zA-Z0-9_:~.-]+$/.test(value);
        const day = n => Number.isInteger(n) && this.defaultProtocol[n];
        if (data?.version !== 1 || active?.id !== 'current' || !id(active.cycleId) ||
            !day(active.day) || !day(active.activeDay) || !Array.isArray(workouts) || !Array.isArray(logs) ||
            !Array.isArray(active.schedule?.entries) || !active.schedule.cycleIds?.includes(active.cycleId) ||
            !Number.isSafeInteger(active.schedule.nextCycleNumber) || active.schedule.nextCycleNumber < 1 ||
            !active.done || !active.completedDays || !Array.isArray(active.legacyDates)) invalid();
        validatePreferences(active.schedule.preferences);
        const recordingId = value => typeof value === 'string' && /^\d{1,20}$/.test(value);
        if (active.garminPending !== undefined) {
            if (!active.garminPending || typeof active.garminPending !== 'object' || Array.isArray(active.garminPending)) invalid();
            for (const [key,recording] of Object.entries(active.garminPending)) {
                if (!recordingId(key) || !validWatchSets(recording?.sets) ||
                    typeof recording.started !== 'string' || !/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d/.test(recording.started) ||
                    !Number.isFinite(Date.parse(recording.started)) ||
                    (recording.conflict !== undefined && recording.conflict !== true) ||
                    Object.keys(recording).some(k => !['started','sets','conflict'].includes(k))) invalid();
                dateKey(recording.started.slice(0,10));
            }
        }
        if (active.training != null) {
            if (typeof active.training!=='object' || Array.isArray(active.training)) invalid();
            for (const [session,mode] of Object.entries(active.training)) {
                if (!id(session) || !mode || typeof mode!=='object' || Array.isArray(mode) ||
                    Object.keys(mode).some(k=>!['easy','practice','clean','recovery'].includes(k)) ||
                    (mode.recovery!==undefined && (mode.recovery!==true || mode.easy!==true)) ||
                    (mode.easy!==undefined && typeof mode.easy!=='boolean')) invalid();
                for (const ids of [mode.practice,mode.clean]) {
                    if (ids!==undefined && (!Array.isArray(ids) || !ids.every(key=>id(key) && Object.hasOwn(this.exerciseLibrary,key)))) invalid();
                }
            }
        }
        if (!Array.isArray(active.schedule.cycleIds) || !active.schedule.cycleIds.every(id) ||
            !id(active.schedule.baseCycleId) || !Array.isArray(active.schedule.officeRules)) invalid();
        for (const rule of active.schedule.officeRules) {
            if (!rule.from || !Array.isArray(rule.days) || !rule.days.every(n => Number.isInteger(n) && n >= 0 && n <= 6)) invalid();
            dateKey(rule.from);
        }
        for (const record of [active, active.nextCycleDraft, ...workouts]) {
            if (record?.checkSources != null) {
                if (typeof record.checkSources !== 'object' || Array.isArray(record.checkSources)) invalid();
                for (const [index,checks] of Object.entries(record.checkSources)) {
                    if (!day(Number(index)) || !checks || typeof checks !== 'object' || Array.isArray(checks)) invalid();
                    for (const [key,source] of Object.entries(checks)) {
                        if (!['manual','auto'].includes(source) || !day(Number(index)).exercises.some((_,i) => key === `ex-${index}-${i}`)) invalid();
                    }
                }
            }
            for (const swaps of [record?.swaps, record?.sessionSwaps]) {
                for (const [key, value] of Object.entries(swaps || {})) {
                    if (!/^\d+_\d+$/.test(key)) invalid();
                    const [day,slot] = key.split('_');
                    const group = this.rawWorkouts[day]?.exercises[slot]?.swap_group;
                    if (!this.swapGroupMap[group]?.includes(value)) invalid();
                }
            }
        }
        for (const entry of active.schedule.entries) {
            if (!id(entry.id) || !['gym','rest','run','activity'].includes(entry.kind) || !entry.date) invalid();
            dateKey(entry.date);
            if (entry.kind === 'gym' && (!day(entry.day) || !id(entry.cycleId))) invalid();
        }
        const watchIds = new Set();
        for (const w of workouts) {
            if (!day(w.day) || !id(w.cycleId) || w.id !== w.cycleId + ':' + w.day ||
                typeof w.completedAt !== 'string' || !Number.isFinite(Date.parse(w.completedAt)) || !w.sessionId) invalid();
            dateKey(w.sessionId);
            if (w.watchStrength !== undefined) {
                if (!recordingId(w.watchStrength) || watchIds.has(w.watchStrength)) invalid();
                watchIds.add(w.watchStrength);
            }
            if (w.watchSetCount !== undefined && (!w.watchStrength || !Number.isInteger(w.watchSetCount) ||
                w.watchSetCount < 0 || w.watchSetCount > 150 || active.garminPending?.[w.watchStrength])) invalid();
            if (w.watchReview !== undefined && (w.watchSetCount === undefined || !w.exercises || !w.order ||
                typeof w.watchStarted !== 'string' || w.watchStarted.slice(0,10) !== w.sessionId || !Number.isFinite(Date.parse(w.watchStarted)) ||
                !validWatchSets(w.watchReview) || w.watchReview.length > w.watchSetCount)) invalid();
            if (w.order && (!Array.isArray(w.order) || !w.order.every(i => Number.isInteger(i) && w.exercises?.[i]))) invalid();
            if (w.exercises) {
                if (!Array.isArray(w.exercises) || w.exercises.length !== day(w.day).exercises.length ||
                    w.exercises.some(ex => !Object.hasOwn(this.exerciseLibrary, ex._exerciseId))) invalid();
                // Recreate renderable descriptions from trusted local protocol data.
                recoverWatchSwaps(this,w);
                preserveLateralSnapshot(w, this.rawWorkouts);
                const rebuilt = this._snapshotExercises(w.day, w);
                if (rebuilt.some((ex, i) => ex._exerciseId !== w.exercises[i]._exerciseId ||
                    ex.sets !== w.exercises[i].sets || ex.reps !== w.exercises[i].reps)) invalid();
                w.exercises = rebuilt;
            }
        }
        for (const log of logs) {
            if (!id(log.session_id) || !id(log.day_id) || !id(log.exercise_id) || !Array.isArray(log.sets)
                || (log.workout_id && log.workout_id !== log.session_id)) invalid();
            for (const set of log.sets) {
                if (set.source === 'garmin') {
                    if (!log.workout_id || !['work','warmup'].includes(set.set_type) ||
                        set.rpe !== null || set.rpe_source !== 'unreported' ||
                        !Number.isInteger(set.garmin_position) || set.garmin_position < 1 || set.garmin_position > 99 ||
                        (set.set_type === 'warmup' && (set.garmin_position !== 1 || set.garmin_total !== undefined)) ||
                        (set.garmin_total !== undefined && (!Number.isInteger(set.garmin_total) ||
                            set.garmin_total < set.garmin_position || set.garmin_total > 99))) invalid();
                } else if (set.garmin_position !== undefined || set.garmin_total !== undefined) invalid();
                if (!Number.isInteger(set.set_number) || set.set_number < 1 || !Number.isFinite(set.weight_kg) ||
                    set.weight_kg < 0 || set.weight_kg > 2000 || !Number.isInteger(set.reps) || set.reps < 1 || set.reps > 1000 ||
                    (set.rpe != null && (!Number.isFinite(set.rpe) || set.rpe < 0 || set.rpe > 10)) ||
                    (set.set_type != null && !Object.hasOwn(setTypes, set.set_type)) ||
                    (set.load_kind != null && (set.load_kind !== 'added' || !this.exerciseLibrary[log.exercise_id]?.addedLoad)) ||
                    typeof set.timestamp !== 'string' || !Number.isFinite(Date.parse(set.timestamp))) invalid();
            }
        }
        this.pending = true;
        try {
            await this._operations;
            const result = await this.storage.mutateWorkout((saved, existing, records) => {
                const defaults = saved && reconcileSchedule(null, this._scheduleContext(saved, [], []));
                if (existing.length || records.length || saved && (saved.legacyDates?.length ||
                    ['done','completedDays','orders','swaps','sessionSwaps','skipped','training','garminPending'].some(k => Object.keys(saved[k] || {}).length) ||
                    saved.scheduleUndo || JSON.stringify(saved.schedule) !== JSON.stringify(defaults))) {
                    throw new Error('Restore requires an empty training history and an unchanged calendar.');
                }
                const workout = this._normalize(active, workouts, logs);
                this._reconcileCompletion(workout, workouts);
                this._reconcileSchedule(workout, workouts, logs);
                return {workout, restore:{workouts, logs}};
            });
            this._adopt(result.workout, workouts, logs);
            this.pending = false;
            this._emit('history_restored');
            this.channel?.postMessage({revision:result.workout.revision});
        } finally {
            this.pending = false;
        }
    }

    async exportHistory() {
        const snapshot = await this.storage.exportSnapshot();
        if (snapshot.active?.scheduleUndo?.discardedLogs) delete snapshot.active.scheduleUndo;
        return snapshot;
    }

    async historyFile() {
        const snapshot = await this.exportHistory();
        const encode = space => new Blob([JSON.stringify(snapshot,null,space)], {type:'application/json'});
        let file = encode(2);
        if (file.size > HISTORY_FILE_LIMIT) file = encode();
        if (file.size <= HISTORY_FILE_LIMIT) return {file,omittedUndo:false};

        // Calendar undo snapshots can repeat the entire set history dozens
        // of times. Trim only the detached download, never live training.
        const {active} = snapshot;
        if (active?.scheduleUndo) {
            delete active.scheduleUndo;
            file = encode();
        }
        if (file.size > HISTORY_FILE_LIMIT && active?.schedule?.editHistory) {
            delete active.schedule.editHistory;
            file = encode();
        }
        if (file.size > HISTORY_FILE_LIMIT) throw new Error('Training history exceeds the 10 MB restore limit.');
        return {file,omittedUndo:true};
    }
}
