import { setReference, typeOfSet, isWorking, setProgress, phaseLabel, pairHint, knownLoad } from '../core/SetRecord.js';
/**
 * Kai.js (Motion & Interaction Module)
 * Responsible for UI rendering, motion physics, haptics, and event delegation.
 */
import { HeroHeader } from './HeroHeader.js';
import { ExerciseCards, guidanceFor, planMarkup, savingOrJustSaved, matchText, nextLiftText, phaseTitle, logAction } from './ExerciseCards.js';
import { SetDrafts, setDraftValue } from './SetDrafts.js';
import { ExerciseReorder } from './ExerciseReorder.js';
import { triggerHaptic } from './Haptics.js';
import { SetEditor } from './SetEditor.js';
import { animateSelection } from './ViewNavigation.js';
import { showNotice, dismissNotice } from './Notices.js';

function updatePair(form) {
    const hint = form.querySelector('.pair-hint:not(.added-hint)');
    if (hint) hint.textContent = pairHint(form.elements.weight.value);
}

function fitNumbers(form) {
    for (const field of [form.elements.weight,form.elements.reps]) {
        field.classList.toggle('wide-number', field.value.length > 3);
        field.classList.toggle('long-number', field.value.length > 5);
    }
}

function clearCorrectedError(form) {
    fitNumbers(form);
    const message = form.querySelector('.set-feedback');
    if (!form.dataset.saving && !message.classList.contains('is-error')) message.textContent = '';
    const field = form.querySelector('input[aria-invalid="true"]');
    if (!field?.validity.valid) return;
    field.removeAttribute('aria-invalid');
    field.removeAttribute('aria-describedby');
    form.querySelector('.set-field-error').textContent = '';
}

// The dialog owns disclosure state. Workout data still comes from the engine.
function showPanel(sheet, name) {
    for (const button of sheet.querySelectorAll('[data-set-toggle]')) {
        button.setAttribute('aria-expanded', String(button.dataset.setToggle === name));
    }
    for (const panel of sheet.querySelectorAll('[data-set-panel]')) {
        panel.hidden = panel.dataset.setPanel !== name;
    }
}

function updateEffort(form) {
    const value = form.elements.rir.value;
    const label = form.querySelector('[data-set-toggle="effort"] span');
    label.textContent = value === '' ? 'Add RIR' : `${value} RIR`;
    form.toggleAttribute('data-rated', value !== '');
}

function updatePhase(form, engine, keep = []) {
    const id = form.dataset.exercise;
    const today = engine.getExerciseLogs(id);
    const reference = setReference(engine,id,today,form.elements.phase.value);
    const { type, draft, match, previous, source } = reference;
    const history = previous?.sets || [];
    if (!keep.includes('weight')) form.elements.weight.value = draft?.weight_kg ?? '';
    if (!keep.includes('reps')) form.elements.reps.value = draft?.reps ?? '';
    const section = form.closest('.set-logging');
    updatePair(form);
    clearCorrectedError(form);
    section.querySelector('.match-result').textContent = matchText(engine,source,match,engine.exerciseLibrary[id]?.paired);
    const reuse = section.querySelector('[data-use-match]');
    reuse.hidden = !match;
    reuse.disabled = !keep.length && match === draft && source === previous;
    for (const button of section.querySelectorAll('[data-copy-set]')) {
        if (history[Number(button.dataset.copySet)] === match) button.setAttribute('aria-current', 'step');
        else button.removeAttribute('aria-current');
    }
    const prescription = engine.protocolData[engine.state.day].exercises.find(ex => ex._exerciseId === id);
    const exercise = engine.exerciseTarget?.(prescription) || prescription;
    const progress = setProgress(today, exercise.sets, type);
    const save = form.querySelector('.save-set-btn');
    save.title = progress.action;
    save.textContent = logAction(progress,type);
    form.querySelector('[data-set-toggle="phase"] span').textContent = phaseTitle(progress,type);
    for (const hint of form.querySelectorAll('.rep-target')) hint.hidden = type !== 'work';
    form.toggleAttribute('data-at-target', progress.reached);
    updateEffort(form);
    const target = form.querySelector('.set-target');
    target.hidden = !progress.reached || form.hasAttribute('data-extra');
    target.querySelector('p').textContent = `${progress.summary} · ${exercise.rest} rest`;
    form.closest('.card-wrapper').querySelector('.lift-progress').textContent = today.length ? progress.summary : '';
    const cue = section.querySelector('.progression-cue');
    cue.hidden = !!reference.decision;
    cue.textContent = guidanceFor(reference);
    form.querySelector('.lift-plan').innerHTML = planMarkup(exercise,reference);
}

export function renderNetworkStatus(element, requested = 'CACHED', personalGarmin = false) {
    if (!element) return;
    const states = {
        LIVE: 'Garmin bridge connected',
        CACHED: 'Saved locally; Garmin bridge not connected',
        SYNCING: 'Saving locally and syncing with the Garmin bridge'
    };
    const state = Object.hasOwn(states, requested) ? requested : 'CACHED';
    const description = personalGarmin ? {
        LIVE: 'Garmin activities up to date',
        CACHED: 'Garmin sync unavailable. Showing saved activities.',
        SYNCING: 'Syncing Garmin activities'
    }[state] : states[state];
    element.dataset.state = state;
    element.setAttribute('aria-label', `${state}: ${description}`);
    element.setAttribute('title', description);
    element.innerHTML = `<span class="network-dot" aria-hidden="true"></span><span class="sr-only">${state}: ${description}</span>`;
}

