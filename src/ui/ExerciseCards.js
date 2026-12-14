import { bindSheetDismiss } from './Modal.js';
import { icon } from './Icons.js';
import { nextSet, setTypes, typeOfSet, isWorking } from '../core/SetRecord.js';
const escapeHTML = value => String(value ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));

export function setGuidance(exercise, previous, sets) {
    const target = String(exercise.rir).match(/\d+/g)?.map(Number);
    const range = String(exercise.reps).match(/\d+/g)?.map(Number);
    const top = range?.at(-1);
    const baseline = 'Choose a load that fits today’s effort and rep range.';
    if (!target || !top) return baseline;
    const current = sets.at(-1);
    const last = previous[sets.length];
    const short = current?.reps < range[0] ? current : sets.length < exercise.sets && last?.reps < range[0] ? last : null;
    if (short) {
        const when = short === current ? 'This set' : 'Last time';
        const advice = short === current && sets.length >= exercise.sets
            ? 'Consider a lighter load next session.' : 'Consider a lighter load today.';
        return `${when} · ${short.reps} reps at ${short.weight_kg} kg, below ${exercise.reps}. ${advice}`;
    }
    if (sets.length >= exercise.sets || !last) return baseline;
    const atTarget = set => set.rpe_source === 'reported' && Number.isFinite(set.rpe) && 10 - set.rpe >= target[0];
    const prior = previous[sets.length - 1];
    if (current && (current.weight_kg !== prior?.weight_kg || current.reps < prior?.reps
        || (current.rpe_source === 'reported' && !atTarget(current)))) return baseline;
    if (!current && previous.length === exercise.sets && previous.every(s => s.reps >= top)) {
        if (previous.every(atTarget)) return 'All working sets reached the top with enough reps in reserve. If ready, try the smallest load increase.';
        if (previous.every(s => atTarget(s) || s.rpe_source === 'unreported')) {
            return `All working sets reached ${top}. Only try the smallest load increase if you kept ${exercise.rir} RIR.`;
        }
    }
    if (last.reps < top && (atTarget(last) || last.rpe_source === 'unreported')) {
        const why = atTarget(last) ? `Last time you had ${10 - last.rpe} RIR.` : `Last time · ${last.reps} reps.`;
        return `${why} Try ${last.reps + 1} reps if you can keep ${exercise.rir} RIR.`;
    }
    return `Aim for ${exercise.reps} reps at ${exercise.rir} RIR. Adjust the load to how you feel today.`;
}

export class ExerciseCards {
    constructor(cards, engine, motionCurve = 'var(--ease)') {
        this.cards = cards;
        this.engine = engine;
        this.motionCurve = motionCurve;
    }

    render(day, workout, doneIds, expandedCardId, onToggleCard, onCloseCard) {
        if (this.cards) this.cards.innerHTML = '';

        const order = this.engine?.getExerciseOrder?.(day) || workout.exercises.map((_, index) => index);
        order.forEach((index, position) => {
            const exercise = workout.exercises[index];
            const id = `ex-${day}-${index}`;
            const isDone = doneIds.includes(id);
            const cardWrap = this.createCard(day, workout, exercise, index, id, isDone, expandedCardId === id);
            if (!this.cards) return;
            (cardWrap.querySelector('.ex-number') || cardWrap.querySelector('.ex-num')).textContent = position + 1;
            this.cards.appendChild(cardWrap);
            this.bindCardInteractions(cardWrap, onToggleCard, onCloseCard);
        });

        this.cards?.classList.toggle('is-completed-workout', Boolean(this.engine?.isDaySealed?.(day)));
        this.renderFinishButton(this.engine?.getCompletionSummary?.(day));
    }

