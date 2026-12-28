import { loadStep } from '../core/Progression.js';
import { bindSheetDismiss } from './Modal.js';
import { moveDestination } from './ExerciseReorder.js';
import { icon } from './Icons.js';
import { setReference, setTypes, phaseLabel, pairHint, setResult, setProgress, isWorking, actualRir, knownLoad } from '../core/SetRecord.js';
const escapeHTML = value => String(value ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));

// A second tap can land on Complete when it replaces the previous save action.
export function savingOrJustSaved(form) {
    return Boolean(form.dataset.saving) || performance.now() - Number(form.dataset.savedAt) < 350;
}

export function matchText(engine, previous, match, paired) {
    if (!match) return '';
    const split = engine.protocolData?.find(day => day.id === previous.day_id)?.title;
    const date = new Date(match.timestamp);
    const when = Number.isFinite(date.getTime()) ? date.toLocaleDateString(undefined,{month:'short',day:'numeric'}) : '';
    return ['Last time', split, when].filter(Boolean).join(' · ') + '\n' + setResult(match,paired);
}

export function guidanceFor(reference) {
    if (reference.type !== 'work') return 'Preparation set · excluded from working volume.';
    const decision = reference.decision;
    if (decision && (decision.kind!=='hold' || decision.clearReps || decision.weight!==undefined)) return decision.text;
    if (reference.otherSplit) return 'Different split · use this result as a reference only.';
    if (!reference.samePlan) return 'The prescription changed. Use the previous result as a reference only.';
    return decision?.text || 'Choose a load that fits today’s effort and rep range.';
}

export function nextLiftText(engine, slot) {
    const workout = engine.protocolData?.[engine.state?.day];
    return workout?.exercises[slot] ? `Next · ${workout.exercises[slot].name}` : `Review ${workout?.title || 'workout'}`;
}

function stepSetting(engine, id) {
    const value = engine.storage?.getLightState?.('hv3_step_' + id);
    return Number.isInteger(value * 4) && value >= 0.25 && value <= 100 ? value : null;
}

function adjustButton(field, amount, unit) {
    const action = amount < 0 ? 'Decrease' : 'Increase';
    const name = field === 'rep' ? 'reps' : 'weight';
    const label = `${action} ${name} by ${Math.abs(amount)}${unit}`;
    return `<button type="button" data-${field}="${amount}" aria-label="${label}" title="${label}">${icon(amount < 0 ? 'minus' : 'plus')}</button>`;
}

// One working-set cue, shared by first render and inline saves.
export function planMarkup(exercise,reference) {
    const d = reference.decision;
    if (!d) return '';
    const button = (attrs,text) => `<button type="button" ${attrs}>${escapeHTML(text)}</button>`;
    let action = '';
    if (d.confirm || d.kind==='confirmed') {
        action = button(`data-confirm-effort="${escapeHTML(d.confirm || d.confirmed)}" aria-pressed="${!!d.confirmed}"`,
            d.confirmed ? 'Undo confirmation' : 'Yes · '+exercise.rir+' RIR');
    } else if (d.option!==undefined) {
        action = button(`data-proposed-kg="${d.option}"`,'Try '+d.option+' kg');
    } else if (d.previous!==undefined) {
        action = button(`data-proposed-kg="${d.previous}"`,'Keep '+d.previous+' kg');
    }
    if (d.confirmed && d.kind!=='confirmed' && !action) {
        action = button(`data-confirm-effort="${escapeHTML(d.confirmed)}" aria-pressed="true"`,'Undo confirmation');
    }
    const message = guidanceFor(reference);
    return `<span>${escapeHTML(message)}</span>${action}`;
}

function practiceButton(engine,exercise) {
    const active = engine.state?.training?.[engine.currentSession?.session_id]?.practice?.includes(exercise._exerciseId);
    return `<button type="button" class="practice-lift" data-practice aria-pressed="${!!active}">${active?'Resume progression':'Technique only · exclude this lift'}</button>`;
}

export function phaseTitle(progress, type) {
    if (type !== 'work') return setTypes[type];
    return progress.reached ? 'Extra working set' : progress.next;
}