export class Kai {
    constructor(engine, chat) {
        this.engine = engine;
        this.chat = chat;

        this.els = {
            header: document.getElementById('header'),
            cards: document.getElementById('cards'),
            navDock: document.getElementById('nav-dock'),
            themeScrim: document.getElementById('theme-transition-scrim'),
            completionAnnouncement: document.getElementById('flow-completion-announcement')
        };

        this.expandedCardId = null;
        this.heroHeader = new HeroHeader();
        this.exerciseCards = new ExerciseCards(this.els.cards, this.engine);

        this.drafts = new SetDrafts(engine);
        this.setEditor = new SetEditor(engine, showNotice);
        const networkButton = document.getElementById('network-status');
        renderNetworkStatus(networkButton);
        const networkDescription = document.getElementById('network-description');
        const closeNetworkDescription = () => {
            networkDescription.hidden = true;
            networkButton.setAttribute('aria-expanded', 'false');
        };
        networkButton?.addEventListener('click', () => {
            networkDescription.hidden = !networkDescription.hidden;
            document.getElementById('network-detail').textContent = networkButton.getAttribute('aria-label');
            networkButton.setAttribute('aria-expanded', String(!networkDescription.hidden));
        });
        document.getElementById('refresh-btn')?.addEventListener('click', () => {
            closeNetworkDescription();
            networkButton.focus({ preventScroll: true });
        });
        document.addEventListener('click', event => {
            if (networkDescription && !networkDescription.hidden && !networkButton.contains(event.target) && !networkDescription.contains(event.target)) closeNetworkDescription();
        });
        document.addEventListener('keydown', event => {
            if (event.key === 'Escape' && networkDescription && !networkDescription.hidden) { closeNetworkDescription(); networkButton.focus(); }
        });
        this.setupListeners();
        this.setupEventDelegation();
        this.exerciseReorder = new ExerciseReorder(this.els.cards, this.engine, showNotice);
        this.setupNavGestures();

        window.addEventListener('theme:change_requested', event => {
            if (['light', 'dark'].includes(event.detail?.theme) && event.detail.theme !== document.body.dataset.theme) this.toggleTheme();
        });
    }

    setupListeners() {
        // Core Event Subscribers (The Listener)
        window.addEventListener('engine:ready', (e) => this.render(e.detail?.state || this.engine.state));
        window.addEventListener('engine:state_updated', (e) => {
            const state = e.detail?.state || this.engine.state;
            const type = e.detail?.type;
            if (this.finishedId && (this.engine.getLastCompletion()?.id !== this.finishedId ||
                !['saving','saved','workout_finished','refresh'].includes(type))) {
                this.finishedId = null;
                this.els.cards.querySelector('.workout-receipt')?.remove();
            }
            if (type === 'saving' || type === 'saved') {
                this.exerciseCards.renderFinishButton(this.engine.getCompletionSummary());
                this.els.cards?.setAttribute('aria-busy', String(this.engine.pending));
                return;
            }
            if (type === 'exercise_complete' || (type === 'set_saved' && this.appendSavedSet()) ||
                (type === 'refresh' && this.renderedKey === this.cardKey())) {
                this.updateCompletionState(state);
            } else {
                if (type === 'day_reopened') {
                    showNotice(`${this.engine.protocolData[state.day].title} reopened · Checks cleared. Your sets and later progress are saved.`);
                    if (this.els.completionAnnouncement) this.els.completionAnnouncement.textContent = '';
                }
                if (type === 'cycle_restarted') {
                    showNotice('Workout cycle restarted. Saved history and sets are unchanged.');
                    if (this.els.completionAnnouncement) this.els.completionAnnouncement.textContent = '';
                }
                if (type === 'day_change' || type === 'day_reopened' || type === 'cycle_restarted') {
                    this.expandedCardId = null;
                    const app = document.getElementById('app');
                    if (app && document.body.dataset.view === 'workout') app.scrollTop = 0;
                }
                const previousDay = this.renderedDay;
                this.render(state);
                if (type === 'day_change' && document.body.dataset.view === 'workout' &&
                    Number.isInteger(previousDay) && previousDay !== state.day) {
                    this.cancelDayMotion?.();
                    this.cancelDayMotion = animateSelection(
                        this.els.cards,
                        Math.sign(state.day - previousDay), window.matchMedia('(prefers-reduced-motion: reduce)').matches
                    );
                }
            }
        });
        window.addEventListener('engine:error', event => {
            // The active sheet reports its own failure next to the affected controls.
            if (document.querySelector('dialog[open], #app[inert]')) return;
            showNotice(`${event.detail.message.replace(/[.\s]+$/, '')}. Your last saved workout is preserved. Try again.`, 'error');
        });
        window.addEventListener('network:state_change', event => {
            renderNetworkStatus(document.getElementById('network-status'), event.detail?.state, event.detail?.personalGarmin);
            const description = document.getElementById('network-description');
            if (description && !description.hidden) document.getElementById('network-detail').textContent = document.getElementById('network-status').getAttribute('aria-label');
        });
        window.addEventListener('workout:finished', (e) => this.sealCompletedWorkout(e.detail?.session));

        const recoverFromBackground = () => {
            if (document.visibilityState === 'hidden' || !this.engine?.state) return;
            this.els.cards?.classList.add('is-resuming');
            requestAnimationFrame(() => {
                this.engine.refresh();
                requestAnimationFrame(() => {
                    requestAnimationFrame(() => this.els.cards?.classList.remove('is-resuming'));
                });
            });
        };

        document.addEventListener('visibilitychange', recoverFromBackground);
        window.addEventListener('pageshow', recoverFromBackground);

    }

    // Checks and action availability update separately. Rebuild if another view
    // changed the card order, exercise identity, prior session or existing rows.
    cardKey(excludeLastFor) {
        const engine = this.engine, day = engine.state.day;
        const sealed = engine.isDaySealed(day);
        const rows = engine.getExerciseOrder(day).map(slot => {
            const id = engine.protocolData[day].exercises[slot]._exerciseId;
            const sets = engine.getExerciseLogs(id);
            const prior = engine.getPreviousLog(id, true);
            return [slot, id, engine.isSkipped(day,slot), prior?.day_id, prior?.sets,
                id === excludeLastFor ? sets.slice(0,-1) : sets];
        });
        return JSON.stringify([engine.cycleId, day, sealed, rows, engine.state.training, engine.readiness]);
    }