    createCard(day, workout, exercise, index, id, isDone, isExpanded) {
        const finished = this.engine?.isDaySealed?.(day);
        const skipped = finished ? this.engine?.getDaySummary?.(day)?.skippedSlots?.includes(index) : this.engine?.isSkipped?.(day,index);
        const originalExerciseId = this.engine?.rawWorkouts?.[day]?.exercises?.[index]?.id;
        const isCustom = originalExerciseId && exercise._exerciseId !== originalExerciseId;
        const setPrescription = typeof exercise.sets === 'string'
            ? exercise.sets
            : `${exercise.sets}&times;${exercise.reps || ''}`;
        const technique = exercise.technique?.map((tip, tipIndex) => `<li><div class="step-n">${tipIndex + 1}</div><div class="detail-text">${tip}</div></li>`).join('') || '';
        const mistakes = exercise.mistakes?.map(mistake => `<li><div class="mistake-x">&times;</div><div class="detail-text">${mistake}</div></li>`).join('') || '';
        const alternatives = finished ? [] : this.engine?.getSwapOptions?.(exercise._exerciseId) || [];
        const swapIndicator = alternatives.length
            ? `<span class="swap-indicator" aria-label="Alternatives available">${icon('swap')}</span>`
            : '';
        const originalName = isCustom ? (this.engine?.exerciseLibrary?.[originalExerciseId]?.name || originalExerciseId) : '';
        const customTag = isCustom ? `<div class="ex-custom-tag">&#8634; ${originalName}</div>` : '';
        const cardWrap = document.createElement('div');

        cardWrap.id = id;
        cardWrap.className = `card-wrapper ${isDone ? 'done' : ''} ${isCustom ? 'custom' : ''} ${isExpanded ? 'active' : ''}`;
        cardWrap.dataset.idx = index;
        cardWrap.dataset.exname = exercise.name;
        cardWrap.innerHTML = `
            <div class="swipe-bg" aria-hidden="true">
                <span>${icon('swap')}Machine busy</span>
                <span>${skipped ? icon('restore')+'Restore' : icon('skip')+'Skip today'}</span>
            </div>
            <div class="card" data-id="${id}" style="transition: transform 0.25s ${this.motionCurve}, opacity 0.25s ${this.motionCurve}">
                <div class="card-head">
                    ${!finished ? `<button type="button" class="ex-num reorder-handle" aria-label="Actions for ${escapeHTML(exercise.name)}" aria-expanded="false" title="Exercise actions; arrow keys move unfinished exercises"><span class="ex-number">${index + 1}</span></button>` : `<div class="ex-num">${index + 1}</div>`}
                    <button type="button" class="ex-info" aria-expanded="${isExpanded}" aria-controls="details-${id}" aria-label="${escapeHTML(exercise.name)} details">
                        <div class="ex-name">${exercise.name}</div>
                        ${customTag}
                        ${skipped ? '<span class="skip-label">Skipped today</span>' : ''}
                        <div class="ex-meta"  ${skipped ? 'hidden' : ''}>
                            <span class="pill sets">${setPrescription}</span>
                            <span class="pill rir-${exercise.rirClass}">RIR ${exercise.rir}</span>
                            <span class="pill sets rest">${exercise.rest} rest</span>
                            ${swapIndicator}
                        </div>
                    </button>
                    <button type="button" class="check-wrap" ${skipped ? 'disabled' : ''} aria-label="${escapeHTML(exercise.name)} completed" aria-pressed="${isDone}" ${finished ? 'disabled' : ''}><span class="check-box"><svg viewBox="0 0 24 24" aria-hidden="true"><path pathLength="1" d="M4 12.5 9.5 18 20 6.5" /></svg></span></button>
                </div>
                <dialog class="card-details exercise-sheet" id="details-${id}" aria-label="${escapeHTML(exercise.name)}">
                    <div class="sheet-heading"><h2>${escapeHTML(exercise.name)}</h2><button type="button" data-sheet-close aria-label="Close exercise">${icon('close')}</button></div>
                    <div class="details-inner">
                    <p class="sheet-plan">${setPrescription} · ${exercise.rir} RIR · ${exercise.rest} rest</p>
                    ${skipped && !finished ? '<button type="button" data-skip>Restore exercise</button>' : this.renderLogForm(exercise, finished, alternatives)}
                    <details class="technique-disclosure"><summary>Technique & guidance</summary><div class="technique-content">
                    ${exercise.technique ? `<div class="detail-section"><span class="detail-label tech">Technique</span><ul class="detail-list">${technique}</ul></div>` : ''}
                    ${exercise.mistakes ? `<div class="detail-section"><span class="detail-label warn">Common Mistakes</span><ul class="detail-list">${mistakes}</ul></div>` : ''}
                    ${exercise.visualization ? `<div class="detail-section"><span class="detail-label viz">${exercise.visualization}</span><p class="detail-text" style="color:var(--text1)">${exercise.vizText || ''}</p></div>` : ''}
                    </div></details>
                    ${!finished && !skipped ? '<button class="sheet-complete" type="button">Complete exercise</button>' : ''}
                </div></dialog>
            </div>
            ${!finished ? `<div class="reorder-options" hidden><button type="button" data-skip>${skipped ? 'Restore exercise' : 'Skip today'}</button><button type="button" class="machine-busy" data-busy hidden aria-label="Machine busy for ${escapeHTML(exercise.name)}. Find a later position">Machine busy</button><button type="button" data-move="-1" ${isDone ? 'disabled' : ''}>Move up</button><button type="button" data-move="1" ${isDone ? 'disabled' : ''}>Move down</button>${alternatives.map(option => `<button type="button" data-replace-exercise="${escapeHTML(option.id)}">Use ${escapeHTML(option.name)}</button>`).join('')}<p class="reorder-note" ${isDone ? '' : 'hidden'}>Uncheck this exercise to move it. A replacement starts unchecked.</p></div>` : ''}`;

        this.updateBusyButton(cardWrap, this.engine?.busySlots?.(day) || []);
        return cardWrap;
    }

