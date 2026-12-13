import { nextSet, typeOfSet, isWorking } from '../core/SetRecord.js';
/**
 * Kai.js (Motion & Interaction Module)
 * Responsible for UI rendering, motion physics, haptics, and event delegation.
 */
import { HeroHeader } from './HeroHeader.js';
import { ExerciseCards, setGuidance } from './ExerciseCards.js';
import { ExerciseReorder } from './ExerciseReorder.js';
import { triggerHaptic } from './Haptics.js';
import { SetEditor } from './SetEditor.js';
import { animateSelection } from './ViewNavigation.js';

function updatePhase(form, engine, refill = true) {
    const id = form.dataset.exercise;
    const history = engine.getPreviousLog(id, true)?.sets || [];
    const today = engine.getExerciseLogs(id);
    const { type, draft, match } = nextSet(history, today, form.elements.phase.value);
    if (refill) {
        form.elements.weight.value = draft?.weight_kg ?? '';
        form.elements.reps.value = draft?.reps ?? '';
    }
    const section = form.closest('.set-logging');
    for (const button of section.querySelectorAll('[data-copy-set]')) {
        if (history[Number(button.dataset.copySet)] === match) button.setAttribute('aria-current', 'step');
        else button.removeAttribute('aria-current');
    }
    const exercise = engine.protocolData[engine.state.day].exercises.find(ex => ex._exerciseId === id);
    section.querySelector('.progression-cue').textContent = type === 'work'
        ? setGuidance(exercise, history.filter(isWorking), today.filter(isWorking))
        : 'Preparation set · excluded from working volume.';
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

        // Motion Physics Curve: "Memory Foam"
        this.memoryFoam = 'cubic-bezier(0.22, 1, 0.36, 1)';
        this.expandedCardId = null;
        this.heroHeader = new HeroHeader();
        this.exerciseCards = new ExerciseCards(this.els.cards, this.engine, this.memoryFoam);

        this.drafts = new Map();
        this.setEditor = new SetEditor(engine, message => this.showFeedback(message));
        renderNetworkStatus(document.getElementById('network-status'));
        const networkButton = document.getElementById('network-status');
        const networkDescription = document.getElementById('network-description');
        const closeNetworkDescription = () => {
            networkDescription.hidden = true;
            networkButton.setAttribute('aria-expanded', 'false');
        };
        networkButton?.addEventListener('click', () => {
            networkDescription.hidden = !networkDescription.hidden;
            networkDescription.textContent = networkButton.getAttribute('aria-label');
            networkButton.setAttribute('aria-expanded', String(!networkDescription.hidden));
        });
        document.addEventListener('click', event => {
            if (networkDescription && !networkDescription.hidden && !networkButton.contains(event.target) && event.target !== networkDescription) closeNetworkDescription();
        });
        document.addEventListener('keydown', event => {
            if (event.key === 'Escape' && networkDescription && !networkDescription.hidden) { closeNetworkDescription(); networkButton.focus(); }
        });
        this.setupListeners();
        this.setupEventDelegation();
        this.exerciseReorder = new ExerciseReorder(this.els.cards, this.engine, message => this.showFeedback(message));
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
                    this.showFeedback(`${this.engine.protocolData[state.day].title} reopened · Exercise checks cleared; saved sets and later progress kept`);
                    if (this.els.completionAnnouncement) this.els.completionAnnouncement.textContent = '';
                }
                if (type === 'cycle_restarted') {
                    this.showFeedback('Workout cycle restarted. Saved history and sets are unchanged.');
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
                        this.els.navDock?.querySelector('.nav-item.active'), this.els.cards,
                        Math.sign(state.day - previousDay), window.matchMedia('(prefers-reduced-motion: reduce)').matches
                    );
                }
            }
        });
        window.addEventListener('engine:error', event => this.showFeedback(event.detail.message, true));
        window.addEventListener('network:state_change', event => {
            renderNetworkStatus(document.getElementById('network-status'), event.detail?.state, event.detail?.personalGarmin);
            const description = document.getElementById('network-description');
            if (description && !description.hidden) description.textContent = document.getElementById('network-status').getAttribute('aria-label');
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
        return JSON.stringify([engine.cycleId, day, sealed, rows]);
    }

    appendSavedSet() {
        const form = this.els.cards.querySelector('.set-form[data-saving]');
        if (!form) return false;
        const id = form.dataset.exercise;
        const sets = this.engine.getExerciseLogs(id);
        if (sets.length !== Number(form.dataset.next) + 1 || this.cardKey(id) !== this.renderedKey) return false;
        const exercise = this.engine.protocolData[this.engine.state.day].exercises.find(ex => ex._exerciseId === id);
        const list = form.closest('.set-logging').querySelector('.logged-sets');
        if (sets.length === 1) list.replaceChildren();
        list.insertAdjacentHTML('beforeend', this.exerciseCards.logRow(exercise, sets.at(-1), false));
        form.dataset.next = String(sets.length);
        const history = this.engine.getPreviousLog(id, true)?.sets || [];
        if (!form.dataset.editedWhileSaving) {
            form.elements.phase.value = nextSet(history, sets).type;
        }
        if (!form.dataset.editedEffort) form.elements.rir.value = '';
        updatePhase(form, this.engine, !form.dataset.editedWhileSaving);
        this.renderedKey = this.cardKey();
        return true;
    }

    /**
     * Acknowledge the explicit completion before the next split settles into view.
     * This is presentation-only; WorkoutEngine remains the completion authority.
     */
    sealCompletedWorkout(session) {
        this.finishedId = session?.id;
        const feedback = document.getElementById('session-feedback');
        if (feedback) feedback.hidden = true;
        this.justCompletedDay = Number.isInteger(session?.day) ? session.day : null;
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
            ? { exercise: focusedForm.dataset.exercise, name: focused.name || 'submit' } : null;

        const guidance = new Map();
        if (this.renderedCycle === this.engine.cycleId && this.renderedDay === state.day) {
            for (const card of this.els.cards?.querySelectorAll('.card-wrapper') || []) {
                guidance.set(`${card.id}:${card.dataset.exname}`, {
                    open: card.querySelector('.technique-disclosure')?.open,
                    cue: card.querySelector('.coach-cue')
                });
            }
        }
        for (const form of this.els.cards?.querySelectorAll('.set-form') || []) {
            this.drafts.set(`${this.renderedCycle}:${this.renderedDay}:${form.dataset.exercise}:${form.dataset.next}`, { weight: form.elements.weight.value, reps: form.elements.reps.value, phase: form.elements.phase.value, rir: form.elements.rir.value });
        }
        const workout = this.engine?.protocolData?.[state.day] || state.currentDayOpts;
        if (!workout) return;

        const doneIds = state.done?.[state.day]
            ? Object.keys(state.done[state.day]).filter(id => state.done[state.day][id])
            : (this.engine?.getDoneArray ? this.engine.getDoneArray(state.day) : []);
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
            card.querySelector('.technique-disclosure').open = Boolean(previous.open);
            if (previous.cue) card.querySelector('.technique-content').append(previous.cue);
        }
        for (const form of this.els.cards?.querySelectorAll('.set-form') || []) {
            const draft = this.drafts.get(`${this.engine.cycleId}:${this.engine.state.day}:${form.dataset.exercise}:${form.dataset.next}`);
            if (draft) { form.elements.weight.value = draft.weight; form.elements.reps.value = draft.reps; form.elements.rir.value = draft.rir; form.elements.phase.value = draft.phase; updatePhase(form, this.engine, false); }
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
            (focusName.name === 'submit' ? form?.querySelector('button[type="submit"]') : form?.elements[focusName.name])?.focus({ preventScroll: true });
        }
    }

    toggleCard(card) {
        const wasActive = this.expandedCardId === card.id;
        this.expandedCardId = wasActive ? null : card.id;
        document.querySelectorAll('.card-wrapper').forEach(item => item.classList.remove('active'));
        this.syncExpandedCards();
        if (!wasActive) {
            card.classList.add('active');
            this.syncExpandedCards();

            if (!this.engine.isDaySealed() && this.chat && !card.querySelector('.coach-cue')) {
                const exercise = this.engine.protocolData[this.engine.state.day].exercises[Number(card.dataset.idx)];
                const cue = document.createElement('p');
                cue.className = 'progression-cue coach-cue';
                cue.textContent = 'Loading coaching cue…';
                card.querySelector('.technique-content').append(cue);
                this.chat.generateCoachingCue(exercise._exerciseId, exercise.name, { targetRir: exercise.rir, repRange: exercise.reps })
                    .then(text => { cue.textContent = text; });
            }
        }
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
            if (expanded && details && !details.open) details.showModal();
            if (!expanded) details?.classList.remove('restored');
            if (!expanded && details?.open) {
                details.close();
                card.querySelector('.ex-info')?.focus({preventScroll:true});
            }
        });
    }

    showFeedback(message, error = false) {
        const feedback = document.getElementById('session-feedback');
        if (!feedback) return;
        feedback.hidden = false;
        feedback.textContent = error ? `${message} Your last saved workout is preserved. Try the action again.` : message;
        feedback.classList.toggle('is-error', error);
    }

    updateSwappedCard(state, detail) {
        const day = detail?.dayIndex;
        const exerciseSlot = detail?.exerciseSlot;
        const workout = this.engine?.protocolData?.[day] || state.currentDayOpts;
        if (!Number.isInteger(day) || !Number.isInteger(exerciseSlot) || !workout) {
            this.render(state);
            return;
        }

        const doneIds = state.done?.[day]
            ? Object.keys(state.done[day]).filter(id => state.done[day][id])
            : (this.engine?.getDoneArray ? this.engine.getDoneArray(day) : []);
        this.exerciseCards.replaceCard(
            day,
            workout,
            exerciseSlot,
            doneIds,
            this.expandedCardId,
            card => this.toggleCard(card),
            (card, event) => this.closeExpandedCard(card, event)
        );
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

        const doneArr = state.done?.[state.day]
            ? Object.keys(state.done[state.day]).filter(id => state.done[state.day][id])
            : (this.engine?.getDoneArray ? this.engine.getDoneArray(state.day) : []);

        const movable = this.engine.busySlots?.(state.day) || [];
        // 1. Update Exercise Cards
        const cards = document.querySelectorAll('.card-wrapper');
        cards.forEach(card => {
            card.querySelector('.check-wrap')?.setAttribute('aria-pressed', String(doneArr.includes(card.id)));
            const handle = card.querySelector('.reorder-handle');
            if (handle) {
                this.exerciseCards.updateBusyButton?.(card, movable);
                handle.setAttribute('aria-expanded', 'false');
                card.querySelector('.reorder-options').hidden = true;
                card.querySelectorAll('[data-move]').forEach(button => { button.disabled = doneArr.includes(card.id); });
                const note = card.querySelector('.reorder-note');
                if (note) note.hidden = !doneArr.includes(card.id);
            }
            if (doneArr.includes(card.id)) {
                card.classList.add('done');
            } else {
                card.classList.remove('done');
            }
        });

        this.updateNavState(state.day);

        // 2. Update Finish Session Button State
        const protocolLen = this.engine?.protocolData?.length || 1;
        const mappedDay = state.day % protocolLen;
        const dOpts = this.engine?.protocolData?.[mappedDay] || state.currentDayOpts;
        if (dOpts && dOpts.exercises) {
            this.exerciseCards.renderFinishButton(this.engine?.getCompletionSummary?.(state.day));
        }
    }

    /**
     * DOM Decoupling: Event Delegation on #cards
     */
    setupEventDelegation() {
        if (!this.els.cards) return;
        this.els.cards.addEventListener('input', event => {
            const form = event.target.closest('.set-form[data-saving]');
            if (form) form.dataset[event.target.name === 'rir' ? 'editedEffort' : 'editedWhileSaving'] = 'true';
        });
        this.els.cards.addEventListener('change', event => {
            if (event.target.matches('.set-form [name="phase"]')) updatePhase(event.target.form, this.engine);
        });
        this.els.cards.addEventListener('keydown', event => {
            if (event.key === 'Enter' && event.target.matches('.set-form input[name="weight"]')) {
                event.preventDefault();
                event.target.form.elements.reps.focus();
            }
        });

        // 1. Click Handling
        this.els.cards.addEventListener('click', async (e) => {
            const edit = e.target.closest('[data-edit-set]');
            if (edit) {
                const card = edit.closest('.card-wrapper');
                this.toggleCard(card);
                this.setEditor.onReturn = () => {
                    const current = document.getElementById(card.id);
                    if (current?.dataset.exname === card.dataset.exname) this.toggleCard(current);
                };
                this.setEditor.open(edit.dataset.exercise, Number(edit.dataset.editSet)); return; }
            const replacement = e.target.closest('[data-replace-exercise]');
            if (replacement) {
                const wrap = replacement.closest('.card-wrapper');
                const slot = Number(wrap.dataset.idx);
                if (await this.engine.swapExercise(this.engine.state.day, slot, replacement.dataset.replaceExercise)) {
                    triggerHaptic('exerciseSwapped');
                    document.getElementById(wrap.id)?.querySelector('.reorder-handle')?.focus({ preventScroll: true });
                    this.showFeedback('Exercise replaced · Previous sets remain saved');
                }
                return;
            }
            // Explicit completion is always available as a manual override.
            if (e.target.closest('#continue-workout-btn, [data-continue]')) {
                if (await this.engine.continueWorkout()) this.els.navDock.querySelector('.nav-item.active')?.focus({preventScroll:true});
                return;
            }
            const finishBtn = e.target.closest('#finish-workout-btn');
            if (finishBtn) {
                const finished = await this.engine?.finishSession?.();
                if (finished) {
                    triggerHaptic('bulkCompleted');
                    const receipt = this.els.cards.querySelector('.workout-receipt');
                    if (receipt && document.body.dataset.view === 'workout') {
                        receipt.querySelector('[data-continue]').focus({preventScroll:true});
                        if (!window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
                            receipt.animate([{opacity:.55,transform:'translateY(6px)'},{opacity:1,transform:'none'}],
                                {duration:420,easing:'cubic-bezier(.2,.8,.2,1)'});
                        }
                    }
                }
                return;
            }

            const undoBtn = e.target.closest('#undo-workout-btn');
            if (undoBtn) {
                const reopened = await this.engine?.reopenLastDay?.();
                if (reopened) triggerHaptic('exerciseUnchecked');
                return;
            }

            // Checkbox completion
            if (e.target.closest('.check-wrap')) {
                e.stopPropagation();
                const wrap = e.target.closest('.card-wrapper');
                if (wrap && this.engine?.toggleComplete && !this.engine.isDaySealed?.(this.engine.state.day)) {
                    triggerHaptic(wrap.classList.contains('done') ? 'exerciseUnchecked' : 'exerciseChecked');
                    this.engine.toggleComplete(wrap.id, this.engine.state.day);
                }
                return;
            }

        });

        this.els.cards.addEventListener('click', event => {
            const button = event.target.closest('[data-copy-set], [data-rep]');
            if (!button) return;
            const form = button.closest('.set-logging').querySelector('.set-form');
            if (form.dataset.saving) return;
            if (button.dataset.rep) {
                form.elements.reps.stepUp(Number(button.dataset.rep));
            } else {
                const set = this.engine.getPreviousLog(form.dataset.exercise, true)?.sets[Number(button.dataset.copySet)];
                if (!set) return;
                form.elements.phase.value = typeOfSet(set);
                updatePhase(form, this.engine, false);
                form.elements.weight.value = set.weight_kg;
                form.elements.reps.value = set.reps;
            }
        });
        this.els.cards.addEventListener('submit', async event => {
            const form = event.target.closest('.set-form');
            if (!form) return;
            event.preventDefault();
            if (form.dataset.saving) return;
            const inputs = [form.elements.weight, form.elements.reps];
            inputs.forEach(input => { input.removeAttribute('aria-invalid'); input.removeAttribute('aria-describedby'); });
            const invalid = inputs.find(input => !input.checkValidity());
            const feedback = form.querySelector('.set-feedback');
            if (invalid) {
                const message = invalid.name === 'weight' ? 'Enter a load from 0 to 2000 kg, in steps of 0.25 kg.' : 'Enter a whole number of reps from 1 to 1000.';
                invalid.setAttribute('aria-invalid', 'true');
                feedback.id = `set-feedback-${form.dataset.exercise}`;
                invalid.setAttribute('aria-describedby', feedback.id);
                feedback.hidden = false;
                feedback.textContent = message;
                feedback.classList.add('is-error');
                invalid.focus();
                return;
            }
            form.dataset.saving = 'true';
            const session = this.engine.currentSession.session_id;
            const button = form.querySelector('button[type="submit"]');
            button.disabled = true;
            button.textContent = 'Saving…';
            form.setAttribute('aria-busy', 'true');
            const exercise = this.engine.protocolData[this.engine.state.day].exercises.find(ex => ex._exerciseId === form.dataset.exercise);
            const saved = await this.engine.logExercise(exercise.name, form.elements.weight.value, form.elements.reps.value, form.elements.rir.value === '' ? null : 10 - Number(form.elements.rir.value), form.elements.phase.value);
            const currentForm = this.engine.currentSession.session_id === session
                ? [...this.els.cards.querySelectorAll('.set-form')].find(item => item.dataset.exercise === form.dataset.exercise) : null;
            const currentFeedback = currentForm?.querySelector('.set-feedback');
            if (currentFeedback) {
                currentFeedback.hidden = false;
                currentFeedback.classList.toggle('is-error', !saved);
                currentFeedback.textContent = saved ? 'Set saved on this device' : (document.getElementById('session-feedback')?.textContent || 'Set not saved. Your previous sets are preserved. Try again.');
            }
            if (saved) {
                triggerHaptic('setSaved');
                const row = currentForm?.closest('.exercise-sheet[open]')?.querySelector('.logged-sets li:last-child');
                if (row && !window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
                    row.classList.add('just-saved');
                    Promise.allSettled(row.getAnimations().map(animation => animation.finished))
                        .then(() => row.classList.remove('just-saved'));
                }
            }
            if (currentForm) {
                currentForm.removeAttribute('aria-busy');
                delete currentForm.dataset.saving;
                const currentButton = currentForm.querySelector('button[type="submit"]');
                currentButton.disabled = false;
                currentButton.textContent = `Log set ${(this.engine.getExerciseLogs?.(form.dataset.exercise)?.length || 0) + 1}`;
            }
            form.removeAttribute('aria-busy');
            button.disabled = false;
            delete form.dataset.saving;
            delete form.dataset.editedWhileSaving;
            delete form.dataset.editedEffort;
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
            if (armed && (!swipe.armed || previous !== action)) triggerHaptic('exerciseSwapped');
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
        const card = this.els.cards.querySelector('.card-wrapper:not(.done,.is-skipped)');
        if (!card || this.engine.isDaySealed()) return false;
        const app = document.getElementById('app');
        const top = app.scrollTop + card.getBoundingClientRect().top - this.els.header.getBoundingClientRect().bottom - 12;
        app.scrollTo({ top: Math.max(0, top), behavior: 'instant' });
        card.querySelector('.ex-info').focus({preventScroll:true});
        return true;
    }

    onSyncQueued(detail) {
        // Frosted-glass "Syncing..." pill
        let pill = document.getElementById('kai-sync-pill');
        if (!pill) {
            pill = document.createElement('div');
            pill.id = 'kai-sync-pill';
            pill.innerText = 'Syncing...';
            Object.assign(pill.style, {
                position: 'fixed',
                top: '20px',
                left: '50%',
                transform: 'translateX(-50%)',
                padding: '8px 16px',
                background: 'rgba(255, 255, 255, 0.1)',
                backdropFilter: 'blur(10px)',
                WebkitBackdropFilter: 'blur(10px)',
                borderRadius: '20px',
                color: 'var(--text1)',
                fontSize: '0.9rem',
                fontWeight: '600',
                zIndex: '9999',
                opacity: '0',
                transition: `opacity 0.3s ${this.memoryFoam}`
            });
            document.body.appendChild(pill);
            void pill.offsetWidth; // Reflow
        }

        pill.style.opacity = '1';
        clearTimeout(this.syncPillTimeout);
        this.syncPillTimeout = setTimeout(() => pill.style.opacity = '0', 1500);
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
        this.els.navDock.addEventListener('pointerup', e => {
            const origin = start;
            start = null;
            if (!origin || origin.pointerId !== e.pointerId || e.timeStamp-origin.timeStamp >= 750) return;
            const dx = e.clientX-origin.clientX;
            if (Math.abs(dx) < 48 || Math.abs(dx) < Math.abs(e.clientY-origin.clientY)*1.6) return;
            suppressUntil = performance.now()+350;
            this.engine.setDay((this.engine.state.day + (dx<0?1:-1) + navItems.length)%navItems.length);
        });
        navItems.forEach(item => {
            let pressTimer;
            let longPressed = false;

            const startPress = () => {
                longPressed = false;
                pressTimer = setTimeout(() => {
                    longPressed = true;
                    triggerHaptic('dayResetReady');
                    const dIdx = parseInt(item.dataset.day);
                    if(!this.engine?.isDaySealed?.(dIdx) && confirm(`Reset Day ${dIdx + 1}?`)) {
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
                    this.engine.setDay(parseInt(item.dataset.day));
                }
            });
        });
    }

    updateNavState(activeDay) {
        this.heroHeader.renderDay(this.engine.protocolData[activeDay], this.engine.getCompletionSummary(activeDay));
        if (!this.els.navDock) return;
        this.els.navDock.style.setProperty('--selected-index', activeDay);
        this.els.navDock.querySelectorAll('.nav-item').forEach((n) => {
            const day = parseInt(n.dataset.day);
            const completed = this.engine?.isDayCompleted?.(day);
            n.classList.toggle('active', day === activeDay);
            n.setAttribute('aria-current', day === activeDay ? 'page' : 'false');
            n.setAttribute('aria-label', `Day ${day + 1}, ${this.engine.protocolData[day].title}${completed ? `, ${this.engine.getSessionStatus?.(day) || 'Recorded'}` : ''}`);
            n.classList.toggle('completed', completed);
            n.classList.toggle('completed--just-finished', completed && day === this.justCompletedDay);
        });

        if (this.justCompletedDay !== null && this.justCompletedDay !== undefined) {
            const completedDay = this.justCompletedDay;
            this.justCompletedDay = null;
            setTimeout(() => this.els.navDock?.querySelector(`[data-day="${completedDay}"]`)?.classList.remove('completed--just-finished'), 460);
        }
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

    initWebGL() {
        const wrap = document.getElementById('canvas-wrap');
        if (!wrap || !window.THREE) return;
        const scene = new THREE.Scene();
        scene.fog = new THREE.FogExp2(0x0a0a0d, 0.002);

        const camera = new THREE.PerspectiveCamera(75, window.innerWidth / window.innerHeight, 1, 1000);
        camera.position.z = 40;

        const renderer = new THREE.WebGLRenderer({ alpha: true, antialias: true });
        renderer.setSize(window.innerWidth, window.innerHeight);
        renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
        wrap.appendChild(renderer.domElement);

        const geometry = new THREE.BufferGeometry();
        const vertices = [];
        const size = 200;
        for ( let i = 0; i < 800; i ++ ) {
            const x = (Math.random() - 0.5) * size;
            const y = (Math.random() - 0.5) * size;
            const z = (Math.random() - 0.5) * size;
            vertices.push(x, y, z);
        }
        geometry.setAttribute('position', new THREE.Float32BufferAttribute(vertices, 3));

        const material = new THREE.PointsMaterial({
            color: 0xc9a96e,
            size: 0.3,
            transparent: true,
            opacity: 0.15
        });

        const particles = new THREE.Points(geometry, material);
        scene.add(particles);

        let mx = 0, my = 0;
        window.addEventListener('mousemove', e => {
            mx = (e.clientX / window.innerWidth) * 2 - 1;
            my = -(e.clientY / window.innerHeight) * 2 + 1;
        });

        function animate() {
            requestAnimationFrame(animate);
            particles.rotation.y += 0.0002;
            particles.rotation.x += 0.0001;
            camera.position.x += (mx * 5 - camera.position.x) * 0.02;
            camera.position.y += (my * 5 - camera.position.y) * 0.02;
            camera.lookAt(scene.position);
            renderer.render(scene, camera);
        }
        animate();

        window.addEventListener('resize', () => {
            camera.aspect = window.innerWidth / window.innerHeight;
            camera.updateProjectionMatrix();
            renderer.setSize(window.innerWidth, window.innerHeight);
        });
    }
}