    appendSavedSet() {
        // A second exercise can be open before the first transaction finishes.
        const form = [...this.els.cards.querySelectorAll('.set-form[data-saving]')].find(item =>
            this.engine.getExerciseLogs(item.dataset.exercise).length === Number(item.dataset.next) + 1);
        if (!form) return false;
        const id = form.dataset.exercise;
        const sets = this.engine.getExerciseLogs(id);
        if (this.cardKey(id) !== this.renderedKey) return false;
        const exercise = this.engine.protocolData[this.engine.state.day].exercises.find(ex => ex._exerciseId === id);
        const list = form.closest('.set-logging').querySelector('.logged-sets');
        if (sets.length === 1) list.replaceChildren();
        list.insertAdjacentHTML('beforeend', this.exerciseCards.logRow(exercise, sets.at(-1), false, phaseLabel(sets,sets.length-1)));
        const historyPanel = form.closest('.set-logging').querySelector('.working-history');
        if (historyPanel) historyPanel.innerHTML = this.exerciseCards.workingHistory(exercise);
        form.dataset.next = String(sets.length);
        this.drafts?.drop(form);
        if (!form.dataset.editedWhileSaving) {
            form.elements.phase.value = setReference(this.engine,id,sets).type;
        }
        if (!form.dataset.editedEffort) setDraftValue(form.elements.rir, '');
        const keep = form.dataset.editedWhileSaving ? ['weight','reps'] : [];
        if (!keep.length && !form.dataset.editedEffort) {
            form.removeAttribute('data-extra');
            showPanel(form, null);
        } else if (setProgress(sets,this.engine.exerciseTarget(exercise).sets).reached) {
            form.setAttribute('data-extra','');
        }
        updatePhase(form, this.engine, keep);
        if (keep.length || form.dataset.editedEffort) this.drafts?.track(form,...keep,'rir');
        this.renderedKey = this.cardKey();
        return true;
    }

    /**
     * Acknowledge the explicit completion before the next split settles into view.
     * This is presentation-only; WorkoutEngine remains the completion authority.
     */
    sealCompletedWorkout(session) {
        this.finishedId = session?.id;
        dismissNotice();
        const app = document.getElementById('app');
        if (app && document.body.dataset.view === 'workout') app.scrollTo({top:0,behavior:'instant'});

        if (this.els.completionAnnouncement) {
            this.els.completionAnnouncement.textContent = `${session?.title || 'Workout'} complete.`;
        }

    }

    /**
     * "Invisible Luxury" Rendering:
     * Render the Bento Hero Section and the expandable Exercise Cards from state.
     * Do NOT store state locally.
     */
    render(state) {
        if (!state) return;

        const previousSheet = this.els.cards?.querySelector?.('.exercise-sheet[open]');
        const savedTop = previousSheet?.scrollTop || 0;
        const focused = document.activeElement;
        const focusedForm = focused?.closest?.('.set-form');
        const focusName = focusedForm && this.renderedCycle === this.engine.cycleId && this.renderedDay === state.day
            ? { exercise: focusedForm.dataset.exercise, name: focused.name, toggle: focused.dataset.setToggle } : null;

        const guidance = new Map();
        if (this.renderedCycle === this.engine.cycleId && this.renderedDay === state.day) {
            for (const card of this.els.cards?.querySelectorAll('.card-wrapper') || []) {
                guidance.set(`${card.id}:${card.dataset.exname}`, {
                    panel: card.querySelector('[data-set-toggle][aria-expanded=true]')?.dataset.setToggle,
                    extra: card.querySelector('.set-form')?.hasAttribute('data-extra')
                });
            }
        }
        this.drafts.prune();
        const workout = this.engine.protocolData?.[state.day];
        if (!workout) return;

        const checks = state.done?.[state.day] || {};
        const doneIds = Object.keys(checks).filter(id => checks[id]);
        this.exerciseCards.render(
            state.day,
            workout,
            doneIds,
            this.expandedCardId,
            card => this.toggleCard(card),
            (card, event) => this.closeExpandedCard(card, event)
        );
        this.renderedCycle = this.engine.cycleId;
        this.renderedDay = this.engine.state.day;
        this.renderedKey = this.cardKey();
        const latest = this.engine.getLastCompletion();
        if (this.finishedId && latest?.id === this.finishedId) {
            this.els.cards.insertAdjacentHTML('afterbegin', this.exerciseCards.completionSummary(latest));
        }
        for (const card of this.els.cards?.querySelectorAll('.card-wrapper') || []) {
            const previous = guidance.get(`${card.id}:${card.dataset.exname}`);
            if (!previous) continue;
            if (previous.extra) card.querySelector('.set-form[data-at-target]')?.setAttribute('data-extra','');
            if (previous.panel) showPanel(card, previous.panel);
            if (previous.panel==='guide') this.refreshCue(card.querySelector('.exercise-sheet'));
        }
        for (const form of this.els.cards?.querySelectorAll('.set-form') || []) {
            fitNumbers(form);
            const restored = this.drafts.restore(form);
            if (restored && form.hasAttribute('data-at-target')) form.setAttribute('data-extra','');
            if (restored || form.hasAttribute('data-extra')) updatePhase(form, this.engine, this.drafts.edited(form));
        }
        if (previousSheet && this.expandedCardId) {
            document.getElementById(this.expandedCardId)?.querySelector('.exercise-sheet')?.classList.add('restored');
            this.syncExpandedCards();
            const sheet = this.els.cards.querySelector('.exercise-sheet[open]');
            if (sheet) sheet.scrollTop = savedTop;
        }
        this.updateNavState(state.day);
        if (focusName) {
            const form = [...this.els.cards.querySelectorAll('.set-form')].find(item => item.dataset.exercise === focusName.exercise);
            const fallback = form?.querySelector('.set-target').hidden ? '.save-set-btn' : '[data-extra-set]';
            const field = focusName.toggle ? form?.querySelector(`[data-set-toggle="${focusName.toggle}"]`) : form?.elements[focusName.name];
            const selected = field instanceof RadioNodeList ? [...field].find(input => input.checked) : field;
            (selected?.getClientRects().length ? selected : form?.querySelector(fallback))?.focus({preventScroll:true});
        }
    }