    updateBusyButton(card, movable) {
        const button = card.querySelector('[data-busy]');
        if (!button) return;
        const slot = Number(card.dataset.idx);
        button.hidden = !movable.slice(0, -1).includes(slot);
        const skipped = !!card.querySelector('.skip-label');
        card.classList.toggle('is-skipped', skipped);
        card.querySelector('.reorder-options [data-skip]').hidden = !skipped && !movable.includes(slot);
    }

    bindCardInteractions(cardWrap, onToggleCard, onCloseCard) {
        const sheet = cardWrap.querySelector('.exercise-sheet');
        bindSheetDismiss(sheet, () => onToggleCard(cardWrap));
        sheet.addEventListener('pointerdown', event => {
            event.stopPropagation();
            // Keep the numeric field focused while a tap submits its form.
            const save = event.target.closest('.save-set-btn');
            if (save && document.activeElement?.matches('input') && document.activeElement.form === save.form) {
                event.preventDefault();
            }
        });
        sheet.addEventListener('cancel', event => { event.preventDefault(); onToggleCard(cardWrap); });
        sheet.addEventListener('click', event => {
            if (event.target.closest('[data-sheet-close]') || (event.target === sheet && (event.clientY < sheet.getBoundingClientRect().top || event.clientX < sheet.getBoundingClientRect().left || event.clientX > sheet.getBoundingClientRect().right))) {
                onToggleCard(cardWrap);
            } else if (event.target.closest('.sheet-complete')) {
                onToggleCard(cardWrap);
                cardWrap.querySelector('.check-wrap').click();
            }
        });
        const cardHead = cardWrap.querySelector('.card-head');
        cardHead.addEventListener('click', event => {
            if (event.target.closest('.check-wrap, .machine-busy, .reorder-handle, .reorder-options')) return;
            if (cardWrap.dataset.swipeHandled === 'true') {
                delete cardWrap.dataset.swipeHandled;
                return;
            }
            event.stopPropagation();
            if (cardWrap.classList.contains('is-skipped')) {
                cardWrap.querySelector('.reorder-handle')?.click();
                return;
            }
            onToggleCard(cardWrap);
        });
        cardWrap.addEventListener('click', event => onCloseCard(cardWrap, event));
    }

    logRow(exercise, set, finished) {
        return `<li><span>${isWorking(set) ? "Set" : setTypes[typeOfSet(set)]} ${set.set_number}${set.rpe_source === 'reported' && Number.isFinite(set.rpe) ? ` · ${10 - set.rpe} RIR` : ''}</span><strong>${set.weight_kg} kg × ${set.reps}</strong>${finished ? '' : `<button type="button" class="edit-set-btn" data-edit-set="${set.set_number}" data-exercise="${escapeHTML(exercise._exerciseId)}" aria-label="Edit ${escapeHTML(exercise.name)} set ${set.set_number}">Edit</button>`}</li>`;
    }

