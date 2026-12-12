import { addDays } from '../core/TrainingSchedule.js';
import { muscleVolume, checkedByMuscle } from '../core/TrainingStats.js';
import { Modal } from './Modal.js';
import { describeSet } from '../core/SetRecord.js';

export class HistoryPanel {
    constructor(engine) {
        this.engine = engine;
        this.panel = document.createElement('section');
        this.panel.className = 'history-panel';
        this.panel.innerHTML = `<div class="history-head"><h2>Training history</h2><button aria-label="Close history"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="m6 6 12 12M18 6 6 18"/></svg></button></div><p class="history-intro">Sessions and sets saved on this device. Finish confirms unskipped exercises; a counted session may still be editable today.</p><button class="export-history">Export history</button><div class="history-list"></div>`;
        this.volume = document.createElement('details');
        this.volume.className = 'muscle-volume';
        this.volume.innerHTML = `<summary>Training by muscle</summary>
            <label>Show <select name="metric"><option value="sets">Working sets</option><option value="checks">Checked exercises</option></select></label>
            <label>Compare <select aria-label="Volume period">${[7,14,28,90].map(days =>
                `<option value="${days}" ${days === 28 ? 'selected' : ''}>${days} days</option>`).join('')}</select> with the previous period</label>
            <p class="history-intro">Warm-ups and ramp-ups are excluded. Untyped older sets count as working sets. Checks alone give no set count.</p>
            <div aria-live="polite"></div>`;
        this.panel.querySelector('.history-list').before(this.volume);
        const privacy = document.createElement('p');
        privacy.className = 'history-intro';
        privacy.textContent = 'Export downloads a readable JSON file with workout dates, sets and your schedule. Keep it private. It excludes Coach messages, API keys and connection credentials.';
        this.panel.querySelector('.export-history').after(privacy);
        this.panel.querySelector('.history-list').after(this.panel.querySelector('.export-history'), privacy);
        document.body.append(this.panel);
        this.modal = new Modal(this.panel, () => this.modal.close(), 'Training history', () => this.open());
        this.panel.querySelector('.history-head button').onclick = () => this.modal.close();
        document.getElementById('history-btn').onclick = () => this.open();
        this.panel.querySelector('.export-history').onclick = async () => {
            try {
                const data = await engine.exportHistory();
                const url = URL.createObjectURL(new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' }));
                const link = document.createElement('a');
                link.href = url;
                link.download = `training-history-${engine.storage.getDateKey()}.json`;
                link.click();
                setTimeout(() => URL.revokeObjectURL(url), 10000);
            } catch (error) { this.panel.querySelector('.history-intro').textContent = `Export failed: ${error.message}`; }
        };
    }

    async open() {
        this.modal.open();
        const list = this.panel.querySelector('.history-list');
        list.textContent = 'Loading sessions…';
        try {
            const data = await this.engine.exportHistory();
            const period = this.volume.querySelector('[aria-label="Volume period"]');
            const metric = this.volume.querySelector('[name="metric"]');
            const renderVolume = () => {
                const target = this.volume.querySelector('div');
                const today = this.engine.storage.getDateKey();
                const start = addDays(today, 1 - Number(period.value));
                const checks = metric.value === 'checks';
                this.volume.querySelector('p').textContent = checks
                    ? 'Each checked exercise counts once for its primary muscle, with or without weights. Finish checks only unskipped exercises.'
                    : 'Warm-ups and ramp-ups are excluded. Untyped older sets count as working sets. Checks alone give no set count.';
                const rows = (checks ? checkedByMuscle : muscleVolume)(data, this.engine.exerciseLibrary || {}, today, Number(period.value));
                if (!rows.length) {
                    target.textContent = checks ? 'No exercise checks in either period.' : 'No working sets logged in either period. Log a set from an exercise to start comparing.';
                    return;
                }
                target.innerHTML = '<table><thead><tr><th>Muscle</th><th>Latest</th><th>Prior</th><th>Change</th></tr></thead><tbody></tbody></table>';
                const recorded = data.workouts.filter(w => w.sessionId >= start && w.sessionId <= today);
                const logged = new Set(data.logs.filter(l => l.sets.length).map(l => l.workout_id || l.session_id));
                if (!checks && recorded.length) {
                    const coverage = document.createElement('p');
                    coverage.className = 'history-intro';
                    const count = recorded.filter(w => logged.has(w.id || `${w.cycleId}:${w.day}`)).length;
                    coverage.textContent = `${count} of ${recorded.length} recorded workouts have set logs in the latest period.`;
                    target.prepend(coverage);
                }
                const body = target.querySelector('tbody');
                for (const { muscle, current, prior } of rows) {
                    const row = body.insertRow();
                    const label = muscle.replaceAll('_', ' ').replace(/^./, c => c.toUpperCase());
                    for (const value of [label, current, prior, (current > prior ? '+' : '') + (current - prior)]) {
                        row.insertCell().textContent = value;
                    }
                }
            };
            metric.onchange = period.onchange = renderVolume;
            renderVolume();
            list.replaceChildren();
            const archived = (data.active?.schedule?.entries || []).filter(entry => entry.archivedByRestart && entry.status === 'started')
                .sort((a, b) => b.date.localeCompare(a.date));
            if (!data.workouts.length && !archived.length) list.textContent = 'No sessions recorded yet. Check at least half a workout’s exercises, select Finish, or record a past gym session from Calendar.';
            for (const workout of data.workouts) {
                const details = document.createElement('details');
                const summary = document.createElement('summary');
                summary.textContent = `${workout.title} · ${new Date(workout.completedAt).toLocaleDateString()} · ${workout.source === 'manual_backfill' ? 'Recorded retrospectively · Sets not supplied' : `${workout.completedExercises}/${workout.totalExercises} checked · ${this.engine.getSessionStatus(workout.day, workout.cycleId)}`}`;
                details.append(summary);
                if (!workout.exercises) {
                    const note = document.createElement('p');
                    note.textContent = workout.source === 'manual_backfill' ? 'You recorded this session as performed. No sets or exercise checks were added.' : 'This older session has a completion count only.';
                    details.append(note);
                }
                for (const index of (workout.order || (workout.exercises || []).map((_, i) => i))) {
                    const exercise = workout.exercises[index];
                    const row = document.createElement('p');
                    const checked = workout.done?.[workout.day]?.[`ex-${workout.day}-${index}`];
                    const log = data.logs.find(l => l.workout_id === `${workout.cycleId}:${workout.day}` && l.exercise_id === exercise._exerciseId);
                    row.textContent = workout.skippedSlots?.includes(index) ? `${exercise.name} · Skipped` : `${checked ? '✓ ' : ''}${exercise.name} · ${log?.sets.map(describeSet).join(' / ') || 'No sets logged'}`;
                    details.append(row);
                }
                list.append(details);
            }
            for (const entry of archived) {
                const details = document.createElement('details');
                const summary = document.createElement('summary');
                summary.textContent = `${entry.title} · ${new Date(`${entry.date}T12:00:00`).toLocaleDateString()} · Saved sets`;
                details.append(summary);
                for (const log of data.logs.filter(log => log.session_id === entry.id && log.sets.length)) {
                    const row = document.createElement('p');
                    const name = this.engine.exerciseLibrary?.[log.exercise_id]?.name || log.exercise_id;
                    row.textContent = `${name} · ${log.sets.map(describeSet).join(' / ')}`;
                    details.append(row);
                }
                list.append(details);
            }
        } catch (error) { list.textContent = `History could not be loaded: ${error.message}`; }
    }
}