    showRestClock(sheet) {
        clearInterval(this.restInterval);
        const clock = sheet?.querySelector('.rest-clock');
        if (!clock) return;
        clock.hidden = true;
        const storage = this.engine.storage;
        if (storage.getLightState('hv3_rest_enabled') !== true) return;
        const id = sheet.querySelector('.set-form')?.dataset.exercise;
        if (!id) return;
        const latest = this.engine.getExerciseLogs(id).findLast(isWorking);
        const saved = storage.getLightState('hv3_rest_start');
        if (!latest || saved?.exercise !== id || saved.session !== this.engine.currentSession.session_id || saved.timestamp !== latest.timestamp) return;
        const start = Date.parse(saved.timestamp);
        if (!Number.isFinite(start)) return;
        const prescription = this.engine.protocolData[this.engine.state.day].exercises.find(ex=>ex._exerciseId===id);
        const display = clock.querySelector('[role=timer]');
        const tick = () => {
            const elapsed = Math.floor((Date.now()-start)/1000);
            if (!sheet.open || !sheet.isConnected || elapsed<0 || elapsed>=3600) {
                clearInterval(this.restInterval);
                clock.hidden = true;
                return;
            }
            display.textContent = `Rest · ${Math.floor(elapsed/60)}:${String(elapsed%60).padStart(2,'0')} / ${prescription.rest}`;
            clock.hidden = false;
        };
        clock.querySelector('button').onclick = () => {
            clearInterval(this.restInterval);
            storage.setLightState('hv3_rest_start',null);
            clock.hidden = true;
            const name = sheet.querySelector('.set-target').hidden ? '[name=weight]' : '[data-extra-set]';
            sheet.querySelector(name).focus({preventScroll:true});
        };
        this.restInterval = setInterval(tick,1000);
        tick();
    }

    toggleCard(card) {
        const wasActive = this.expandedCardId === card.id;
        if (!wasActive) {
            showPanel(card,null);
            card.querySelector('.card-details').scrollTop = 0;
        }
        this.expandedCardId = wasActive ? null : card.id;
        this.syncExpandedCards();
    }

    // Read the latest saved target whenever the guide opens. A failed trial
    // can change the next load without remounting this sheet.
    refreshCue(sheet) {
        if (!this.chat || this.engine.isDaySealed()) return;
        const id = sheet.querySelector('.set-form')?.dataset.exercise;
        if (!id) return;
        const exercise = this.engine.protocolData[this.engine.state.day].exercises.find(e=>e._exerciseId===id);
        const cue = document.createElement('p');
        cue.className = 'progression-cue coach-cue';
        sheet.querySelector('.coach-cue')?.remove();
        sheet.querySelector('.technique-content').append(cue);
        this.chat.generateCoachingCue(id, exercise.name, {localOnly:true,targetRir:exercise.rir,repRange:exercise.reps})
            .then(text=>{cue.textContent = 'Local guidance · '+text;});
    }

    closeExpandedCard(card, event) {
        if (!card.classList.contains('active') || event.target.closest('.exercise-sheet, .card-head, input, button, summary, details, .set-logging, .check-wrap')) return;
        this.expandedCardId = null;
        card.classList.remove('active');
        this.syncExpandedCards();
    }

    syncExpandedCards() {
        document.querySelectorAll('.card-wrapper').forEach(card => {
            const expanded = card.id === this.expandedCardId;
            card.classList.toggle('active', expanded);
            card.querySelector('.ex-info')?.setAttribute('aria-expanded', String(expanded));
            const details = card.querySelector('.card-details');
            if (expanded && details && !details.open) {
                details.showModal();
                this.showRestClock(details);
            }
            if (!expanded) details?.classList.remove('restored');
            if (!expanded && details?.open) {
                details.close();
                card.querySelector('.ex-info')?.focus({preventScroll:true});
            }
        });
    }

    /**
     * Surgically update the DOM for exercise completions without destroying existing elements,
     * preventing visual blinking and loss of expanded state.
     */
    updateCompletionState(state) {
        if (!state) return;
        if (this.renderedDay !== state.day || this.renderedCycle !== this.engine.cycleId) {
            this.render(state);
            return;
        }

        const checks = state.done?.[state.day] || {};

        const movable = this.engine.busySlots?.(state.day) || [];
        const next = this.engine.resumeSlot(state.day);
        const nextAction = nextLiftText(this.engine,next);
        // 1. Update Exercise Cards
        const cards = document.querySelectorAll('.card-wrapper');
        cards.forEach(card => {
            const done = Boolean(checks[card.id]);
            const advance = card.querySelector('[data-next-lift]');
            if (advance && advance.textContent !== nextAction) advance.textContent = nextAction;
            card.classList.toggle('is-next', Number(card.dataset.idx) === next);
            card.querySelector('.check-wrap')?.setAttribute('aria-pressed', String(done));
            this.exerciseCards.updateActions?.(card, state.day, movable, done);
            if (done) {
                card.classList.add('done');
            } else {
                card.classList.remove('done');
            }
        });

        this.updateNavState(state.day);

        if (this.engine.protocolData?.[state.day]?.exercises) {
            this.exerciseCards.renderFinishButton(this.engine.getCompletionSummary(state.day));
            this.exerciseCards.updateRecovery?.();
        }
    }

