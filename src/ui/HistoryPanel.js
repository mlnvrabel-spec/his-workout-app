import { addDays } from '../core/TrainingSchedule.js';
import { muscleSummary, checkedByMuscle, loggingCoverage } from '../core/TrainingStats.js';
import { Modal } from './Modal.js';
import { actualRir, phaseLabel, setResult } from '../core/SetRecord.js';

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
            <p class="history-intro">Primary muscles only. A check or Finish estimates prescribed sets when no working sets were logged. Any logged work replaces that estimate. Warm-ups and prep sets are excluded.</p>
            <div aria-live="polite"></div>`;
        this.panel.querySelector('.history-list').before(this.volume);
        const privacy = document.createElement('p');
        privacy.className = 'history-intro';
        privacy.textContent = 'Export downloads a readable JSON file with workout dates, sets and your schedule. Keep it private. It excludes setup notes, Coach messages, API keys and connection credentials.';
        this.panel.querySelector('.export-history').after(privacy);
        this.panel.querySelector('.history-list').after(this.panel.querySelector('.export-history'), privacy);
        const restore = document.createElement('details');
        restore.className = 'lift-history';
        restore.innerHTML = `<summary>Restore a backup</summary>
            <p>Use your own exported JSON on a fresh installation. Existing history and calendar changes are protected.</p>
            <input type="file" accept=".json,application/json" aria-label="Choose a training backup">
            <p role="status"></p>`;
        this.panel.append(restore);
        const input = restore.querySelector('input');
        const status = restore.querySelector('[role=status]');
        input.onchange = async () => {
            const file = input.files[0];
            if (!file) return;
            input.disabled = true;
            status.textContent = '';
            try {
                if (file.size > 10_000_000) throw new Error('Choose a backup under 10 MB.');
                if (!window.confirm('Restore your training history, active workout and calendar on this device?')) return;
                await engine.restoreHistory(await file.text());
                await this.open();
                status.textContent = 'Training history restored.';
            } catch (error) {
                status.textContent = error.message.startsWith('Restore requires') ? error.message :
                    'Could not restore this file. Choose an unmodified backup from this app.';
            } finally {
                input.value = '';
                input.disabled = false;
            }
        };
        document.body.append(this.panel);
        this.modal = new Modal(this.panel, () => this.modal.close(), 'Training history', () => this.open());
        this.panel.querySelector('.history-head button').onclick = () => this.modal.close();
        document.getElementById('history-btn').onclick = () => this.open();
        window.addEventListener('history:restore', async () => {
            await this.open();
            restore.open = true;
            input.focus();
            restore.scrollIntoView({block:'center'});
        });
        window.addEventListener('history:session', event => this.open(null,event.detail));
        window.addEventListener('history:volume', event => this.open(event.detail));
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

    async open(selectedMuscle, selectedSession) {
        this.modal.open();
        const list = this.panel.querySelector('.history-list');
        list.textContent = 'Loading sessions…';
        try {
            const data = await this.engine.exportHistory();
            const period = this.volume.querySelector('[aria-label="Volume period"]');
            const metric = this.volume.querySelector('[name="metric"]');
            const snapshot = this.engine.trainingStatsSnapshot(data);
            if (selectedMuscle) {
                this.volume.open = true;
                metric.value = 'sets';
                period.value = '28';
            }
            const renderVolume = () => {
                const target = this.volume.querySelector('div');
                const today = this.engine.storage.getDateKey();
                const start = addDays(today, 1 - Number(period.value));
                const checks = metric.value === 'checks';
                this.volume.querySelector('p').textContent = checks
                    ? 'Each checked exercise counts once for its primary muscle, with or without weights. Finish checks only unskipped exercises.'
                    : 'Primary muscles only. A check or Finish estimates prescribed sets when no working sets were logged. Any logged work replaces that estimate. Warm-ups and prep sets are excluded.';
                const rows = (checks ? checkedByMuscle : muscleSummary)(snapshot, this.engine.exerciseLibrary || {}, today, Number(period.value));
                if (!rows.length) {
                    target.textContent = checks ? 'No exercise checks in either period.' : 'No working sets in either period.';
                    return;
                }
                target.innerHTML = `<table><thead><tr><th>Muscle</th><th>${checks ? 'Latest' : 'Logged'}</th><th>Prior</th><th>Change</th></tr></thead><tbody></tbody></table>`;
                const recorded = data.workouts.filter(w => w.sessionId >= start && w.sessionId <= today);
                const logged = new Set(data.logs.filter(l => l.sets.length).map(l => l.workout_id || l.session_id));
                if (!checks) {
                    const coverage = document.createElement('p');
                    coverage.className = 'history-intro';
                    const count = recorded.filter(w => logged.has(w.id || `${w.cycleId}:${w.day}`)).length;
                    const actual = loggingCoverage(snapshot,start,today);
                    coverage.textContent = [
                        actual.checked && `Working sets logged for ${actual.logged} of ${actual.checked} checked exercises.`,
                        recorded.length && `Set logs in ${count} of ${recorded.length} recorded ${recorded.length === 1 ? 'workout' : 'workouts'}.`,
                        'Change compares logged sets only. Logging can vary between periods.'
                    ].filter(Boolean).join(' ');
                    target.prepend(coverage);
                }
                const body = target.querySelector('tbody');
                for (const { muscle, current, prior, estimated, priorEstimated, frequency, last, sources } of rows) {
                    const row = body.insertRow();
                    if (muscle === selectedMuscle) row.className = 'selected-muscle';
                    const label = muscle.replaceAll('_', ' ').replace(/^./, c => c.toUpperCase());
                    const now = current - (estimated || 0), then = prior - (priorEstimated || 0);
                    for (const value of [label, now, then, (now > then ? '+' : '') + (now - then)]) {
                        row.insertCell().textContent = value;
                    }
                    if (!checks && sources.length) {
                        const details = document.createElement('details');
                        details.className = 'volume-sources';
                        details.open = muscle === selectedMuscle;
                        const heading = document.createElement('summary');
                        heading.textContent = `Estimates · ${estimated} latest · ${priorEstimated} prior`;
                        heading.setAttribute('aria-label', label + ' · ' + heading.textContent);
                        details.append(heading);
                        for (const source of sources) {
                            const line = document.createElement('p');
                            const date = new Date(source.date+'T12:00:00').toLocaleDateString(undefined,{month:'short',day:'numeric'});
                            const name = this.engine.exerciseLibrary[source.id]?.name || source.id;
                            line.textContent = `${date} · ${name} · ${source.total} ${source.estimated?'estimated':'logged'}`;
                            details.append(line);
                        }
                        const cell = body.insertRow().insertCell();
                        cell.colSpan = 4;
                        cell.append(details);
                    }
                    if (!checks && (last || priorEstimated)) {
                        const note = body.insertRow().insertCell();
                        note.colSpan = 4;
                        note.className = 'history-intro';
                        note.textContent = [last && frequency.toFixed(1) + '× / week', last && 'Last ' +
                            new Date(last+'T12:00:00').toLocaleDateString(undefined,{month:'short',day:'numeric'}),
                            !sources.length && priorEstimated && priorEstimated + ' estimated prior'
                        ].filter(Boolean).join(' · ');
                    }
                }
            };
            metric.onchange = period.onchange = renderVolume;
            renderVolume();
            if (selectedMuscle) {
                const target = this.volume.querySelector('.volume-sources[open]') || this.volume.querySelector('.selected-muscle') || this.volume.querySelector('summary');
                target.scrollIntoView({block:'center'});
            }
            this.renderSessions(list, data, selectedSession);
            if (selectedSession) list.querySelector('details[open] > summary')?.focus();
        } catch (error) { list.textContent = `History could not be loaded: ${error.message}`; }
    }

    renderSessions(list, data, selectedSession) {
        list.replaceChildren();
        const grouped = new Map();
        for (const log of data.logs) {
            if (!log.sets.length) continue;
            const id = log.workout_id || log.session_id;
            if (!grouped.has(id)) grouped.set(id, []);
            grouped.get(id).push(log);
        }
        const appendLog = (details, log, prefix = '') => {
            const row = document.createElement('p');
            const entry = this.engine.exerciseLibrary?.[log.exercise_id];
            const mode = data.active?.training?.[log.session_id];
            const label = mode?.practice?.includes(log.exercise_id) ? ' · Technique only' :
                mode?.clean?.includes(log.exercise_id) ? ' · Effort confirmed' : '';
            row.textContent = prefix + (entry?.name || log.exercise_id) + label;
            const sets = document.createElement('ol');
            sets.className = 'logged-sets';
            log.sets.forEach((set,index) => {
                const line = document.createElement('li');
                const label = document.createElement('span');
                label.textContent = phaseLabel(log.sets,index);
                const rir = document.createElement('small');
                rir.textContent = actualRir(set) || 'RIR unreported';
                label.append(rir);
                const result = document.createElement('strong');
                result.textContent = setResult(set,entry?.paired,entry?.addedLoad);
                line.append(label,result);
                sets.append(line);
            });
            details.append(row,sets);
        };

        // A saved set can precede qualification, survive Undo or belong to a retired cycle.
        const recorded = new Set(data.workouts.map(w => w.id || `${w.cycleId}:${w.day}`));
        const entries = new Map((data.active?.schedule?.entries || []).filter(e => e.kind === 'gym').map(e => [e.id,e]));
        const unfinished = [];
        for (const [id, logs] of grouped) {
            if (recorded.has(id)) continue;
            const entry = entries.get(id);
            const title = entry?.title || this.engine.protocolData.find(day => day.id === logs[0].day_id)?.title || 'Workout';
            const active = entry?.status === 'started' && !entry.archivedByRestart && entry.cycleId === data.active?.cycleId;
            const date = entry?.date ? new Date(entry.date+'T12:00:00') : new Date(logs[0].sets[0].timestamp);
            unfinished.push({title, active, date, logs});
        }
        unfinished.sort((a,b) => Number(b.active) - Number(a.active) || b.date - a.date);
        if (!data.workouts.length && !unfinished.length) list.textContent = 'No sessions recorded yet. Check at least half a workout’s exercises, select Finish, or record a past gym session from Calendar.';
        for (const {title, active, date, logs} of unfinished) {
            const details = document.createElement('details');
            const summary = document.createElement('summary');
            const when = Number.isFinite(date.getTime()) ? date.toLocaleDateString() : 'Date unknown';
            summary.textContent = `${title} · ${when} · ${active ? 'In progress' : 'Saved sets'}`;
            details.append(summary);
            for (const log of logs) appendLog(details, log);
            list.append(details);
        }
        for (const workout of data.workouts) {
            const id = workout.id || `${workout.cycleId}:${workout.day}`;
            const session = grouped.get(id) || [];
            const details = document.createElement('details');
            if (selectedSession === id) details.open = true;
            const summary = document.createElement('summary');
            summary.textContent = `${workout.title} · ${new Date(workout.completedAt).toLocaleDateString()} · ${workout.source === 'manual_backfill' ? 'Recorded retrospectively · Sets not supplied' : `${workout.completedExercises}/${workout.totalExercises} checked · ${this.engine.getSessionStatus(workout.day, workout.cycleId)}`}`;
            if (data.active?.training?.[id]?.easy) summary.textContent += ' · Lighter workout';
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
                const match = session.findIndex(l => l.exercise_id === exercise._exerciseId);
                const log = match < 0 || workout.skippedSlots?.includes(index) ? null : session.splice(match,1)[0];
                if (log) appendLog(details,log,checked ? '✓ ' : '');
                else {
                    row.textContent = workout.skippedSlots?.includes(index) ? `${exercise.name} · Skipped` : `${checked ? '✓ ' : ''}${exercise.name} · No sets logged`;
                    details.append(row);
                }
            }
            for (const log of session) appendLog(details, log, 'Also performed · ');
            list.append(details);
        }
    }
}
