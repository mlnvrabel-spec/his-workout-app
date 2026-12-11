/**
 * Kai.js (Motion & Interaction Module)
 * Responsible for UI rendering, motion physics, haptics, and event delegation.
 */
import { HeroHeader } from './HeroHeader.js';
import { ExerciseCards } from './ExerciseCards.js';
import { ExerciseReorder } from './ExerciseReorder.js';
import { triggerHaptic } from './Haptics.js';
import { SetEditor } from './SetEditor.js';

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
            if (type === 'saving' || type === 'saved') {
                this.exerciseCards.renderFinishButton(this.engine.getCompletionSummary());
                this.els.cards?.setAttribute('aria-busy', String(this.engine.pending));
                return;
            }
            if (type === 'exercise_complete') {
                this.updateCompletionState(state);
            } else if (type === 'exercise_swap') {
                this.render(state);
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
                    if (app) app.scrollTop = 0;
                }
                this.render(state);
            }
        });
        window.addEventListener('set:logged', (e) => this.onSetLogged(e.detail));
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

    /**
     * Acknowledge the explicit completion before the next split settles into view.
     * This is presentation-only; WorkoutEngine remains the completion authority.
     */
    sealCompletedWorkout(session) {
        this.showFeedback(`${session?.title || 'Workout'} saved · Next: ${this.engine.protocolData[this.engine.state.activeDay].title}`);
        this.justCompletedDay = Number.isInteger(session?.day) ? session.day : null;
        const app = document.getElementById('app');
        if (app) app.scrollTop = 0;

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
        this.els.cards?.classList.remove('just-finished');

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
            this.drafts.set(`${this.renderedCycle}:${this.renderedDay}:${form.dataset.exercise}`, { weight: form.elements.weight.value, reps: form.elements.reps.value });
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
        for (const card of this.els.cards?.querySelectorAll('.card-wrapper') || []) {
            const previous = guidance.get(`${card.id}:${card.dataset.exname}`);
            if (!previous) continue;
            card.querySelector('.technique-disclosure').open = Boolean(previous.open);
            if (previous.cue) card.querySelector('.technique-content').append(previous.cue);
        }
        for (const form of this.els.cards?.querySelectorAll('.set-form') || []) {
            const draft = this.drafts.get(`${this.engine.cycleId}:${this.engine.state.day}:${form.dataset.exercise}`);
            if (draft) { form.elements.weight.value = draft.weight; form.elements.reps.value = draft.reps; }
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
            this.scrollCardToTop(card);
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
        if (!card.classList.contains('active') || event.target.closest('.card-head, input, button, summary, details, .set-logging, .check-wrap')) return;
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
            if (details) details.hidden = !expanded;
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

        // 1. Update Exercise Cards
        const cards = document.querySelectorAll('.card-wrapper');
        cards.forEach(card => {
            card.querySelector('.check-wrap')?.setAttribute('aria-pressed', String(doneArr.includes(card.id)));
            const handle = card.querySelector('.reorder-handle');
            if (handle) {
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
        this.els.cards.addEventListener('keydown', event => {
            if (event.key === 'Enter' && event.target.matches('.set-form input[name="weight"]')) {
                event.preventDefault();
                event.target.form.elements.reps.focus();
            }
        });

        // Pointer state for swipes
        let isDragging = false;
        let isVerticalScroll = false;
        let isSwapping = false;
        let startX = 0, startY = 0, currentX = 0;
        let activeCard = null, activeWrap = null, activeBg = null, activeHead = null;

        // 1. Click Handling
        this.els.cards.addEventListener('click', async (e) => {
            const edit = e.target.closest('[data-edit-set]');
            if (edit) { this.setEditor.open(edit.dataset.exercise, Number(edit.dataset.editSet)); return; }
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
            if (e.target.closest('#continue-workout-btn')) { await this.engine.continueWorkout(); return; }
            const finishBtn = e.target.closest('#finish-workout-btn');
            if (finishBtn) {
                const finished = await this.engine?.finishSession?.();
                if (finished) {
                    triggerHaptic('bulkCompleted');
                    this.els.cards?.classList.add('just-finished');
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
            const button = form.querySelector('button[type="submit"]');
            button.disabled = true;
            button.textContent = 'Saving…';
            form.setAttribute('aria-busy', 'true');
            const exercise = this.engine.protocolData[this.engine.state.day].exercises.find(ex => ex._exerciseId === form.dataset.exercise);
            const saved = await this.engine.logExercise(exercise.name, form.elements.weight.value, form.elements.reps.value);
            const currentForm = [...this.els.cards.querySelectorAll('.set-form')].find(item => item.dataset.exercise === form.dataset.exercise);
            const currentFeedback = currentForm?.querySelector('.set-feedback');
            if (currentFeedback) {
                currentFeedback.hidden = false;
                currentFeedback.classList.toggle('is-error', !saved);
                currentFeedback.textContent = saved ? 'Set saved on this device' : (document.getElementById('session-feedback')?.textContent || 'Set not saved. Your previous sets are preserved. Try again.');
            }
            if (saved) {
                triggerHaptic('setSaved');
                currentForm?.closest('.card-wrapper')?.querySelector('.logged-sets li:last-child')?.classList.add('just-saved');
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
        });

        // 2. Pointer Gestures (Swipe to complete & Swipe to swap)
        this.els.cards.addEventListener('pointerdown', (e) => {
            const control = e.target.closest('input, textarea, select, a, button, summary, [contenteditable], .reorder-options');
            if (control && !control.matches('.ex-info')) return;

            // Check if we're hitting a swappable head
            activeHead = e.target.closest('.card-head[data-swappable="true"]');

            const card = e.target.closest('.card');
            if (!card) return;

            isDragging = true;
            isVerticalScroll = false;
            isSwapping = false;
            startX = e.clientX;
            startY = e.clientY;
            currentX = 0;
            activeCard = card;
            activeWrap = card.closest('.card-wrapper');
            activeBg = activeWrap.querySelector('.swipe-bg');

            if (!activeHead) {
                activeWrap.classList.add('dragging');
                activeCard.style.transition = 'none';
            }
        });

        this.els.cards.addEventListener('pointermove', (e) => {
            if (!isDragging || !activeCard) return;

            const diffY = Math.abs(e.clientY - startY);
            const diffX = e.clientX - startX;

            // Detect vertical scroll and abort swipe
            if (!isSwapping && diffY > 10 && Math.abs(diffX) < 15) {
                isVerticalScroll = true;
                isDragging = false;
                if (!activeHead) {
                    activeWrap.classList.remove('dragging');
                    activeCard.style.transition = `transform 0.3s ${this.memoryFoam}, height 0.4s ${this.memoryFoam}`;
                }
                try { (activeHead || activeCard).releasePointerCapture(e.pointerId); } catch(err) {}
                activeCard = null; activeHead = null;
                return;
            }

            // Handle horizontal move
            if (activeHead) {
                // Swap logic (left or right)
                if (Math.abs(diffX) > 8 && Math.abs(diffX) > diffY * 1.5) {
                    isSwapping = true;
                    try { activeHead.setPointerCapture(e.pointerId); } catch(err) {}
                    e.preventDefault(); // prevent scroll
                    const nameEl = activeHead.querySelector('.ex-name');
                    if (nameEl) nameEl.style.transform = `translateX(${Math.round(diffX * 0.25)}px)`;
                }
            } else {
                // Swipe to complete logic (right only)
                if (Math.abs(diffX) > 10) {
                    try { activeCard.setPointerCapture(e.pointerId); } catch(err) {}
                }
                currentX = diffX;
                if (currentX < 0) currentX = 0;
                activeCard.style.transform = `translateX(${currentX}px)`;
                if (activeBg) {
                    activeBg.style.opacity = Math.min(currentX / 100, 1);
                    if (currentX > 60) activeBg.classList.add('active');
                    else activeBg.classList.remove('active');
                }
            }
        });

        const onPointerEnd = (e) => {
            if (isVerticalScroll || !isDragging || !activeCard) {
                isVerticalScroll = false;
                return;
            }
            isDragging = false;
            try { (activeHead || activeCard).releasePointerCapture(e.pointerId); } catch(err) {}

            if (activeHead) {
                const diffX = e.clientX - startX;
                if (isSwapping) {
                    activeWrap.dataset.swipeHandled = 'true';
                    setTimeout(() => delete activeWrap.dataset.swipeHandled, 300);
                }
                const nameEl = activeHead.querySelector('.ex-name');
                if (nameEl) {
                    nameEl.style.transform = '';
                    nameEl.style.transition = `transform 0.25s ${this.memoryFoam}`;
                    setTimeout(() => nameEl.style.transition = '', 300);
                }

                if (!this.engine.isDaySealed() && isSwapping && Math.abs(diffX) > 44) {
                    const direction = diffX < 0 ? 1 : -1;
                    triggerHaptic('exerciseSwapped');
                    if (nameEl) {
                        nameEl.classList.add('ex-name--swap');
                        setTimeout(() => nameEl.classList.remove('ex-name--swap'), 350);
                    }
                    if (this.engine?.cycleSwap) {
                        const slot = parseInt(activeWrap.dataset.idx);
                        this.engine.cycleSwap(this.engine.state.day, slot, direction);
                    }
                }
            } else {
                activeWrap.classList.remove('dragging');
                if (currentX > 60) {
                    triggerHaptic(activeWrap.classList.contains('done') ? 'exerciseUnchecked' : 'exerciseSwipeCompleted');
                    if (this.engine?.toggleComplete && !this.engine.isDaySealed?.(this.engine.state.day)) {
                        this.engine.toggleComplete(activeWrap.id, this.engine.state.day);
                    }
                }

                activeCard.style.transition = `transform 0.3s ${this.memoryFoam}`;
                activeCard.style.transform = 'translateX(0px)';
                if (activeBg) {
                    activeBg.style.opacity = 0;
                    activeBg.classList.remove('active');
                }

                // Restore height transition after transform settles
                const c = activeCard;
                setTimeout(() => {
                    if (c) c.style.transition = `transform 0.3s ${this.memoryFoam}, height 0.4s ${this.memoryFoam}`;
                }, 300);
            }

            activeCard = null; activeWrap = null; activeBg = null; activeHead = null;
        };

        this.els.cards.addEventListener('pointerup', onPointerEnd);
        const cancelSwipe = () => {
            activeWrap?.classList.remove('dragging');
            if (activeCard) { activeCard.style.transform = ''; activeCard.style.transition = ''; }
            const name = activeHead?.querySelector('.ex-name');
            if (name) name.style.transform = '';
            if (activeBg) { activeBg.style.opacity = 0; activeBg.classList.remove('active'); }
            isDragging = false;
            activeCard = activeWrap = activeBg = activeHead = null;
        };
        this.els.cards.addEventListener('pointercancel', cancelSwipe);
        this.els.cards.addEventListener('exercise:reorder_started', cancelSwipe);
    }

    scrollCardToTop(cardWrap) {
        const app = document.getElementById('app');
        if (!app || !this.els.header) return;

        const alignCard = () => {
            if (!cardWrap.classList.contains('active')) return;

            const cardTop = cardWrap.getBoundingClientRect().top;
            const visibleTop = this.els.header.getBoundingClientRect().bottom + 12;
            const correction = cardTop - visibleTop;
            if (Math.abs(correction) <= 8) return;

            const reducedMotion = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
            app.scrollBy({ top: correction, behavior: reducedMotion ? 'auto' : 'smooth' });
        };

        cancelAnimationFrame(this.cardScrollFrame);
        this.cardScrollFrame = requestAnimationFrame(alignCard);

        const details = cardWrap.querySelector('.card-details');
        details?.addEventListener('transitionend', event => {
            if (event.propertyName === 'max-height') {
                clearTimeout(this.cardScrollSettleTimeout);
                alignCard();
            }
        }, { once: true });
        clearTimeout(this.cardScrollSettleTimeout);
        this.cardScrollSettleTimeout = setTimeout(alignCard, 550);
    }

    /**
     * Micro-Interactions
     */
    onSetLogged(detail) {
        if (!detail || !detail.exerciseId) return;

        const cards = document.querySelectorAll('.card-wrapper');
        let targetCard = null;
        for (let c of cards) {
            // Find by matching id (e.g. ex-0-1), dataset exercise name, or the resolved exerciseName
            if (c.id === detail.exerciseId ||
                c.dataset.exname === detail.exerciseId ||
                (detail.exerciseName && c.dataset.exname === detail.exerciseName)) {
                targetCard = c;
                break;
            }
        }

        if (targetCard) {
            // Subtle Green Glow confirming the save
            const innerCard = targetCard.querySelector('.card');
            if (innerCard) {
                const originalShadow = innerCard.style.boxShadow;
                innerCard.style.transition = `box-shadow 0.3s ${this.memoryFoam}`;
                innerCard.style.boxShadow = '0 0 0 2px var(--teal-dim)';
                setTimeout(() => innerCard.style.boxShadow = originalShadow, 800);
            }
        }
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
                if (longPressed) { e.preventDefault(); return; }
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