    /**
     * DOM Decoupling: Event Delegation on #cards
     */
    setupEventDelegation() {
        if (!this.els.cards) return;
        this.els.cards.addEventListener('step-change', event => {
            updatePhase(event.target,this.engine,this.drafts.edited(event.target));
            this.refreshCue(event.target.closest('dialog'));
        });
        this.els.cards.addEventListener('input', event => {
            const form = event.target.closest('.set-form');
            if (!form) return;
            if (event.target.name === 'weight') updatePair(form);
            if (event.target.name === 'rir') {
                updateEffort(form);
                clearCorrectedError(form);
            }
            if (event.target.type === 'number') {
                form.querySelector('[data-use-match]').disabled = false;
                clearCorrectedError(form);
            }
            if (event.target.name !== 'phase') this.drafts.track(form,event.target.name);
            if (form.dataset.saving) form.dataset[event.target.name === 'rir' ? 'editedEffort' : 'editedWhileSaving'] = 'true';
        });
        this.els.cards.addEventListener('change', event => {
            if (event.target.matches('.set-form [name="phase"]')) {
                const form = event.target.form;
                updatePhase(form, this.engine, this.drafts.track(form,'phase'));
                this.drafts.track(form);
            }
        });
        this.els.cards.addEventListener('keydown', event => {
            if (event.key === 'Enter' && event.target.matches('.set-form input[name="weight"]')) {
                event.preventDefault();
                event.target.form.elements.reps.focus();
            }
        });

        // 1. Click Handling
        this.els.cards.addEventListener('click', async (e) => {
            const sheet = e.target.closest('.card-details');
            const mode = e.target.closest('[data-practice],[data-confirm-effort],[data-easy]');
            if (mode) {
                const form = mode.closest('.set-form');
                if (mode.disabled || form?.dataset.saving) return;
                const field = mode.hasAttribute('data-easy') ? 'easy' : mode.hasAttribute('data-practice') ? 'practice' : 'clean';
                const enabled = field==='easy' ? mode.dataset.easy==='true' : mode.getAttribute('aria-pressed')!=='true';
                mode.disabled = true;
                if (sheet && field==='practice') showPanel(sheet,null);
                const ok = await this.engine.setTrainingMode(mode.hasAttribute('data-recovery')?'recovery':field,
                    form?.dataset.exercise,enabled,mode.dataset.confirmEffort);
                mode.disabled = false;
                const current = form && document.getElementById(sheet.id)?.querySelector('.set-form');
                if (!ok) {
                    const message = 'Could not change the target. Check the latest workout and try again.';
                    if (current) current.querySelector('.set-feedback').textContent = message;
                    else showNotice(message,'error');
                } else if (field==='easy') {
                    const app = document.getElementById('app');
                    app?.scrollTo({top:0,behavior:'instant'});
                    showNotice(enabled?'Lighter targets for this workout only.':'Normal targets restored.');
                }
                if (current) current.querySelector('.set-target').hidden ?
                    current.querySelector('[data-set-toggle="phase"]').focus({preventScroll:true}) :
                    current.querySelector('[data-extra-set]').focus({preventScroll:true});
                return;
            }
            const trigger = e.target.closest('[data-set-toggle]');
            if (trigger) {
                const name = trigger.getAttribute('aria-expanded') === 'true' ? null : trigger.dataset.setToggle;
                showPanel(sheet,name);
                if (name === 'guide') {
                    sheet.scrollTop = 0;
                    this.refreshCue(sheet);
                }
                else if (name) sheet.querySelector(`[data-set-panel="${name}"]`).scrollIntoView({block:'nearest'});
                return;
            }
            if (e.target.closest('[data-close-guide]')) {
                showPanel(sheet,null);
                sheet.scrollTop = 0;
                sheet.querySelector('[data-set-toggle="guide"]').focus({preventScroll:true});
                return;
            }
            const choice = e.target.closest('.set-options input');
            // Preserve arrow-key navigation through the radio group.
            if (choice && e.detail) {
                const key = choice.name === 'rir' ? 'effort' : 'phase';
                showPanel(sheet,null);
                sheet.querySelector(`[data-set-toggle="${key}"]`).focus({preventScroll:true});
                return;
            }
            const extra = e.target.closest('[data-extra-set],[data-cancel-extra]');
            if (extra) {
                const form = extra.form;
                if (savingOrJustSaved(form)) return;
                const start = extra.hasAttribute('data-extra-set');
                form.toggleAttribute('data-extra',start);
                const feedback = form.querySelector('.set-feedback');
                feedback.textContent = '';
                feedback.classList.remove('is-error');
                if (!start) {
                    // Cancel only the active entry. An untouched reload offer is independent.
                    if (form.querySelector('.restore-draft').hidden) this.drafts.drop(form);
                    const id = form.dataset.exercise;
                    form.elements.phase.value = setReference(this.engine,id,this.engine.getExerciseLogs(id)).type;
                    setDraftValue(form.elements.rir,'');
                    for (const field of [form.elements.weight,form.elements.reps]) {
                        field.removeAttribute('aria-invalid');
                        field.removeAttribute('aria-describedby');
                    }
                    form.querySelector('.set-field-error').textContent = '';
                    updatePhase(form,this.engine);
                }
                form.querySelector('.set-target').hidden = start;
                showPanel(form,null);
                form.querySelector(start ? '[data-set-toggle="phase"]' : '[data-extra-set]').focus();
                return;
            }
            const advance = e.target.closest('[data-next-lift]');
            if (advance) {
                if (savingOrJustSaved(advance.form) || this.engine.pending) return;
                this.toggleCard(advance.closest('.card-wrapper'));
                if (!this.resumeExercise()) {
                    const finish = document.getElementById('finish-workout-btn');
                    finish?.scrollIntoView({block:'center'});
                    finish?.focus({preventScroll:true});
                }
                return;
            }
            const restore = e.target.closest('[data-restore-draft], [data-drop-draft]');
            if (restore) {
                const form = restore.form;
                if (form.dataset.saving) return;
                if (restore.hasAttribute('data-drop-draft')) this.drafts.drop(form);
                else if (this.drafts.restore(form,true)) {
                    form.toggleAttribute('data-extra',form.hasAttribute('data-at-target'));
                    updatePhase(form,this.engine,['weight','reps']);
                }
                const name = form.querySelector('.set-target').hidden ? '[data-set-toggle="phase"]' : '[data-extra-set]';
                form.querySelector(name).focus();
                return;
            }
            const edit = e.target.closest('[data-edit-set]');
            if (edit) {
                const card = edit.closest('.card-wrapper');
                this.toggleCard(card);
                this.setEditor.onReturn = message => {
                    const current = document.getElementById(card.id);
                    if (current?.dataset.exname !== card.dataset.exname) return;
                    this.toggleCard(current);
                    showPanel(current,'sets');
                    if (message) {
                        const status = current.querySelector('.set-feedback');
                        status.classList.remove('is-error');
                        status.textContent = message;
                    }
                    const row = current.querySelector(`[data-edit-set="${edit.dataset.editSet}"]`);
                    (row || current.querySelector('[data-set-toggle="sets"]'))?.focus();
                };
                this.setEditor.open(edit.dataset.exercise, Number(edit.dataset.editSet)); return; }
            const replacement = e.target.closest('[data-replace-exercise]');
            if (replacement) {
                const wrap = replacement.closest('.card-wrapper');
                const slot = Number(wrap.dataset.idx);
                const {scope,replaceExercise} = replacement.dataset;
                const picker = replacement.closest('.swap-picker');
                if (picker.getAttribute('aria-busy') === 'true') return;
                picker.setAttribute('aria-busy','true');
                if (await this.engine.swapExercise(this.engine.state.day, slot, replaceExercise, scope)) {
                    triggerHaptic('confirmation');
                    document.getElementById(wrap.id)?.querySelector('.reorder-handle')?.focus({ preventScroll: true });
                    showNotice((scope === 'session' ? 'Replaced for this workout' : 'Replacement saved for this split') + ' · Previous sets remain saved');
                } else {
                    picker.removeAttribute('aria-busy');
                    const warning = picker.querySelector('.swap-error');
                    warning.textContent = 'Could not save this replacement. Try again.';
                    warning.scrollIntoView({block:'nearest'});
                }
                return;
            }
            // Explicit completion is always available as a manual override.
            if (e.target.closest('[data-leave-session]')) {
                if (this.engine.pending || this.els.cards.querySelector('.set-form[data-saving]')) return;
                const {isFinished,label} = this.engine.getCompletionSummary();
                const title = this.engine.protocolData[this.engine.state.day].title;
                document.getElementById('overview-btn').click();
                showNotice(isFinished ? `${title} counts · ${label}. Still editable today.` : `${title} paused · ${label}. Resume this split from Home.`);
                return;
            }
            if (e.target.closest('#continue-workout-btn, [data-continue]')) {
                if (await this.engine.continueWorkout()) this.els.navDock.querySelector('.nav-item.active')?.focus({preventScroll:true});
                return;
            }
            const finishBtn = e.target.closest('#finish-workout-btn');
            if (finishBtn) {
                const hadFocus = document.activeElement === finishBtn;
                const session = this.engine.currentSession.session_id;
                const started = this.engine.getCompletionSummary().completed ||
                    this.engine.logs.some(log => log.session_id === session && log.sets.length);
                const pending = setTimeout(() => {
                    const action = this.els.cards.querySelector('#finish-workout-btn:disabled');
                    if (action && this.engine.currentSession.session_id === session) action.firstChild.textContent = 'Saving workout…';
                }, 200);
                const finished = await this.engine.finishSession().finally(() => clearTimeout(pending));
                if (finished) {
                    triggerHaptic('success');
                    const receipt = this.els.cards.querySelector('.workout-receipt');
                    if (receipt && document.body.dataset.view === 'workout') {
                        receipt.querySelector('[data-continue]').focus({preventScroll:true});
                        // Only the check celebrates a recorded visit. The numbers and actions stay put.
                        if (started && !window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
                            receipt.querySelector('h2 .ui-icon')?.animate([
                                {opacity:.35, scale:'.75'}, {opacity:1, scale:'1'}
                            ], {id:'workout-confirmation', duration:280, easing:'cubic-bezier(.2,.8,.2,1)'});
                        }
                    }
                } else if (hadFocus && document.activeElement === document.body &&
                    document.body.dataset.view === 'workout' && session === this.engine.currentSession.session_id) {
                    this.els.cards.querySelector('#finish-workout-btn')?.focus({preventScroll:true});
                }
                return;
            }

            const undoBtn = e.target.closest('#undo-workout-btn, [data-undo-completion]');
            if (undoBtn) {
                const reopened = await this.engine?.reopenLastDay?.();
                if (reopened) triggerHaptic('selection');
                return;
            }

            // Checkbox completion
            if (e.target.closest('.check-wrap')) {
                e.stopPropagation();
                const wrap = e.target.closest('.card-wrapper');
                if (wrap && this.engine?.toggleComplete && !this.engine.isDaySealed?.(this.engine.state.day)) {
                    const cue = wrap.classList.contains('done') ? 'selection' : 'light';
                    if (await this.engine.toggleComplete(wrap.id, this.engine.state.day)) triggerHaptic(cue);
                }
                return;
            }

        });

        this.els.cards.addEventListener('click', event => {
            const button = event.target.closest('[data-copy-set], [data-use-match], [data-rep], [data-load], [data-proposed-kg]');
            if (!button) return;
            const form = button.closest('.set-logging').querySelector('.set-form');
            if (form.dataset.saving) return;
            if (button.hasAttribute('data-proposed-kg')) {
                form.elements.weight.value = button.dataset.proposedKg;
                if (!this.drafts.edited(form).includes('reps')) form.elements.reps.value = '';
                updatePair(form);
                this.drafts.track(form,'weight','reps');
                button.hidden = true;
                form.elements.reps.focus();
            } else if (button.dataset.load) {
                const next = Number(form.elements.weight.value) + Number(button.dataset.load);
                if (next<0 || next>2000) return;
                form.elements.weight.value = next;
                updatePair(form);
                this.drafts.track(form,'weight');
            } else if (button.dataset.rep) {
                form.elements.reps.stepUp(Number(button.dataset.rep));
                this.drafts.track(form,'reps');
            } else {
                const id = form.dataset.exercise;
                const reference = setReference(this.engine,id,this.engine.getExerciseLogs(id),form.elements.phase.value);
                const set = button.hasAttribute('data-use-match') ? reference.match : reference.previous?.sets[Number(button.dataset.copySet)];
                if (!set || !knownLoad(set,this.engine.exerciseLibrary[id])) return;
                if (form.hasAttribute('data-at-target')) form.setAttribute('data-extra','');
                form.elements.phase.value = typeOfSet(set);
                updatePhase(form, this.engine, ['weight','reps']);
                form.elements.weight.value = set.weight_kg;
                updatePair(form);
                form.elements.reps.value = set.reps;
                this.drafts.track(form,'weight','reps','phase');
                showPanel(form,null);
                form.querySelector('[data-set-toggle="sets"]').focus();
            }
            form.querySelector('[data-use-match]').disabled = false;
            clearCorrectedError(form);
        });
        this.els.cards.addEventListener('submit', async event => {
            const form = event.target.closest('.set-form');
            if (!form) return;
            event.preventDefault();
            if (savingOrJustSaved(form) || !form.querySelector('.set-target').hidden) return;
            const inputs = [form.elements.weight, form.elements.reps];
            inputs.forEach(input => { input.removeAttribute('aria-invalid'); input.removeAttribute('aria-describedby'); });
            const invalid = inputs.find(input => !input.checkValidity());
            const error = form.querySelector('.set-field-error');
            const feedback = form.querySelector('.set-feedback');
            feedback.textContent = '';
            feedback.classList.remove('is-error');
            if (invalid) {
                invalid.setAttribute('aria-invalid', 'true');
                error.id = `set-error-${form.dataset.exercise}`;
                invalid.setAttribute('aria-describedby', error.id);
                error.textContent = invalid.name === 'weight' ? 'Enter a weight from 0 to 2000 kg.' : 'Enter 1–1000 whole reps.';
                invalid.focus();
                return;
            }
            error.textContent = '';
            form.dataset.saving = 'true';
            const session = this.engine.currentSession.session_id;
            const button = form.querySelector('button[type="submit"]');
            const keepFocus = form.contains(document.activeElement);
            // The submission guard blocks repeats while the keyboard stays on Save.
            button.setAttribute('aria-disabled', 'true');
            button.setAttribute('aria-busy', 'true');
            const pending = setTimeout(() => {
                if (form.isConnected && this.engine.currentSession.session_id === session) feedback.textContent = 'Saving…';
            }, 200);
            const exercise = this.engine.protocolData[this.engine.state.day].exercises.find(ex => ex._exerciseId === form.dataset.exercise);
            const working = form.elements.phase.value === 'work';
            const { weight, reps, rir, phase } = form.elements;
            const result = `${weight.value} kg × ${reps.value}`;
            let saved = false;
            try {
                saved = await this.engine.logExercise(exercise.name, weight.value, reps.value,
                    rir.value === '' ? null : 10 - Number(rir.value), phase.value);
            } catch {
                // Rejected writes use the same persistent error and retry path as a failed commit.
            } finally {
                clearTimeout(pending);
                button.removeAttribute('aria-busy');
                button.removeAttribute('aria-disabled');
                delete form.dataset.saving;
                delete form.dataset.editedWhileSaving;
                delete form.dataset.editedEffort;
            }
            const currentForm = this.engine.currentSession.session_id === session
                ? [...this.els.cards.querySelectorAll('.set-form')].find(item => item.dataset.exercise === form.dataset.exercise) : null;
            const currentFeedback = currentForm?.querySelector('.set-feedback');
            if (currentFeedback) {
                currentFeedback.hidden = false;
                currentFeedback.classList.toggle('is-error', !saved);
                currentFeedback.textContent = saved ? `${result} · Saved on this device` : 'Set not saved. Your previous sets are preserved. Try again.';
            }
            if (saved) {
                triggerHaptic('confirmation');
                if (working && currentForm && this.engine.storage.getLightState('hv3_rest_enabled') === true) {
                    const set = this.engine.getExerciseLogs(exercise._exerciseId).at(-1);
                    if (set && isWorking(set) && this.engine.storage.setLightState('hv3_rest_start',{session,exercise:exercise._exerciseId,timestamp:set.timestamp})) {
                        this.showRestClock(currentForm.closest('.exercise-sheet[open]'));
                    }
                }
            }
            if (saved && currentForm) {
                currentForm.dataset.savedAt = String(performance.now());
                const target = currentForm.querySelector('.set-target');
                if (!target.hidden && keepFocus && currentForm.closest('dialog[open]')) {
                    const next = target.querySelector('[data-next-lift]');
                    (next.getClientRects().length ? next : target.querySelector('.sheet-complete')).focus();
                }
            }
        });

        // Share the menu's guarded actions with touch and mouse gestures.
        const cards = this.els.cards;
        let swipe, suppressUntil = 0;
        const cancelSwipe = () => {
            if (!swipe) return;
            const {card, wrap, bg, started, transition} = swipe;
            swipe = null;
            if (!started) return;
            wrap.classList.remove('dragging');
            card.style.transition = transition;
            card.style.transform = '';
            if (bg) bg.style.opacity = 0;
        };
        cards.addEventListener('click', event => {
            if (event.detail && performance.now() < suppressUntil) {
                event.preventDefault();
                event.stopImmediatePropagation();
            }
        }, true);
        cards.addEventListener('pointerdown', event => {
            cancelSwipe();
            suppressUntil = 0;
            if (event.button !== 0 || event.isPrimary === false || this.engine.pending || this.engine.isDaySealed?.()) return;
            if (event.target.closest('input, textarea, select, a, button:not(.ex-info), summary, .card-details, .reorder-options')) return;
            const card = event.target.closest('.card');
            if (!card) return;
            const wrap = card.closest('.card-wrapper');
            swipe = {card,wrap,bg:wrap.querySelector('.swipe-bg'),id:event.pointerId,x:event.clientX,y:event.clientY};
        });
        cards.addEventListener('pointermove', event => {
            if (!swipe || swipe.id !== event.pointerId) return;
            const dx = event.clientX - swipe.x, dy = Math.abs(event.clientY - swipe.y);
            const {card,wrap,bg} = swipe;
            if (!swipe.started) {
                if (dy > 10 && dy >= Math.abs(dx)) return cancelSwipe();
                if (Math.abs(dx) < 12 || Math.abs(dx) < dy * 1.5) return;
                swipe.started = true;
                swipe.transition = card.style.transition;
                card.setPointerCapture(event.pointerId);
                wrap.classList.add('dragging');
                card.style.transition = 'none';
            }
            const action = wrap.querySelector(dx < 0 ? '.reorder-options [data-skip]' : '[data-busy]');
            const previous = swipe.action;
            swipe.action = action && !action.hidden && !action.disabled ? action : null;
            const travel = Math.abs(dx);
            const armed = !!swipe.action && travel >= 70;
            if (armed && (!swipe.armed || previous !== action)) triggerHaptic('selection');
            swipe.armed = armed;
            const distance = !swipe.action ? Math.min(travel * .18, 14)
                : travel <= 70 ? travel : 70 + 46 * (1 - Math.exp(-(travel - 70) / 80));
            card.style.transform = `translateX(${Math.sign(dx)*distance}px)`;
            if (bg) {
                bg.classList.toggle('swipe-left', dx < 0);
                bg.classList.toggle('swipe-ready', armed);
                bg.style.opacity = swipe.action ? Math.min(1, travel / 70) : 0;
            }
        });
        cards.addEventListener('pointerup', event => {
            if (!swipe || swipe.id !== event.pointerId) return;
            const {started,armed,action,x,wrap} = swipe;
            const dx = event.clientX - x;
            if (started) suppressUntil = performance.now() + 320;
            // Let the action capture the current x offset before releasing the card.
            if (armed && Math.abs(dx) >= 70 && !action.hidden && !action.disabled &&
                action === wrap.querySelector(dx < 0 ? '.reorder-options [data-skip]' : '[data-busy]')) action.click();
            cancelSwipe();
        });
        this.els.cards.addEventListener('pointercancel', cancelSwipe);
        // The original child loses implicit touch capture when the card takes over.
        cards.addEventListener('lostpointercapture', event => {
            if (event.target === swipe?.card && event.pointerId === swipe.id) cancelSwipe();
        });
        window.addEventListener('blur', cancelSwipe);
        cards.addEventListener('exercise:gesture_cancel', cancelSwipe);
        this.els.cards.addEventListener('exercise:reorder_started', cancelSwipe);
    }