    renderLogForm(exercise, finished, alternatives = this.engine?.getSwapOptions?.(exercise._exerciseId) || []) {
        const sets = this.engine?.getExerciseLogs?.(exercise._exerciseId) || [];
        const previous = this.engine?.getPreviousLog?.(exercise._exerciseId, true);
        const split = this.engine?.protocolData?.find(day => day.id === previous?.day_id)?.title;
        const recent = previous?.sets || [];
        const history = (this.engine?.exerciseHistory?.(exercise._exerciseId) || [])
            .filter(log => log.day_id === this.engine.currentSession.day_id && log.sets.some(isWorking)).slice(0,5);
        const trends = history.length > 1 ? `<details class="lift-history"><summary>Recent working sets · ${history.length} sessions</summary>
            ${history.map(log => {
                const date = new Date(log.sets.at(-1).timestamp).toLocaleDateString(undefined,{month:'short',day:'numeric'});
                const values = log.sets.filter(isWorking).map(s => s.weight_kg + ' kg × ' + s.reps).join(' · ');
                return '<p>' + escapeHTML(date + '  ·  ' + values) + '</p>';
            }).join('')}</details>` : '';
        const { type, match, draft: last } = nextSet(recent, sets);
        const logRows = sets.map(set => this.logRow(exercise, set, finished)).join('');
        const prior = previous?.sets.at(-1);
        const dumbbells = /\b(?:DB|dumbbell)\b/i.test(exercise.name);
        const priorDate = prior?.timestamp && !Number.isNaN(Date.parse(prior.timestamp))
            ? new Date(prior.timestamp).toLocaleDateString(undefined, { month: 'short', day: 'numeric' }) : '';
        return `<section class="set-logging" aria-label="${escapeHTML(exercise.name)} set log">
            <p class="detail-label">${finished ? 'Saved sets' : 'Your sets'}</p>
            ${prior && !finished ? `<p class="previous-set">Previous session${split ? ` · ${escapeHTML(split)}` : ''}${priorDate ? ` · ${escapeHTML(priorDate)}` : ''}</p>
            <ol class="prior-sets">${recent.map((set, i) => `<li><button type="button" data-copy-set="${i}" ${set === match ? 'aria-current="step"' : ''} aria-label="Use ${setTypes[typeOfSet(set)]} set ${i + 1}, ${set.weight_kg} kg, ${set.reps} reps"><span>${isWorking(set) ? "Set" : setTypes[typeOfSet(set)]} ${i + 1}</span>${set.weight_kg} kg × ${set.reps}</button></li>`).join('')}</ol>` : ''}
            ${trends}
            <ol class="logged-sets">${logRows || '<li>No sets logged</li>'}</ol>
            ${finished ? '' : `<form class="set-form" data-next="${sets.length}" data-exercise="${exercise._exerciseId}" novalidate>
                <label class="set-phase">Set type<select name="phase">${Object.entries(setTypes).map(([key,label]) => `<option value="${key}" ${key === type ? 'selected' : ''}>${label}</option>`).join('')}</select></label>
                <label>${dumbbells ? 'Pair · kg' : 'Load · kg'}<input name="weight" type="number" inputmode="decimal" enterkeyhint="next" min="0" max="2000" step="0.25" required value="${last?.weight_kg ?? ''}" aria-label="${escapeHTML(exercise.name)} ${dumbbells ? 'combined pair' : 'load'} in kilograms"></label>
                <label>Reps<input name="reps" type="number" inputmode="numeric" enterkeyhint="done" min="1" max="1000" step="1" required value="${last?.reps ?? ''}" aria-label="${escapeHTML(exercise.name)} repetitions"></label>
                <button type="submit" class="save-set-btn">Log set ${sets.length + 1}</button>
                <div class="set-adjust"><button type="button" data-rep="-1">−1 rep</button><button type="button" data-rep="1">+1 rep</button>
                <label>RIR<select name="rir" aria-label="Actual reps in reserve, optional"><option value="">—</option>${[0,1,2,3,4,5].map(n => `<option>${n}</option>`).join('')}</select></label></div>
                <p class="set-feedback" role="status" aria-live="polite"></p>
            </form><div class="logging-guidance"><p class="progression-cue">${escapeHTML(type === 'work' ? setGuidance(exercise, recent.filter(isWorking), sets.filter(isWorking)) : 'Preparation set · excluded from working volume.')}</p>
            ${dumbbells ? '<p class="load-convention">Dumbbells: enter the combined weight of the pair.</p>' : ''}${alternatives.length ? '<p class="exercise-hint">Tap the number for alternatives. Swipe left to skip or restore, right for Machine busy.</p>' : ''}</div>`}
        </section>`;
    }