export function logAction(progress, type) {
    return type === 'work' ? (progress.reached ? 'Log extra set' : 'Log set') : progress.action;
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
        const next = this.engine.resumeSlot(day);
        const nextAction = nextLiftText(this.engine,next);
        order.forEach((index, position) => {
            const exercise = this.engine.exerciseTarget?.(workout.exercises[index],day) || workout.exercises[index];
            const id = `ex-${day}-${index}`;
            const isDone = doneIds.includes(id);
            const cardWrap = this.createCard(day, workout, exercise, index, id, isDone, expandedCardId === id, nextAction);
            cardWrap.classList.toggle('is-next', index === next);
            if (!this.cards) return;
            (cardWrap.querySelector('.ex-number') || cardWrap.querySelector('.ex-num')).textContent = position + 1;
            this.cards.appendChild(cardWrap);
            this.bindCardInteractions(cardWrap, onToggleCard, onCloseCard, exercise);
        });

        this.cards?.classList.toggle('is-completed-workout', Boolean(this.engine?.isDaySealed?.(day)));
        this.renderFinishButton(this.engine?.getCompletionSummary?.(day));
        if (this.cards && !this.engine.isDaySealed?.(day) && this.engine.recoveryCheck) {
            const easy = this.engine.state.training?.[this.engine.currentSession.session_id]?.easy;
            const recovery = !easy && this.engine.recoveryCheck();
            if (easy || recovery) {
                const count = recovery?.completed;
                const title = easy ? 'Lighter workout · 3–4 RIR' : count===2 ? 'How do you feel after two lighter workouts?' :
                    count ? 'Ready for normal training?' : 'Feeling unusually tired?';
                const message = easy ? 'One fewer set per lift. Normal targets resume next workout.' :
                    count ? 'Normal targets are ready. If still fatigued, choose lighter workout '+(count+1)+' of 4.' :
                    recovery.lifts.join(', ')+' declined across workouts. If fatigued, try a lighter session and reassess.';
                this.cards.insertAdjacentHTML('afterbegin',`<section class="recovery-prompt">
                    <strong>${title}</strong><p>${escapeHTML(message)}</p>
                    <button type="button" data-easy="${!easy}" ${easy?'':'data-recovery'}>${easy?'Restore normal targets':'Use lighter targets · one fewer set per lift'}</button>
                </section>`);
                this.cards.querySelector('#workout-actions [data-easy]')?.remove();
                this.updateRecovery();
            }
        }
    }

    updateRecovery() {
        const panel = this.cards?.querySelector?.('.recovery-prompt');
        if (!panel) return;
        const engine = this.engine;
        const started = Object.values(engine.state.done[engine.state.day] || {}).some(Boolean) ||
            Object.values(engine.currentSession.logs).some(log=>log.sets.length);
        panel.querySelector('button').hidden = started;
        panel.hidden = Boolean(started && panel.querySelector('[data-easy="true"]'));
    }

    createCard(day, workout, exercise, index, id, isDone, isExpanded, nextAction) {
        const finished = this.engine?.isDaySealed?.(day);
        const skipped = finished ? this.engine?.getDaySummary?.(day)?.skippedSlots?.includes(index) : this.engine?.isSkipped?.(day,index);
        const noteKey = 'hv3_setup_' + exercise._exerciseId;
        const note = this.engine?.storage?.getLightState?.(noteKey);
        const setup = typeof note === 'string' ? note.slice(0,100) : '';
        const paired = this.engine?.exerciseLibrary?.[exercise._exerciseId]?.paired;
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
        const temporary = this.engine?.state?.sessionSwaps?.[`${day}_${index}`];
        const customTag = temporary ? '<div class="ex-custom-tag">This workout only</div>' :
            isCustom ? `<div class="ex-custom-tag">&#8634; ${originalName}</div>` : '';
        const sets = this.engine?.getExerciseLogs?.(exercise._exerciseId) || [];
        const progress = sets.length && !skipped ? setProgress(sets, exercise.sets).summary : '';
        const action = (attributes, symbol, label) =>
            `<button type="button" ${attributes} title="${label}" aria-label="${label}">${icon(symbol)}</button>`;
        const cardWrap = document.createElement('div');

        cardWrap.id = id;
        cardWrap.className = `card-wrapper ${isDone ? 'done' : ''} ${isCustom ? 'custom' : ''} ${isExpanded ? 'active' : ''}`;
        cardWrap.dataset.idx = index;
        cardWrap.dataset.exname = exercise.name;
        cardWrap.innerHTML = `
            <div class="swipe-bg" aria-hidden="true">
                <span>${icon('busy')}Machine busy</span>
                <span>${skipped ? icon('restore')+'Restore' : icon('skip')+'Skip today'}</span>
            </div>
            <div class="card" data-id="${id}" style="transition: transform 0.25s ${this.motionCurve}, opacity 0.25s ${this.motionCurve}">
                <div class="card-head">
                    ${!finished ? `<button type="button" class="ex-num reorder-handle" aria-label="Actions for ${escapeHTML(exercise.name)}" aria-expanded="false" aria-controls="actions-${id}" title="Exercise actions. Arrow keys move unfinished exercises."><span class="ex-number">${index + 1}</span></button>` : `<div class="ex-num">${index + 1}</div>`}
                    <button type="button" class="ex-info" aria-describedby="progress-${id}" aria-expanded="${isExpanded}" aria-controls="details-${id}" aria-label="${escapeHTML(exercise.name)} details">
                        <div class="ex-name">${exercise.name}</div>
                        ${customTag}
                        ${skipped ? '<span class="skip-label">Skipped today</span>' : ''}
                        <div class="ex-meta"  ${skipped ? 'hidden' : ''}>
                            <span class="pill sets">${setPrescription}</span>
                            <span class="pill rir-${exercise.rirClass}">RIR ${exercise.rir}</span>
                            <span class="pill sets rest">${exercise.rest} rest</span>
                            ${swapIndicator}
                        </div>
                        <span class="lift-progress" id="progress-${id}">${progress}</span>
                    </button>
                    <button type="button" class="check-wrap" ${skipped ? 'disabled' : ''} aria-label="${escapeHTML(exercise.name)} completed" aria-pressed="${isDone}" ${finished ? 'disabled' : ''}><span class="check-box"><svg viewBox="0 0 24 24" aria-hidden="true"><path pathLength="1" d="M4 12.5 9.5 18 20 6.5" /></svg></span></button>
                </div>
                <dialog class="card-details exercise-sheet" id="details-${id}" aria-label="${escapeHTML(exercise.name)}">
                    <div class="sheet-heading">
                        <h2>${escapeHTML(exercise.name)}</h2>
                        <button type="button" data-set-toggle="guide" aria-label="Technique and setup" aria-controls="guide-${id}" aria-expanded="false">${icon('info')}</button>
                        <button type="button" data-sheet-close autofocus aria-label="Close exercise">${icon('close')}</button>
                    </div>
                    <div class="details-inner">
                    ${finished || skipped ? `<p class="sheet-plan">${setPrescription} · ${exercise.rir} RIR · ${exercise.rest} rest</p>` : ''}
                    <section class="technique-disclosure" data-set-panel="guide" id="guide-${id}" aria-label="Technique and setup" hidden>
                    <div class="technique-content">
                    ${exercise.technique ? `<div class="detail-section"><span class="detail-label tech">Technique</span><ul class="detail-list">${technique}</ul></div>` : ''}
                    ${exercise.mistakes ? `<div class="detail-section"><span class="detail-label warn">Common Mistakes</span><ul class="detail-list">${mistakes}</ul></div>` : ''}
                    ${exercise.visualization ? `<div class="detail-section"><span class="detail-label viz">${exercise.visualization}</span><p class="detail-text" style="color:var(--text1)">${exercise.vizText || ''}</p></div>` : ''}
                    <button class="lift-action" type="button" data-ask-lift>Ask about this exercise</button>
                    <form class="setup-form">
                        <label>Setup note<input name="setup" autocomplete="off" maxlength="100" placeholder="Seat 4 · neutral grip" value="${escapeHTML(setup)}"></label>
                        <button class="lift-action" type="submit">Pin note</button>
                        <button class="lift-action" type="button" data-clear-note ${setup ? '' : 'hidden'}>Clear</button>
                        <small>Only on this device. Excluded from backups, Coach and Garmin.</small>
                        <small role="status"></small>
                    </form>
                    ${finished || skipped ? '' : `<form class="setup-form step-form">
                        <label>Load step · kg${paired ? ' each' : ''}<input name="increment" type="number" inputmode="decimal" min="0.25" max="100" step="0.25" placeholder="${paired ? 2.5 : 5}" value="${stepSetting(this.engine,exercise._exerciseId) ?? ''}"></label>
                        <button class="lift-action" type="submit">Save step</button>
                        <small>Equipment spacing · this device only. Steps use at least 5 kg total${paired ? ' (2.5 each)' : ''}.</small>
                        <small role="status"></small>
                    </form>`}
                    </div>
                    <button class="lift-action" type="button" data-close-guide>Back to exercise</button>
                    </section>
                    <p class="setup-pin" ${setup ? '' : 'hidden'}>${escapeHTML(setup)}</p>
                    <div class="rest-clock" hidden><span role="timer"></span><button type="button" data-dismiss-rest>Dismiss</button></div>
                    ${skipped && !finished ? '<button type="button" data-skip>Restore exercise</button>' : this.renderLogForm(exercise, finished, alternatives, nextAction, id)}
                </div></dialog>
            </div>
            ${!finished ? `<div class="reorder-options" id="actions-${id}" role="group" aria-label="Actions for ${escapeHTML(exercise.name)}" hidden>
                ${action('data-move="-1"', 'moveUp', 'Move up')}
                ${action('data-move="1"', 'moveDown', 'Move down')}
                ${action('data-busy', 'busy', 'Machine busy · Move later')}
                ${alternatives.length ? action('data-open-swap aria-haspopup="dialog"', 'swap', 'Swap exercise') : ''}
                ${action('data-skip', skipped ? 'restore' : 'skip', skipped ? 'Restore exercise' : 'Skip today')}
            </div>` : ''}
            ${alternatives.length && !skipped ? `<dialog class="exercise-sheet swap-picker" aria-labelledby="swap-${id}">
                <div class="sheet-heading"><h2 id="swap-${id}">Replace ${escapeHTML(exercise.name)}</h2>
                    <button type="button" data-close-swap aria-label="Close alternatives">${icon('close')}</button></div>
                <p class="sheet-plan">Saved sets stay in History. The replacement starts unchecked.</p>
                <p class="swap-error" role="alert"></p>
                ${alternatives.map(option => `<div class="swap-choice" role="group" aria-label="Replace with ${escapeHTML(option.name)}">
                    <strong>${escapeHTML(option.name)}</strong>
                    <button type="button" data-replace-exercise="${escapeHTML(option.id)}" data-scope="session">This workout</button>
                    <button type="button" data-replace-exercise="${escapeHTML(option.id)}" data-scope="split">Keep for ${escapeHTML(workout.title)}</button>
                </div>`).join('')}
            </dialog>` : ''}`;

        this.updateActions(cardWrap, day, this.engine?.busySlots?.(day) || [], isDone);
        return cardWrap;
    }

    updateActions(card, day, movable, done) {
        const busy = card.querySelector('[data-busy]');
        if (!busy) return;
        const slot = Number(card.dataset.idx);
        const skipped = !!card.querySelector('.skip-label');
        card.classList.toggle('is-skipped', skipped);
        busy.hidden = !movable.slice(0,-1).includes(slot);
        card.querySelector('.reorder-options [data-skip]').hidden = !skipped && !movable.includes(slot);
        const swap = card.querySelector('[data-open-swap]');
        if (swap) swap.hidden = skipped;
        for (const button of card.querySelectorAll('[data-move]')) {
            button.hidden = done || skipped;
            button.disabled = done || skipped || moveDestination(this.engine, day, slot, Number(button.dataset.move)) === -1;
        }
        const handle = card.querySelector('.reorder-handle');
        handle.disabled = !card.querySelector('.reorder-options button:not([hidden]):enabled');
        handle.setAttribute('aria-expanded','false');
        card.querySelector('.reorder-options').hidden = true;
    }

    bindCardInteractions(cardWrap, onToggleCard, onCloseCard, exercise) {
        const noteKey = 'hv3_setup_' + exercise._exerciseId;
        const sheet = cardWrap.querySelector('.exercise-sheet');
        const picker = cardWrap.querySelector('.swap-picker');
        if (picker) {
            cardWrap.querySelector('[data-open-swap]').onclick = () => {
                picker.querySelector('.swap-error').textContent = '';
                picker.showModal();
            };
            bindSheetDismiss(picker, () => picker.close());
            picker.onclick = event => {
                if (event.target.closest('[data-close-swap]')) picker.close();
                if (event.target !== picker) return;
                const bounds = picker.getBoundingClientRect();
                if (event.clientY < bounds.top || event.clientX < bounds.left || event.clientX > bounds.right) picker.close();
            };
        }
        const noteForm = sheet.querySelector('.setup-form');
        const clear = noteForm.querySelector('[data-clear-note]');
        const saveNote = value => {
            const status = noteForm.querySelector('[role=status]');
            if (!this.engine.storage.setLightState(noteKey, value)) {
                status.textContent = 'Could not save this note. Try again.';
                return;
            }
            const pin = sheet.querySelector('.setup-pin');
            pin.textContent = noteForm.elements.setup.value = value;
            pin.hidden = clear.hidden = !value;
            status.textContent = value ? 'Pinned above the set fields.' : 'Note cleared.';
        };
        noteForm.onsubmit = event => { event.preventDefault(); saveNote(noteForm.elements.setup.value.trim()); };
        clear.onclick = () => saveNote('');
        const stepForm = sheet.querySelector('.step-form');
        if (stepForm) stepForm.onsubmit = event => {
            event.preventDefault();
            const value = stepForm.elements.increment.valueAsNumber || null;
            const status = stepForm.querySelector('[role=status]');
            if (!this.engine.storage.setLightState('hv3_step_' + exercise._exerciseId, value)) {
                status.textContent = 'Could not save this step. Try again.';
                return;
            }
            const step = loadStep(this.engine.exerciseLibrary[exercise._exerciseId].paired, value);
            for (const button of sheet.querySelectorAll('[data-load]')) {
                button.outerHTML = adjustButton('load', Math.sign(Number(button.dataset.load)) * step, ' kg');
            }
            sheet.querySelector('.set-form').dispatchEvent(new Event('step-change',{bubbles:true}));
            status.textContent = 'Step saved · '+step+' kg total. Logged weights stay the same.';
        };
        sheet.querySelector('[data-ask-lift]').onclick = () => {
            onToggleCard(cardWrap);
            window.dispatchEvent(new CustomEvent('coach:exercise', {detail:exercise._exerciseId}));
        };
        bindSheetDismiss(sheet, () => onToggleCard(cardWrap));
        sheet.addEventListener('pointerdown', event => {
            event.stopPropagation();
            // Keep the numeric field focused while a tap submits its form.
            const save = event.target.closest('.save-set-btn');
            if (save && document.activeElement?.matches('input[type="number"]') && document.activeElement.form === save.form) {
                event.preventDefault();
            }
        });
        sheet.addEventListener('cancel', event => { event.preventDefault(); onToggleCard(cardWrap); });
        sheet.addEventListener('click', event => {
            if (event.target.closest('[data-sheet-close]') || (event.target === sheet && (event.clientY < sheet.getBoundingClientRect().top || event.clientX < sheet.getBoundingClientRect().left || event.clientX > sheet.getBoundingClientRect().right))) {
                onToggleCard(cardWrap);
            } else if (event.target.closest('.sheet-complete')) {
                if (savingOrJustSaved(sheet.querySelector('.set-form'))) return;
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

    logRow(exercise, set, finished, label) {
        const entry = this.engine.exerciseLibrary?.[exercise._exerciseId];
        const effort = actualRir(set);
        return `<li><span>${label}${effort ? `<small>${escapeHTML(effort)}</small>` : ''}</span><strong>${escapeHTML(setResult(set,entry?.paired,entry?.addedLoad))}</strong>${finished ? '' : `<button type="button" class="edit-set-btn" data-edit-set="${set.set_number}" data-exercise="${escapeHTML(exercise._exerciseId)}" aria-label="Edit ${escapeHTML(exercise.name)} ${label}">Edit</button>`}</li>`;
    }

    workingHistory(exercise) {
        const id = exercise._exerciseId;
        const history = (this.engine?.exerciseHistory?.(id) || [])
            .filter(log => log.day_id === this.engine.currentSession.day_id && log.sets.some(isWorking)
                && log.sets.every(set => knownLoad(set,this.engine.exerciseLibrary?.[id])))
            .slice(0,5).map(log => log.sets.filter(isWorking));
        if (!history.length) return '';
        const current = this.engine.getExerciseLogs(id).filter(isWorking);
        if (current.some(set => !knownLoad(set,this.engine.exerciseLibrary?.[id]))) return '';
        if (current.length) history.unshift(current);
        if (history.length<2) return '';
        const result = set => setResult(set,this.engine.exerciseLibrary?.[id]?.paired)
            + (set.rpe_source === 'reported' && Number.isFinite(set.rpe) ? ` · ${10-set.rpe} RIR` : '');
        const latest = history[0];
        const position = latest.length - 1;
        const set = latest[position], prior = history[1]?.[position];
        let title = 'Recent working sets';
        if (prior) {
            const delta = set.reps - prior.reps;
            const change = delta === 0 ? 'same reps' : `${delta>0?'up':'down'} ${Math.abs(delta)} ${Math.abs(delta)===1?'rep':'reps'}`;
            title = `Working ${position+1} · ${result(set)} · ${set.weight_kg===prior.weight_kg ? change : 'previously '+result(prior)}`;
        }
        const rows = history.map(sets => {
            const date = new Date(sets.at(-1).timestamp);
            const when = Number.isFinite(date.getTime()) ? date.toLocaleDateString(undefined,{month:'short',day:'numeric'}) : 'Date unknown';
            return `<p>${escapeHTML(when)} · ${sets.map((s,i)=>escapeHTML((i+1)+'. '+result(s))).join('<br>')}</p>`;
        });
        return `<details class="lift-history"><summary>${escapeHTML(title)}</summary>${rows.join('')}</details>`;
    }

    renderLogForm(exercise, finished, alternatives = this.engine?.getSwapOptions?.(exercise._exerciseId) || [], nextAction = nextLiftText(this.engine,this.engine.resumeSlot?.()), id = exercise._exerciseId) {
        const sets = this.engine?.getExerciseLogs?.(exercise._exerciseId) || [];
        const reference = setReference(this.engine,exercise._exerciseId,sets);
        const { previous, source, type, match, draft: last } = reference;
        const split = this.engine?.protocolData?.find(day => day.id === previous?.day_id)?.title;
        const recent = previous?.sets || [];
        const dumbbells = this.engine?.exerciseLibrary?.[exercise._exerciseId]?.paired ?? /\b(?:DB|dumbbell)\b/i.test(exercise.name);
        const trends = this.workingHistory(exercise);
        const entry = this.engine.exerciseLibrary?.[exercise._exerciseId];
        const added = entry?.addedLoad;
        const progress = setProgress(sets, exercise.sets, type);
        const logRows = sets.map((set,i) => this.logRow(exercise, set, finished, phaseLabel(sets,i))).join('');
        const prior = previous?.sets.at(-1);

        const priorDate = prior?.timestamp && !Number.isNaN(Date.parse(prior.timestamp))
            ? new Date(prior.timestamp).toLocaleDateString(undefined, { month: 'short', day: 'numeric' }) : '';
        const records = `<p class="detail-label">${finished ? 'Saved sets' : 'This session'}</p>
            <ol class="logged-sets">${logRows || '<li>No sets logged</li>'}</ol>`;
        const log = `<section class="set-logging" aria-label="${escapeHTML(exercise.name)} set log">`;
        if (finished) return `${log}${records}<div class="working-history">${trends}</div></section>`;

        const step = loadStep(dumbbells, stepSetting(this.engine,exercise._exerciseId));
        const loadLabel = added ? 'Added weight' : dumbbells ? 'Pair weight' : 'Weight';
        const hint = added ? '0 = bodyweight' : dumbbells ? pairHint(last?.weight_kg) : '';
        const initial = progress.reached ? 'data-at-target' : '';
        const toggle = key => `type="button" data-set-toggle="${key}" aria-controls="${key}-${id}" aria-expanded="false"`;
        return `${log}
        <form class="set-form" data-next="${sets.length}" data-exercise="${exercise._exerciseId}" ${initial} novalidate>
            <div class="restore-draft" hidden><button type="button" data-restore-draft></button><button type="button" data-drop-draft>Discard</button></div>
            <div class="set-entry">
                <div class="phase-line">
                    <button ${toggle('phase')}><span>${phaseTitle(progress,type)}</span>${icon('next','down')}</button>
                    <span>${escapeHTML(exercise.rest)} rest</span>
                </div>
                <div data-set-panel="phase" id="phase-${id}" hidden>
                    <fieldset class="set-options phase-choices">
                        <legend class="sr-only">Set type</legend>
                        ${Object.entries(setTypes).map(([key,label]) => `<label><input type="radio" name="phase" value="${key}" aria-label="${label}" ${key === type ? 'checked' : ''}>${key === 'work' ? 'Working' : label}</label>`).join('')}
                    </fieldset>
                    ${this.engine.state?.training?.[this.engine.currentSession?.session_id]?.easy?'':practiceButton(this.engine,exercise)}
                    <p class="exercise-hint">Only Working counts toward the target, including lighter working sets.</p>
                    <button class="sheet-complete" type="button">Complete exercise</button>
                </div>
                <div class="set-fields">
                    <div>
                        <label for="load-${id}">${loadLabel} (kg)</label>
                        <div class="set-step">
                            ${adjustButton('load',-step,' kg')}
                            <input id="load-${id}" name="weight" type="number" inputmode="decimal" enterkeyhint="next" min="0" max="2000" step="0.25" required value="${last?.weight_kg ?? ''}" aria-label="${escapeHTML(exercise.name)} ${added ? 'added weight' : dumbbells ? 'combined pair' : 'load'} in kilograms">
                            ${adjustButton('load',step,' kg')}
                        </div>
                        ${added || dumbbells ? `<small class="pair-hint${added ? ' added-hint' : ''}">${hint}</small>` : ''}
                    </div>
                    <div>
                        <label for="reps-${id}">Reps</label>
                        <div class="set-step">
                            ${adjustButton('rep',-1,'')}
                            <input id="reps-${id}" name="reps" type="number" inputmode="numeric" enterkeyhint="done" min="1" max="1000" step="1" required value="${last?.reps ?? ''}" aria-label="${escapeHTML(exercise.name)} reps">
                            ${adjustButton('rep',1,'')}
                        </div>
                        <small class="rep-target" ${type === 'work' ? '' : 'hidden'}>Target ${escapeHTML(exercise.reps)}</small>
                    </div>
                </div>
                <p class="set-field-error" role="alert"></p>
            </div>
            <div class="lift-plan" aria-live="polite">${planMarkup(exercise,reference)}</div>
            <div class="set-tools">
                <button ${toggle('effort')}>${icon('plus')}<span>Add RIR</span></button>
                <button type="button" data-extra-set>${icon('plus')}Add extra set</button>
                <button ${toggle('sets')}>${icon('history')}Sets &amp; history</button>
            </div>
            <div id="effort-${id}" data-set-panel="effort" hidden>
                <div class="effort-caption"><span>Reps in reserve · optional</span><span class="rep-target" ${type === 'work' ? '' : 'hidden'}>Target ${exercise.rir}</span></div>
                <fieldset class="set-options effort-choices">
                    <legend class="sr-only">Actual reps in reserve, optional</legend>
                    ${[0,1,2,3,4,5].map(n => `<label><input type="radio" name="rir" value="${n}" aria-label="${n} RIR">${n}</label>`).join('')}
                    <label><input type="radio" name="rir" value="" aria-label="Clear actual RIR, unreported" checked>Clear</label>
                </fieldset>
            </div>
            <div data-set-panel="sets" id="sets-${id}" hidden>
                ${records}
                ${this.engine.state?.training?.[this.engine.currentSession?.session_id]?.easy?'':practiceButton(this.engine,exercise)}
                <div class="draft-context">
                    <p class="match-result">${escapeHTML(matchText(this.engine,source,match,dumbbells))}</p>
                    <button type="button" aria-label="Reuse matching load and reps" data-use-match
                        ${!match ? 'hidden' : match === last && source === previous ? 'disabled' : ''}>Reuse</button>
                    <p class="progression-cue" ${reference.decision ? 'hidden' : ''}>${escapeHTML(guidanceFor(reference))}</p>
                </div>
                ${prior ? `<details class="lift-history"><summary>Previous session${split ? ` · ${escapeHTML(split)}` : ''}${priorDate ? ` · ${escapeHTML(priorDate)}` : ''}</summary>
                <ol class="prior-sets">${recent.map((set, i) => `<li><button type="button" data-copy-set="${i}" ${knownLoad(set,entry) ? '' : 'disabled'} ${set === match ? 'aria-current="step"' : ''} aria-label="Use ${phaseLabel(recent,i)}, ${escapeHTML(setResult(set,dumbbells,added))}"><span>${phaseLabel(recent,i)}</span>${escapeHTML(setResult(set,dumbbells,added))}</button></li>`).join('')}</ol></details>` : ''}
                <div class="working-history">${trends}</div>
                <div class="logging-guidance">
                    ${dumbbells ? '<p class="load-convention">Dumbbells: enter the combined weight of the pair.</p>' : ''}
                    ${alternatives.length ? '<p class="exercise-hint">Tap the number to reorder or swap. Swipe left to skip or restore, right for Machine busy.</p>' : ''}
                </div>
            </div>
            <div class="set-actions">
                <p class="set-feedback" role="status" aria-live="polite"></p>
                <div class="set-target" ${progress.reached ? '' : 'hidden'}>
                    <p>${progress.summary} · ${escapeHTML(exercise.rest)} rest</p>
                    <button class="next-lift" type="button" data-next-lift>${escapeHTML(nextAction)}</button>
                    <button class="sheet-complete" type="button">Complete exercise</button>
                </div>
                <button type="button" data-cancel-extra>Cancel</button>
                <button type="submit" class="save-set-btn" title="${progress.action}">${logAction(progress,type)}</button>
            </div>
        </form></section>`;
    }

    completionSummary(session) {
        const logs = this.engine.logs.filter(log => log.session_id === session.id);
        const working = logs
            .reduce((count, log) => count + log.sets.filter(isWorking).length, 0);
        const count = session.completedExercises;
        const checkOnly = session.exercises.filter((exercise,i) => !session.skippedSlots?.includes(i) &&
            !logs.some(log => log.exercise_id === exercise._exerciseId && log.sets.some(isWorking))).length;
        const skipped = session.skippedSlots?.length || 0;
        const next = this.engine.protocolData[this.engine.state.activeDay].title;
        const rolled = session.cycleId !== this.engine.cycleId;
        return `<section class="workout-receipt" aria-labelledby="receipt-title">
            <h2 id="receipt-title">${icon('check')}${escapeHTML(session.title)} complete</h2>
            <p>${count} exercise${count===1?'':'s'}${skipped ? ` · ${skipped} skipped` : ''} · ${working} working set${working===1?'':'s'} logged</p>
            ${checkOnly ? `<p>${checkOnly} checked without logged working sets</p>` : ''}
            <button type="button" data-continue>Continue to ${escapeHTML(next)}${icon('next')}</button>
            <button type="button" data-undo-completion ${rolled ? 'id="undo-workout-btn"' : ''}>Undo ${escapeHTML(session.title)} completion<span>Clears checks and keeps saved sets and later progress</span></button>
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
            const { remaining,completed,total,hint,isFinished } = completion;
            const started = completed || this.engine.logs.some(log => log.session_id === `${this.engine.cycleId}:${day}` && log.sets.length);
            const effect = remaining ? `Marks ${remaining} more exercise${remaining === 1 ? '' : 's'} complete` : 'All unskipped exercises checked';
            actions.innerHTML = `<button class="finish-btn" id="finish-workout-btn" ${allSkipped ? 'disabled' : disabled}>${this.engine?.pending ? 'Saving workout…' : `Finish ${escapeHTML(title)}`}<span class="action-consequence">${allSkipped ? 'Restore an exercise to finish' : effect}</span></button>`;
            if (started && completed < total) {
                const leave = isFinished ? `Leave at ${completed} of ${total}` : 'Pause';
                actions.innerHTML += `<button type="button" class="leave-session" data-leave-session ${disabled}>${leave}<span class="action-consequence">${isFinished ? 'Counts today · keep editing until tomorrow' : 'Keep saved sets and resume this split'}</span></button>`;
            }
            if (!started && !this.cards.querySelector?.('.recovery-prompt') && this.engine?.setTrainingMode && !this.engine.state.training?.[this.engine.currentSession.session_id]?.easy)
                actions.innerHTML += '<button type="button" class="leave-session" data-easy="true">Lighter workout<span class="action-consequence">One fewer set per lift · 3–4 RIR · this session</span></button>';
            if (hint && (started || completion.skipped)) actions.insertAdjacentHTML('afterbegin',`<p class="workout-state-label">${hint}</p>`);
        }
        if (summary) actions.insertAdjacentHTML('afterbegin', `<p class="workout-state-label" role="status">${escapeHTML(this.engine?.getSessionStatus?.(day) || 'Recorded')}</p>`);
        if (!sealed && this.engine?.state.orderUndo?.[day]) actions.innerHTML += '<button type="button" class="undo-order-btn">Undo exercise order</button>';
        if (!allSkipped) actions.innerHTML += `<button type="button" class="fit-export" ${disabled}>Garmin workout</button>`;
        const existing = document.getElementById('workout-actions');
        if (existing) existing.replaceWith(actions);
        else this.cards.appendChild(actions);
    }
}
