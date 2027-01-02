import { addDays } from '../core/TrainingSchedule.js';
import { muscleSummary, checkedByMuscle, loggingCoverage } from '../core/TrainingStats.js';
import { Modal } from './Modal.js';
import { actualRir, phaseLabel, setResult, isWorking } from '../core/SetRecord.js';
import { watchCandidates } from '../core/GarminFit.js';
import { watchChoices } from '../core/GarminSets.js';
import { HISTORY_FILE_LIMIT } from '../core/WorkoutEngine.js';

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
                if (file.size > HISTORY_FILE_LIMIT) throw new Error('Choose a backup under 10 MB.');
                if (!window.confirm('Restore your training history, active workout and calendar on this device?')) return;
                await engine.restoreHistory(await file.text());
                await this.open();
                status.textContent = 'Training history restored.';
            } catch (error) {
                status.textContent = file.size > HISTORY_FILE_LIMIT || error.message.startsWith('Restore requires') ? error.message :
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
        const exportStatus = document.createElement('p');
        exportStatus.className = 'history-intro';
        exportStatus.setAttribute('role','status');
        privacy.after(exportStatus);
        this.panel.querySelector('.export-history').onclick = async () => {
            exportStatus.textContent = '';
            try {
                const {file,omittedUndo} = await engine.historyFile();
                const url = URL.createObjectURL(file);
                const link = document.createElement('a');
                link.href = url;
                link.download = `training-history-${engine.storage.getDateKey()}.json`;
                link.click();
                setTimeout(() => URL.revokeObjectURL(url), 10000);
                if (omittedUndo) exportStatus.textContent =
                    'All training and your current calendar are included. Some Calendar Undo history was omitted to fit the 10 MB restore limit.';
            } catch (error) { exportStatus.textContent = 'Export failed. ' + error.message; }
            if (exportStatus.textContent && !this.panel.hidden) exportStatus.scrollIntoView({block:'nearest'});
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
            const watchOnly=log.sets.every(set=>set.source==='garmin');
            row.className='history-exercise';
            row.textContent = prefix + (entry?.name || log.exercise_id) + label;
            const sets = document.createElement('ol');
            sets.className = 'logged-sets';
            log.sets.forEach((set,index) => {
                const line = document.createElement('li');
                const label = document.createElement('span');
                label.textContent = phaseLabel(log.sets,index);
                const rir = document.createElement('small');
                rir.textContent = (!watchOnly && set.source==='garmin' ? 'Garmin · ' : '') + (actualRir(set) || 'RIR unreported');
                if (!watchOnly || actualRir(set)) label.append(rir);
                const result = document.createElement('strong');
                result.textContent = setResult(set,entry?.paired,entry?.addedLoad);
                line.append(label,result);
                sets.append(line);
            });
            details.append(row,sets);
        };

        const appendReview = (details,rows,message,workout) => {
            const note=document.createElement('p');
            note.textContent=message;
            details.append(note);
            const form=document.createElement('form');
            form.className='watch-review';
            const controls=[];
            rows.forEach((row,index) => {
                const options=workout && watchChoices(this.engine,data.active,workout,data.logs,row);
                const line=document.createElement(options?.size ? 'label' : 'p');
                const candidates=watchCandidates(row);
                const name=candidates.length===1 ? this.engine.exerciseLibrary[candidates[0]]?.name :
                    candidates.length ? 'Check variation' : 'Unmatched exercise';
                const result=row.kg==null ? row.reps+' reps · load unavailable' : row.kg+' kg × '+row.reps;
                const phase = row.phase==='warmup' ? 'Warm-up' : row.position && 'Working '+row.position;
                line.textContent=[name,phase].filter(Boolean).join(' · ')+' · ';
                const value=document.createElement('span');
                value.textContent=result;
                line.append(value);
                if (options?.size) {
                    const select=document.createElement('select');
                    select.name=String(index);
                    select.append(new Option('Keep unassigned',''));
                    for (const [key,item] of options) {
                        const slot=item.phase==='warmup' ? 'Warm-up' : 'Working '+item.position;
                        select.append(new Option(this.engine.exerciseLibrary[item.id].name+' · '+slot,key));
                    }
                    controls.push(select);
                    line.append(select);
                }
                form.append(line);
            });
            if (controls.length) {
                const save=document.createElement('button'), status=document.createElement('p');
                status.setAttribute('role','status');
                save.className='watch-action';
                save.type='submit';
                save.textContent='Save matches';
                save.disabled=true;
                form.onchange=()=>{
                    const values=controls.map(c=>c.value).filter(Boolean);
                    const repeated=values.length!==new Set(values).size;
                    save.disabled=!values.length || repeated;
                    status.textContent=repeated ? 'Choose a different position for each set.' : '';
                };
                form.onsubmit=async event=>{
                    event.preventDefault();
                    if (save.disabled) return;
                    save.disabled=true;
                    const choices=Object.fromEntries(controls.filter(c=>c.value).map(c=>[c.name,c.value]));
                    const saved=await this.engine.matchWatchSets(workout,choices);
                    if (!form.isConnected || this.panel.hidden) return;
                    if (saved) return this.open(null,workout.id);
                    status.textContent='Check your choices or reopen History to see the latest sets.';
                    save.disabled=false;
                };
                form.append(save,status);
            }
            details.append(form);
        };
        const pending=Object.entries(data.active?.garminPending || {}).filter(([,a])=>a.sets.length)
            .sort(([,a],[,b])=>b.started.localeCompare(a.started));
        for (const [id,activity] of pending) {
            const details=document.createElement('details'), summary=document.createElement('summary');
            const when=new Date(activity.started).toLocaleString(undefined,{month:'short',day:'numeric',hour:'2-digit',minute:'2-digit'});
            summary.textContent='Garmin strength · '+when+' · Review match';
            details.append(summary);
            const recording=this.engine.garminActivities.find(a=>a.kind==='strength' && a.id===id);
            if (recording) {
                const link=document.createElement('button');
                link.type='button';
                link.className='watch-action';
                link.textContent='Link to a workout';
                link.onclick=()=>window.dispatchEvent(new CustomEvent('garmin:review_strength',{detail:id}));
                details.append(link);
            }
            appendReview(details,activity.sets,'These sets stay out of working targets until linked to a workout.'+
                (recording ? '' : ' Sync Garmin to review the match.'));
            list.append(details);
        }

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
        if (!data.workouts.length && !unfinished.length && !pending.length) list.textContent = 'No sessions recorded yet. Check at least half a workout’s exercises, select Finish, or record a past gym session from Calendar.';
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
            const when=new Date(workout.sessionId ? workout.sessionId+'T12:00:00' : workout.completedAt)
                .toLocaleDateString(undefined,{month:'short',day:'numeric',year:'numeric'});
            const manual=workout.source==='manual_backfill';
            const checked=workout.completedExercises+'/'+workout.totalExercises+' checked';
            const work=session.reduce((n,log)=>n+log.sets.filter(isWorking).length,0);
            const status=workout.watchStrength ? ['Garmin',work+' working '+(work===1?'set':'sets'),checked,
                workout.watchReview?.length && 'Review sets'].filter(Boolean).join(' · ') :
                manual ? 'Recorded retrospectively · Sets not supplied' : checked+' · '+this.engine.getSessionStatus(workout.day,workout.cycleId);
            summary.textContent=workout.title+' · '+when;
            const info=document.createElement('small');
            info.textContent=status+(data.active?.training?.[id]?.easy ? ' · Lighter workout' : '');
            summary.append(info);
            details.append(summary);
            if (workout.watchStrength) {
                const note=document.createElement('p');
                note.textContent=[manual && 'Recorded retrospectively.',
                    workout.watchSetCount==null ? 'Garmin set details unavailable. Sync again to check the original watch file.' :
                    !workout.watchSetCount ? 'No recorded reps in the Garmin file.' :
                    'Garmin sets have no reported RIR. Saved phone entries take priority.'].filter(Boolean).join(' ');
                details.append(note);
            } else if (!workout.exercises) {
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
            if (workout.watchReview?.length) {
                const review=()=>appendReview(details,workout.watchReview,
                    'Review Garmin sets. Only match sets you recognize. Unassigned sets stay out of volume and targets.',workout);
                if (details.open) review();
                else details.addEventListener('toggle',review,{once:true});
            }
            list.append(details);
        }
    }
}