    completionSummary(session) {
        const working = this.engine.logs.filter(log => log.session_id === session.id)
            .reduce((count, log) => count + log.sets.filter(isWorking).length, 0);
        const count = session.completedExercises;
        const skipped = session.skippedSlots?.length || 0;
        const next = this.engine.protocolData[this.engine.state.activeDay].title;
        const rolled = session.cycleId !== this.engine.cycleId;
        return `<section class="workout-receipt" aria-labelledby="receipt-title">
            <h2 id="receipt-title">${icon('check')}${escapeHTML(session.title)} complete</h2>
            <p>${count} exercise${count===1?'':'s'}${skipped ? ` · ${skipped} skipped` : ''} · ${working} working set${working===1?'':'s'} logged</p>
            <button type="button" data-continue>Continue to ${escapeHTML(next)}${icon('next')}</button>
            ${rolled ? `<button type="button" id="undo-workout-btn">Undo ${escapeHTML(session.title)} completion<span>Clears checks and keeps saved sets and later progress</span></button>` : ''}
        </section>`;
    }

    renderFinishButton(completion) {
        if (!this.cards) return;
        const actions = document.createElement('div');
        actions.id = 'workout-actions';
        actions.className = 'workout-actions';
        const latest = this.engine?.getLastCompletion?.();
        const summary = this.engine?.getDaySummary?.();
        const day = this.engine?.state.day;
        const title = this.engine?.protocolData?.[day]?.title || 'workout';
        const activeTitle = this.engine?.protocolData?.[this.engine?.state.activeDay]?.title || 'workout';
        const disabled = this.engine?.pending ? 'disabled' : '';
        const sealed = this.engine?.isDaySealed?.(day);
        const allSkipped = !sealed && this.engine?.protocolData?.[day]?.exercises.every((_,i)=>this.engine.isSkipped?.(day,i));
        const canUndoDisplayedDay = sealed && summary?.id === latest?.id;
        if (canUndoDisplayedDay) {
            actions.innerHTML = `<button class="finish-btn finish-btn--undo" id="undo-workout-btn" ${disabled}>Undo ${escapeHTML(latest.title)} completion<span class="action-consequence">Clears exercise checks · Keeps saved sets</span></button>`;
        } else if (sealed) {
            actions.innerHTML = `<button class="finish-btn" id="continue-workout-btn" ${disabled}>Continue ${escapeHTML(activeTitle)}</button>`;
        } else {
            actions.innerHTML = `<button class="finish-btn" id="finish-workout-btn" ${allSkipped ? 'disabled' : disabled}>${this.engine?.pending ? 'Saving workout…' : `Finish ${escapeHTML(title)}`}<span class="action-consequence">${allSkipped ? 'Restore an exercise to finish' : 'Marks all unskipped exercises complete'}</span></button>`;
        }
        if (summary) actions.insertAdjacentHTML('afterbegin', `<p class="workout-state-label" role="status">${escapeHTML(this.engine?.getSessionStatus?.(day) || 'Recorded')}</p>`);
        if (!sealed && this.engine?.state.orderUndo?.[day]) actions.innerHTML += '<button type="button" class="undo-order-btn">Undo exercise order</button>';
        const existing = document.getElementById('workout-actions');
        if (existing) existing.replaceWith(actions);
        else this.cards.appendChild(actions);
    }
}