    resumeExercise() {
        const slot = this.engine.resumeSlot();
        if (slot === undefined) return false;
        const card = this.els.cards.querySelector(`#ex-${this.engine.state.day}-${slot}`);
        if (!card) return false;
        const app = document.getElementById('app');
        const top = app.scrollTop + card.getBoundingClientRect().top - this.els.header.getBoundingClientRect().bottom - 12;
        app.scrollTo({ top: Math.max(0, top), behavior: 'instant' });
        card.querySelector('.ex-info').focus({preventScroll:true});
        this.toggleCard(card);
        return true;
    }

    setupNavGestures() {
        if (!this.els.navDock) return;

        const navItems = this.els.navDock.querySelectorAll('.nav-item');
        let start, suppressUntil = 0;
        this.els.navDock.addEventListener('pointerdown', e => {
            suppressUntil = 0;
            start = e.isPrimary && e.button === 0 ? e : null;
        });
        this.els.navDock.addEventListener('pointercancel', () => start = null);
        const selectDay = async day => {
            const changed = day !== this.engine.state.day;
            if (await this.engine.setDay(day) && changed) triggerHaptic('selection');
        };
        this.els.navDock.addEventListener('pointerup', e => {
            const origin = start;
            start = null;
            if (!origin || origin.pointerId !== e.pointerId || e.timeStamp-origin.timeStamp >= 750) return;
            const dx = e.clientX-origin.clientX;
            if (Math.abs(dx) < 48 || Math.abs(dx) < Math.abs(e.clientY-origin.clientY)*1.6) return;
            suppressUntil = performance.now()+350;
            selectDay((this.engine.state.day + (dx<0?1:-1) + navItems.length)%navItems.length);
        });
        navItems.forEach(item => {
            let pressTimer;
            let longPressed = false;

            const startPress = () => {
                longPressed = false;
                pressTimer = setTimeout(() => {
                    longPressed = true;
                    const dIdx = parseInt(item.dataset.day);
                    if (this.engine?.isDaySealed?.(dIdx)) return;
                    triggerHaptic('impact');
                    if (confirm(`Reset Day ${dIdx + 1}?`)) {
                        this.engine?.resetDayLogs?.(dIdx);
                    }
                }, 800);
            };

            const cancelPress = () => clearTimeout(pressTimer);

            item.addEventListener('pointerdown', startPress);
            item.addEventListener('pointerup', cancelPress);
            item.addEventListener('pointerleave', cancelPress);
            item.addEventListener('pointercancel', cancelPress);
            item.addEventListener('contextmenu', e => e.preventDefault());

            item.addEventListener('click', (e) => {
                if (longPressed || (e.detail && performance.now()<suppressUntil)) { e.preventDefault(); return; }
                if (this.engine?.setDay) {
                    selectDay(parseInt(item.dataset.day));
                }
            });
        });
    }

    updateNavState(activeDay) {
        this.heroHeader.renderDay(this.engine.protocolData[activeDay], this.engine.getCompletionSummary(activeDay),
            this.engine.isDayCompleted(activeDay) && !this.engine.isDaySealed(activeDay));
        if (!this.els.navDock) return;
        this.els.navDock.style.setProperty('--selected-index', activeDay);
        this.els.navDock.querySelectorAll('.nav-item').forEach((n) => {
            const day = parseInt(n.dataset.day);
            const completed = this.engine?.isDayCompleted?.(day);
            n.classList.toggle('active', day === activeDay);
            n.setAttribute('aria-current', day === activeDay ? 'page' : 'false');
            n.setAttribute('aria-label', `Day ${day + 1}, ${this.engine.protocolData[day].title}${completed ? `, ${this.engine.getSessionStatus?.(day) || 'Recorded'}` : ''}`);
            n.classList.toggle('completed', completed);
        });
    }

    toggleTheme() {
        if (this.themeSwitching) return;

        const isL = document.body.getAttribute('data-theme') === 'light';
        const nextTheme = isL ? 'dark' : 'light';
        const root = document.documentElement;
        const applyTheme = () => {
            root.classList.add('theme-swap');
            document.body.setAttribute('data-theme', nextTheme);
            document.querySelector('meta[name="theme-color"]')?.setAttribute('content', nextTheme === 'dark' ? '#17191c' : '#f1f0eb');
            localStorage.setItem('hv2_theme', nextTheme);
            window.dispatchEvent(new CustomEvent('theme:changed', { detail: { theme: nextTheme } }));
        };
        const finishThemeSwap = () => {
            root.classList.remove('theme-swap');
            this.themeSwitching = false;
        };

        const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
        if (!reduceMotion && typeof document.startViewTransition === 'function') {
            this.themeSwitching = true;
            document.startViewTransition(applyTheme).finished.finally(finishThemeSwap);
            return;
        }

        const scrim = this.els.themeScrim;
        if (!scrim || reduceMotion) {
            applyTheme();
            finishThemeSwap();
            return;
        }

        this.themeSwitching = true;
        root.classList.add('theme-swap');
        scrim.dataset.themeTarget = nextTheme;
        scrim.classList.add('is-covering');

        window.setTimeout(() => {
            applyTheme();
            requestAnimationFrame(() => {
                scrim.classList.remove('is-covering');
                window.setTimeout(() => {
                    scrim.removeAttribute('data-theme-target');
                    finishThemeSwap();
                }, 280);
            });
        }, 170);
    }
}
