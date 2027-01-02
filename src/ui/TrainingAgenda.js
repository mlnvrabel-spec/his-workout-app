import { triggerHaptic } from './Haptics.js';
import { addDays } from '../core/TrainingSchedule.js';
import { recordedSessions } from '../core/TrainingStats.js';
import { icon } from './Icons.js';
import { Modal } from './Modal.js';
import { showNotice, dismissNotice } from './Notices.js';

const escape = value => String(value ?? '').replace(/[&<>"']/g, character => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[character]);
const dayDate = value => new Date(`${value}T12:00:00`);
const dateLabel = value => value ? dayDate(value).toLocaleDateString(undefined, { weekday: 'short', month: 'short', day: 'numeric' }) : 'Not scheduled';

const runOptions = '<option value="run">Norwegian 4×4</option><option value="regular">Regular run · gym optional</option>';
const activityKind = entry => entry?.extraRun ? (entry.runOnly ? 'solo' : 'regular') : entry?.kind;
const activityFields = kind => ['regular', 'solo'].includes(kind)
    ? { kind: 'activity', extraRun: true, runOnly: kind === 'solo' } : { kind };

function impactLines(proposal) {
    const changes = proposal.changes || [];
    const moves = changes.filter(c => c.kind === 'gym' && c.action === 'moved');
    const short = date => dayDate(date).toLocaleDateString(undefined,{day:'numeric', month:'short'});
    const recovery = changes.filter(c => c.recovery)
        .sort((a,b) => (a.to || a.from).localeCompare(b.to || b.from))
        .map(c => `${c.to?'Recovery':'Recovery removed'} · ${dateLabel(c.to || c.from)}`);
    const dates = moves.map(move => `${move.title} · ${short(move.from)} → ${short(move.to)}`);
    if (proposal.runImpact) {
        const {start,end,before,after,deferred,recovery:rest,nextLift} = proposal.runImpact;
        const visible = [`${short(start)} – ${short(end)} · Planned gym sessions ${before} → ${after}`];
        if (deferred) visible.push(`${deferred.title} moves to ${dateLabel(deferred.date)}`);
        const next = [rest && 'Recovery ' + short(rest), nextLift && `Next · ${nextLift.title} ${short(nextLift.date)}`];
        if (next.some(Boolean)) visible.push(next.filter(Boolean).join(' · '));
        if (!moves.length && !rest && !recovery.length && before === after) visible.push('Gym dates unchanged');
        return {visible, more:[...dates,...recovery.filter(line => !rest || line !== 'Recovery · ' + dateLabel(rest))]};
    }
    const visible = recovery.slice(0,1);
    if (moves.length) visible.unshift(moves.length === 1 ? '1 workout moves' : `${moves.length} workouts move`);
    return {visible:[...visible,...dates.slice(0,3)], more:[...dates.slice(3),...recovery.slice(1)]};
}

/** A projection of engine-owned scheduling state. Dialogs only hold unsaved intent. */
export class TrainingAgenda {
    constructor(element, engine) {
        this.element = element;
        this.engine = engine;
        this.daysBefore = 2;
        this.daysAfter = 9;
        this.dialog = document.createElement('div');
        this.dialog.className = 'agenda-dialog';
        document.body.appendChild(this.dialog);
        this.modal = new Modal(this.dialog, () => this.closeDialog(), 'Training schedule');
        this.element.addEventListener('click', event => this.onClick(event));
        this.element.addEventListener('click', event => {
            if (!this.suppressClick) return;
            event.preventDefault();
            event.stopImmediatePropagation();
        }, true);
        this.dialog.addEventListener('click', event => {
            if (event.target === this.dialog || event.target.closest('[data-agenda-cancel]')) this.closeDialog();
        });
        this.element.addEventListener('agenda:date', event => this.showDate(event.detail));
        this.element.addEventListener('agenda:backfill', () => this.addDialog(addDays(this.view.today,-1)));
        this.element.addEventListener('agenda:records', event => this.showRecords(event.detail));
        this.attachDrag();
        window.addEventListener('engine:ready', () => this.render());
        window.addEventListener('garmin:activities_updated', () => this.render());
        window.addEventListener('garmin:review_strength', ({detail})=>{
            const recording=this.engine.garminActivities.find(a=>a.kind==='strength' && a.id===detail);
            if (recording) this.garminLinkDialog(recording);
        });
        window.addEventListener('engine:state_updated', ({detail}) => {
            this.cancelDrag();
            // The Calendar entry point renders the latest schedule before restoring its scroll.
            if (document.body.dataset.view === 'workout' && ['set_saved','set_corrected','exercise_complete'].includes(detail.type)) return;
            this.render();
        });
        this.render();
    }

    showRecords({kind,start,end}) {
        const view = this.engine.getScheduleView(start);
        const entries = view.completedActivities || view.entries;
        const matches = kind ? recordedSessions(entries,start,end).filter(e => e.kind === kind)
            : entries.filter(e => e.date === start && e.status === 'completed');
        const title = kind ? (kind === 'gym' ? 'Gym sessions' : 'Runs') + ' · ' + matches.length : dateLabel(start);
        const range = kind ? `<p class="agenda-entry-date">${dateLabel(start)} – ${dateLabel(end)}</p>` : '';
        const rows = matches.map(e => {
            const name = e.extraRun ? 'Regular run' : e.title;
            return `<button class="agenda-entry" data-calendar-date="${escape(e.date)}"><span class="agenda-entry-copy"><span class="agenda-entry-title">${escape(name)}</span><span class="agenda-entry-context">${dateLabel(e.date)}</span></span>${icon('next')}</button>`;
        }).join('');
        this.dialogHTML(title, range + (rows || '<p class="agenda-form-help">No recorded activities.</p>'),
            kind ? '<button data-agenda-cancel>Close</button>' : `<button class="agenda-primary" data-calendar-date="${escape(start)}">View in Calendar</button>`);
        for (const link of this.dialog.querySelectorAll('[data-calendar-date]')) link.onclick = () => {
            this.closeDialog();
            this.showDate(link.dataset.calendarDate);
        };
    }

    showDate(date) {
        this.selectedDate = date;
        this.explicitDate = true;
        const offset = Math.round((dayDate(date)-dayDate(this.view.today))/86400000);
        this.daysBefore = Math.max(this.daysBefore, 2 + 7*Math.ceil((-offset-2)/7));
        this.daysAfter = Math.max(this.daysAfter, 9 + 7*Math.ceil((offset-9)/7));
        document.getElementById('agenda-home-btn').click();
        requestAnimationFrame(() => {
            const button = this.element.querySelector('.is-selected .agenda-date');
            button?.focus({preventScroll:true});
            button?.scrollIntoView({block:'center'});
        });
    }

    show() {
        this.daysBefore = 2;
        this.daysAfter = 9;
        this.selectedDate = null;
        this.render();
    }

    render() {
        const focused = document.activeElement;
        const focusAction = this.element.contains(focused) ? focused.dataset.agendaAction : null;
        const focusId = focused?.dataset.entryId;
        const focusDate = focused?.dataset.date;
        const previousToday = this.view?.today;
        const anchor = this.engine.storage?.getDateKey?.() || previousToday;
        this.view = this.engine.getScheduleView(anchor ? addDays(anchor, -this.daysBefore) : null);
        const { entries, today } = this.view;
        if (!today) return;
        const { matches, linkedWorkouts, unlinked } = this.view.garmin || {
            matches: new Map(), linkedWorkouts: new Map(), unlinked: []
        };
        this.linkedWorkouts = linkedWorkouts;
        const dates = [];
        for (let offset = -this.daysBefore; offset <= this.daysAfter; offset++) dates.push(addDays(today, offset));
        // Follow Today by default, but keep deliberate backfills and future selections.
        if (!dates.includes(this.selectedDate) || (!this.explicitDate && this.selectedDate === previousToday)) {
            this.selectedDate = today;
            this.explicitDate = false;
        }
        const selected = this.selectedDate;
        const overdue = entries.filter(entry => entry.date < dates[0] && entry.status !== 'completed' && ['gym', 'run'].includes(entry.kind));
        this.element.innerHTML = `
            <div class="agenda-toolbar">
                <h2>${escape(dayDate(selected).toLocaleDateString(undefined, { month: 'long', year: 'numeric' }))}</h2>
                <div class="agenda-calendar-actions" aria-label="Calendar actions">
                    <button type="button" data-agenda-action="add" data-date="${selected}" aria-label="Add activity on ${escape(dateLabel(selected))}">+ ${dayDate(selected).getDate()}</button>
                    <button type="button" data-agenda-action="today">Today</button>
                    <button type="button" class="agenda-options" data-agenda-action="preferences" aria-label="Plan settings" title="Plan settings">${icon('tune')}</button>
                </div>
            </div>
            ${this.view.planning?.conflict ? '<p class="agenda-plan-context" role="status">Fixed dates prevent the preferred run window.</p>' : ''}
            ${this.view.planning?.scheduleConflict ? `<p class="agenda-plan-context" role="status"><strong>Calendar needs attention.</strong> ${escape(this.view.planning.scheduleConflict)} Saved dates are kept until this conflict is resolved.</p>` : ''}
            ${overdue.length ? `<section class="agenda-overdue" aria-label="Earlier unfinished sessions"><h3>Still to account for</h3>${overdue.map(entry => this.entryHTML(entry, true)).join('')}</section>` : ''}
            <div class="agenda-range-actions">
                <button type="button" class="agenda-range" data-agenda-action="earlier" aria-expanded="${this.daysBefore > 2}" aria-controls="agenda-days">Show earlier days</button>
                ${this.daysBefore > 2 ? '<button type="button" class="agenda-range" data-agenda-action="hide-earlier" aria-controls="agenda-days">Collapse earlier days</button>' : ''}
            </div>
            <div class="agenda-days" id="agenda-days">${dates.map(date => {
                const items = entries.filter(entry => entry.date === date);
                const imports = unlinked.filter(({activity}) => activity.started.slice(0, 10) === date);
                const count = items.length + imports.length;
                const cards = items.map(entry => this.entryHTML(entry, false, count > 1 && entry.kind === 'rest'));
                cards.push(...imports.map(({activity, counted}) => this.garminCardHTML(activity, date, matches.get(activity.id), counted)));
                return `<section class="agenda-day ${date === today ? 'is-today' : ''} ${date === selected ? 'is-selected' : ''} ${date < today ? 'is-past' : ''}" data-date="${date}" aria-label="${escape(dateLabel(date))}${date === today ? ', today' : ''}">
                    <button type="button" class="agenda-date" data-agenda-action="select" data-date="${date}" aria-label="Select ${escape(dateLabel(date))}" aria-pressed="${date === selected}"><span>${date === today ? 'Today' : dayDate(date).toLocaleDateString(undefined, { weekday: 'short' })}</span><strong>${dayDate(date).getDate()}</strong><span>${dayDate(date).toLocaleDateString(undefined, { month: 'short' })}</span></button>
                    <div class="agenda-day-content">${count ? `<div class="agenda-items ${count > 1 ? 'is-grouped' : ''}">${cards.join('')}</div>` : this.emptyDayHTML(date, today)}</div>
                </section>`;
            }).join('')}</div>
            <div class="agenda-range-actions">
                <button type="button" class="agenda-range" data-agenda-action="later" aria-expanded="${this.daysAfter > 9}" aria-controls="agenda-days">Show next 7 days</button>
                ${this.daysAfter > 9 ? '<button type="button" class="agenda-range" data-agenda-action="hide-later" aria-controls="agenda-days">Collapse later days</button>' : ''}
            </div>`;
        if (focusAction) [...this.element.querySelectorAll('[data-agenda-action]')].find(button => button.dataset.agendaAction === focusAction && button.dataset.entryId === focusId && button.dataset.date === focusDate)?.focus({ preventScroll: true });
    }

    emptyDayHTML(date, today) {
        if (date < today) return '<p class="agenda-empty"><span class="sr-only">No activity recorded</span></p>';
        return `<button type="button" class="agenda-entry agenda-entry--available" data-agenda-action="add" data-date="${date}" aria-label="Available · ${escape(dateLabel(date))} · Add activity${this.view.undoDates?.[date] ? ' or undo this date’s edit' : ''}"><span class="agenda-entry-copy"><span class="agenda-entry-title">Available</span><span class="agenda-entry-context">${this.view.undoDates?.[date] ? 'Appointment removed · Undo in details' : 'Nothing planned'}</span></span></button>`;
    }

    garminCardHTML({ id, started, kind, norwegian, split: namedSplit }, date, match, counted) {
        const strength = kind === 'strength';
        const override = this.engine.garminWorkoutLinks?.[id];
        const split = match?.startsWith('split:') ? this.view.workouts?.find(workout => `split:${workout.day}` === match)
            : this.view.entries.find(entry => entry.id === match);
        const needsReview = strength && id && !split && override !== null;
        const label = !strength ? (norwegian ? '4×4 matched · Review' : 'Review run') : split ? (override ? 'Split selected · Review' : 'Name matched · Review')
            : needsReview ? 'Review match' : strength && id ? 'Kept separate' : 'Recorded';
        const title = split?.title || (strength ? 'Garmin strength' : 'Garmin run');
        const copy = `<span class="agenda-entry-copy"><span class="agenda-entry-title">${escape(title)}</span><span class="agenda-entry-context">${needsReview ? `<strong>${label}</strong>` : label} · <time datetime="${escape(started)}">${escape(started.slice(11, 16))}</time></span></span>`;
        const css = `agenda-entry agenda-entry--${strength ? 'gym' : 'run'}${counted ? ' is-recorded' : ''}`;
        if (!strength && id) return `<button type="button" class="${css}" data-agenda-action="review-run" data-entry-id="${escape(id)}" data-date="${date}">${copy}</button>`;
        return strength && id
            ? `<button type="button" class="${css}" data-agenda-action="garmin-link" data-entry-id="${escape(id)}" data-date="${date}">${copy}</button>`
            : `<div class="${css}">${copy}</div>`;
    }

    restOptionsDialog(date) {
        this.dialogHTML('Rest', `<p class="agenda-entry-date">${escape(dateLabel(date))}</p><p class="agenda-form-help">This day is available: no workout or saved Rest is scheduled. Save Rest for this date only, or set recurring rest days.</p>`, '<button type="button" data-agenda-cancel>Close</button><button type="button" data-agenda-recurring>Recurring rest days</button><button type="button" class="agenda-primary" data-agenda-save-rest>Save Rest</button>');
        this.dialog.querySelector('[data-agenda-save-rest]').addEventListener('click', () => this.commitChange({ type: 'add', kind: 'rest', date }));
        this.dialog.querySelector('[data-agenda-recurring]').addEventListener('click', () => this.officeDialog());
    }

    entryHTML(entry, includeDate = false, compact = false) {
        const movable = Boolean(entry.movable);
        const recorded = entry.status === 'completed';
        const label = entry.archivedByRestart ? 'Saved sets' : recorded ? (entry.kind === 'gym' ? (this.engine.getSessionStatus?.(entry.day, entry.cycleId) || 'Recorded') : 'Recorded') : entry.status === 'started' ? 'In progress' : entry.kind === 'rest' ? (entry.streakBreak ? 'Training break' : entry.recovery ? 'Recovery after run' : entry.recurring ? 'Repeats weekly' : 'Manual Rest') : entry.date < this.view.today ? (entry.kind === 'gym' ? 'Unfinished' : 'Scheduled · not recorded') : 'Planned';
        const title = entry.recovery && !entry.recurring ? 'Recovery' : entry.kind === 'rest' ? 'Rest' : entry.title;
        const source = entry.streakBreak ? 'Three-day training limit' : entry.recovery ? (entry.recurring ? 'Weekly rest · recovery after run' : 'Day after running') : entry.recurring ? 'Repeats weekly'
            : entry.kind === 'rest' ? 'This date only' : entry.status !== 'planned' ? label : entry.source === 'planner' ? 'Run · cadence plan' : entry.kind === 'gym' ? (entry.pinnedDate ? 'Workout · chosen date' : 'Workout · flexible date') : `${entry.extraRun ? (entry.runOnly ? 'No gym' : 'Gym optional') : entry.kind === 'run' ? 'Run' : 'Activity'} · chosen date`;
        const recording = this.linkedWorkouts?.get(entry.id);
        const garmin = recording ? `Garmin recorded at ${recording.started.slice(11, 16)}` : '';
        const editableRecord = !recording && (entry.correctable || (recorded && entry.source === 'manual' &&
            !entry.watchRun && (entry.kind === 'run' || entry.extraRun)));
        const context = [includeDate ? dateLabel(entry.date) : '', garmin || source, editableRecord ? 'Edit' : '', entry.missedDate ? `Carried from ${dateLabel(entry.missedDate)}` : '', entry.demanding ? 'Demanding activity' : ''].filter(Boolean).join(' · ');
        return `<button type="button" class="agenda-entry agenda-entry--${escape(entry.kind)} ${recorded ? 'is-recorded' : ''} ${compact ? 'agenda-entry--context' : ''}" data-agenda-action="details" data-entry-id="${escape(entry.id)}" data-date="${entry.date}" data-movable="${movable}" aria-label="${escape(`${title} · ${dateLabel(entry.date)} · ${garmin || label}${entry.correctable ? ' · Edit manual record' : entry.movableReason ? ` · ${entry.movableReason}` : ''}`)}">
            <span class="agenda-entry-copy"><span class="agenda-entry-title">${escape(title)}</span>${context && !compact ? `<span class="agenda-entry-context">${escape(context)}</span>` : ''}</span>
            ${recorded ? icon('check') : entry.kind === 'run' || entry.extraRun ? icon('run') : entry.status === 'started' ? '<span class="agenda-progress-mark" aria-hidden="true"></span>' : ''}
        </button>`;
    }

    async onClick(event) {
        const button = event.target.closest('[data-agenda-action]');
        if (!button || button.disabled) return;
        const action = button.dataset.agendaAction;
        const toolbarAdd = action === 'add' && button.closest?.('.agenda-toolbar');
        if ((action === 'today' || action === 'add') && this.engine.state?.workoutDate
            && this.engine.state.workoutDate !== this.engine.storage.getDateKey()) {
            await this.engine.refresh();
            if (this.engine.state.workoutDate !== this.engine.storage.getDateKey()) {
                this.announce('Calendar could not refresh. Try again before making changes.', 'error');
                return;
            }
        }
        const entry = this.view.entries.find(item => item.id === button.dataset.entryId);
        switch (action) {
            case 'details':
                if (entry) {
                    this.entryDialog(entry);
                    if (entry.kind === 'gym' && entry.status === 'started') {
                        this.offerChecklistMatch(entry);
                        const preview = this.engine.previewDiscard(entry.id);
                        if (preview) {
                            this.dialog.querySelector('.agenda-dialog-footer').insertAdjacentHTML('beforeend',
                                '<button type="button" class="agenda-remove" data-discard>Discard workout</button>');
                            this.dialog.querySelector('[data-discard]').onclick = () => this.discardDialog(entry, preview);
                        }
                    }
                    const recording = this.linkedWorkouts?.get(entry.id);
                    if (entry.watchRun) {
                        this.dialog.querySelector('.agenda-dialog-footer').insertAdjacentHTML('beforeend', '<button type="button" data-unlink-run>Unlink Garmin and keep run</button>');
                        this.dialog.querySelector('[data-unlink-run]').onclick = event => this.saveChange({
                            type: 'watchRun', date: entry.date, recordingId: entry.watchRun, unlink: true
                        }, event.currentTarget, 'Garmin unlinked. Run kept in history.');
                    } else if (recording) {
                        this.dialog.querySelector('.agenda-dialog-footer').insertAdjacentHTML('beforeend', '<button type="button" data-garmin-link>Manage Garmin link</button>');
                        this.dialog.querySelector('[data-garmin-link]').addEventListener('click', () => this.garminLinkDialog(recording));
                    }
                }
                break;
            case 'review-run': {
                const run = this.engine.garminActivities.find(a => a.kind === 'run' && a.id === button.dataset.entryId);
                if (run) this.runDialog(run);
                break;
            }
            case 'garmin-link': {
                const recording = this.engine.garminActivities?.find(activity => activity.id === button.dataset.entryId && activity.kind === 'strength');
                if (recording) this.garminLinkDialog(recording);
                break;
            }
            case 'rest-options': this.restOptionsDialog(button.dataset.date); break;
            case 'add': this.addDialog(toolbarAdd ? this.selectedDate : button.dataset.date || this.view.today); break;
            case 'move': if (entry) this.moveDialog(entry); break;
            case 'record': if (entry) this.commitChange({ type: 'complete', id: entry.id }); break;
            case 'office': this.officeDialog(); break;
            case 'preferences': this.preferencesDialog(); break;
            case 'select':
                this.explicitDate = true;
                this.selectedDate = button.dataset.date;
                this.render();
                break;
            case 'today':
                this.selectedDate = null;
                this.render();
                this.element.querySelector('.agenda-day.is-today')?.scrollIntoView({ behavior: this.scrollBehavior(), block: 'start' });
                break;
            case 'earlier': this.daysBefore += 7; this.render(); break;
            case 'hide-earlier':
                this.daysBefore = 2;
                this.render();
                this.element.querySelector('[data-agenda-action="earlier"]')?.focus({ preventScroll: true });
                break;
            case 'later': this.daysAfter += 7; this.render(); break;
            case 'hide-later':
                this.daysAfter = 9;
                this.render();
                this.element.querySelector('[data-agenda-action="later"]')?.focus({ preventScroll: true });
                break;
            case 'open': this.openWorkout(entry); break;
            case 'undo':
                button.disabled = true;
                try {
                    if (await this.engine.undoSchedule()) this.announce('Last schedule change undone.');
                    else this.announce('This change can no longer be undone. Your recorded training stays unchanged.', 'info');
                } catch (error) { this.announce(error.message, 'error'); }
                this.render();
                break;
        }
    }

    openWorkout(entry) {
        if (entry?.kind === 'gym' && entry.cycleId === this.view.currentCycleId) this.element.dispatchEvent(new CustomEvent('agenda:open-workout', { bubbles: true, detail: { sessionId: entry.id, date: entry.date, day: entry.day, cycleId: entry.cycleId } }));
    }

    scrollBehavior() { return window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth'; }

    announce(message, kind) {
        showNotice(message, this.drag?.active ? 'drag' : kind);
    }

    dialogHTML(title, body, footer) {
        this.dialogView = this.view;
        this.dialog.setAttribute('aria-label', title);
        this.dialog.innerHTML = `<div class="agenda-dialog-panel"><div class="agenda-dialog-heading"><h2>${escape(title)}</h2><button type="button" data-agenda-cancel aria-label="Close dialog"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="m6 6 12 12M18 6 6 18"/></svg></button></div>${body}<p class="agenda-dialog-error" role="alert"></p><div class="agenda-dialog-footer">${footer}</div></div>`;
        if (this.dialog.hidden) this.modal.open();
        else this.dialog.querySelector('input, select, button')?.focus({ preventScroll: true });
    }

    closeDialog() {
        this.dialogView = null;
        const previous = this.modal.previousFocus?.dataset;
        this.modal.close();
        if (previous?.agendaAction) {
            const buttons = [...this.element.querySelectorAll('[data-agenda-action]')];
            (buttons.find(button => button.dataset.agendaAction === previous.agendaAction && button.dataset.entryId === previous.entryId && button.dataset.date === previous.date)
                || buttons.find(button => button.dataset.agendaAction === 'details' && previous.date && button.dataset.date === previous.date)
                || buttons.find(button => button.dataset.agendaAction === 'add' && button.dataset.date === previous.date)
                || buttons.find(button => button.dataset.agendaAction === 'add'))?.focus({ preventScroll: true });
        }
    }

    bindCardUndo(undo) {
        if (!undo) return;
        const footer = this.dialog.querySelector('.agenda-dialog-footer');
        if (!footer?.insertAdjacentHTML) return;
        footer.insertAdjacentHTML('beforeend', `<button type="button" data-card-undo ${undo.available ? '' : 'disabled'}>Undo this change</button>${undo.reason ? `<p class="agenda-form-help">${escape(undo.reason)}</p>` : ''}`);
        this.dialog.querySelector('[data-card-undo]')?.addEventListener('click', async event => {
            const button = event.currentTarget;
            button.disabled = true;
            try {
                if (!await this.engine.undoSchedule(undo.id, undo.token)) {
                    throw new Error('Could not undo this change. Reopen the card to review the latest saved activity.');
                }
                if (!button.isConnected) return;
                this.closeDialog(); this.announce('This card’s edit was undone. Independent edits were kept.'); this.render();
            } catch (error) {
                if (!button.isConnected) return;
                button.disabled = false;
                this.dialog.querySelector('.agenda-dialog-error').textContent = error.message;
            }
        });
    }

    previewImpact(form, intent) {
        const panel = form.querySelector('.agenda-impact');
        panel.innerHTML = '';
        if (!intent || !form.checkValidity()) return null;
        try {
            const proposal = this.engine.previewSchedule(intent);
            const {visible,more} = impactLines(proposal);
            const rows = lines => lines.map(line => `<div>${escape(line)}</div>`).join('');
            panel.innerHTML = rows(visible) + (more.length ? `<details><summary>${more.length} more changes</summary>${rows(more)}</details>` : '');
            return proposal;
        } catch (error) {
            panel.textContent = error.message;
            return null;
        }
    }

    plannedDialog(entry, date) {
        const title = entry ? (entry.kind === 'rest' ? 'Rest' : entry.title) : 'Add activity';
        this.dialogHTML(title, `<form id="agenda-plan-form" class="agenda-form"><label>Activity<select name="kind"><option value="gym">Workout</option>${runOptions}<option value="solo">Regular run · no gym</option><option value="rest">Rest</option><option value="activity">Other activity</option></select></label><label>Date<input name="date" type="date" value="${date}" min="${this.view.today}" required></label><div class="agenda-activity-fields" hidden><label>Name<input name="title" type="text" maxlength="80" value="${entry?.kind === 'activity' ? escape(entry.title) : ''}" required></label><label class="agenda-checkbox"><input name="demanding" type="checkbox" ${entry?.demanding ? 'checked' : ''}>Demanding activity</label></div><label class="agenda-checkbox agenda-record-choice" hidden><input name="performed" type="checkbox">Record completed activity</label><p class="agenda-form-help"></p><div class="agenda-impact" aria-live="polite"></div></form>`, `${entry ? '<button type="button" class="agenda-remove">Delete</button>' : ''}<button type="button" data-agenda-cancel>Cancel</button>${entry?.kind === 'rest' ? '<button type="button" data-agenda-recurring>Recurring rest days</button>' : ''}${entry?.kind === 'gym' && entry.cycleId === this.view.currentCycleId ? '<button type="button" data-agenda-open>Open workout</button>' : ''}<button type="submit" class="agenda-primary" form="agenda-plan-form">Save activity</button>`);
        const form = this.dialog.querySelector('form');
        const save = this.dialog.querySelector('[form="agenda-plan-form"]');
        form.elements.kind.value = activityKind(entry) || 'run';
        let preview;
        const readIntent = () => {
            const kind = form.elements.kind.value, selectedDate = form.elements.date.value;
            const performed = form.elements.performed.checked;
            const extra = kind === 'activity' ? { title: form.elements.title.value.trim(), demanding: form.elements.demanding.checked } : activityFields(kind);
            return !entry ? { type: 'add', kind, date: selectedDate, performed, ...extra }
                : performed && kind === activityKind(entry) && selectedDate === entry.date ? { type: 'complete', id: entry.id }
                : kind === activityKind(entry) && kind !== 'activity' ? { type: 'move', id: entry.id, date: selectedDate, performed }
                : { type: 'change', id: entry.id, kind, date: selectedDate, performed, ...extra };
        };
        const update = () => {
            const kind = form.elements.kind.value;
            form.querySelector('.agenda-activity-fields').hidden = kind !== 'activity';
            form.elements.title.disabled = kind !== 'activity';
            const canRecord = ['run', 'activity', 'regular', 'solo'].includes(kind) && form.elements.date.value === this.view.today;
            form.querySelector('.agenda-record-choice').hidden = !canRecord;
            if (!canRecord) form.elements.performed.checked = false;
            const changed = !entry || kind !== activityKind(entry) || form.elements.date.value !== entry.date || form.elements.performed.checked
                || (kind === 'activity' && (form.elements.title.value.trim() !== entry.title || form.elements.demanding.checked !== Boolean(entry.demanding)));
            save.disabled = !changed;
            save.textContent = form.elements.performed.checked ? 'Record activity' : entry ? 'Save activity' : 'Plan activity';
            form.querySelector('.agenda-form-help').textContent = kind === 'regular' ? 'You can lift the same day. Your 4×4 timing stays separate.' : kind === 'solo' ? 'Moves flexible gym sessions off this date without adding a recovery day.' : form.elements.performed.checked ? 'Record what you completed today.' : kind === 'run' ? 'Reserve this date and the following recovery day. Unfinished gym workouts keep their order.'
                : entry?.recurring ? 'Changes apply to this occurrence only.' : kind === 'gym' ? 'Plan the next eligible workout in your rolling split.' : 'Reserve this date. Flexible workouts will update.';
            preview = this.previewImpact(form, changed ? readIntent() : null);
        };
        form.addEventListener('change', update); form.addEventListener('input', update); update();
        form.addEventListener('submit', event => {
            event.preventDefault(); if (save.disabled) return;
            this.saveChange(readIntent(), save, undefined, preview).then(() => {
                if (form.isConnected) update();
            });
        });
        this.dialog.querySelector('.agenda-remove')?.addEventListener('click', event => this.saveChange({ type: 'remove', id: entry.id }, event.currentTarget, 'Appointment deleted. Undo is available on this date.'));
        this.dialog.querySelector('[data-agenda-recurring]')?.addEventListener('click', () => this.officeDialog());
        this.dialog.querySelector('[data-agenda-open]')?.addEventListener('click', () => { this.closeDialog(); this.openWorkout(entry); });
        this.bindCardUndo(entry ? entry.undo : this.view.undoDates?.[date]);
    }

    bindPlanSettings(readIntent) {
        const form = this.dialog.querySelector('form');
        const panel = document.createElement('div');
        panel.className = 'agenda-impact';
        panel.setAttribute('aria-live','polite');
        form.append(panel);
        let preview;
        const update = () => { preview = this.previewImpact(form, readIntent(form.elements)); };
        form.addEventListener('input', update);
        form.addEventListener('submit', async event => {
            event.preventDefault();
            await this.commitChange(readIntent(form.elements), preview);
            if (form.isConnected) update();
        });
    }

    preferencesDialog() {
        const prefs = this.view.preferences || { runTargetDays: 7, runLatestDays: 10, gymTargetPerWeek: 3.5 };
        this.dialogHTML('Plan settings', `<form id="agenda-preferences-form" class="agenda-form"><label>Aim for a 4×4 every (days)<input type="number" name="target" min="2" max="30" step="1" value="${prefs.runTargetDays}" required></label><label>Give 4×4 priority by (days)<input type="number" name="latest" min="2" max="60" step="1" value="${prefs.runLatestDays}" required></label><label>28-day gym target (sessions / week)<input type="number" name="gym" min="0.5" max="7" step="0.5" value="${prefs.gymTargetPerWeek}" required></label><p>Plan up to three demanding days in a row, including gym sessions and 4×4 runs. A 4×4 reserves the next day for recovery. The gym target is a rolling average. Recorded and fixed dates stay protected.</p></form>`, '<button type="button" data-agenda-recurring>Recurring rest days</button><button type="submit" class="agenda-primary" form="agenda-preferences-form">Save preferences</button>');
        this.dialog.querySelector('[data-agenda-recurring]').addEventListener('click', () => this.officeDialog());
        this.bindPlanSettings(values => ({ type:'preferences', preferences:{
            runTargetDays:Number(values.target.value), runLatestDays:Number(values.latest.value), gymTargetPerWeek:Number(values.gym.value)
        }}));
        this.bindCardUndo(this.view.settingsUndo);
    }

    addDialog(date) {
        if (date >= this.view.today) return this.plannedDialog(null, date);
        const workouts = this.view.workouts || [];
        this.dialogHTML('Add to your agenda', `<form id="agenda-add-form" class="agenda-form"><label>Activity<select name="kind"><option value="gym">Gym session (past)</option>${runOptions}<option value="rest">Rest</option><option value="activity">Other activity</option></select></label><div class="agenda-gym-fields" hidden><label>Workout performed<select name="workoutDay" required><option value="">Choose workout</option>${workouts.map(workout => `<option value="${workout.day}">${escape(workout.title)}</option>`).join('')}</select></label></div><label>Date<input name="date" type="date" value="${date}" max="${addDays(this.view.today, -1)}" required></label><div class="agenda-activity-fields" hidden><label>Name<input name="title" type="text" maxlength="80" placeholder="For example, a hike"></label><label class="agenda-checkbox"><input name="demanding" type="checkbox">Demanding activity</label></div><p class="agenda-form-help" aria-live="polite"></p></form>`, '<button type="button" data-agenda-cancel>Cancel</button><button type="submit" class="agenda-primary" form="agenda-add-form">Save activity</button>');
        const form = this.dialog.querySelector('form');
        const submit = this.dialog.querySelector('[form="agenda-add-form"]');
        form.elements.kind.value = date < this.view.today ? 'gym' : 'run';
        const update = () => {
            const kind = form.elements.kind.value;
            const activity = kind === 'activity';
            form.querySelector('.agenda-activity-fields').hidden = !activity;
            form.elements.title.required = activity;
            form.querySelector('.agenda-gym-fields').hidden = kind !== 'gym';
            form.elements.workoutDay.disabled = kind !== 'gym';
            submit.textContent = kind === 'gym' ? 'Save workout' : kind === 'rest' ? 'Save Rest' : form.elements.date.value <= this.view.today ? 'Record activity' : 'Plan activity';
            const selected = workouts.find(workout => String(workout.day) === form.elements.workoutDay.value);
            const past = form.elements.date.value < this.view.today;
            form.querySelector('.agenda-form-help').textContent = kind === 'gym'
                ? (selected ? `The future split recalculates from recorded training when you save ${selected.title}. You can move later dates or Undo.` : 'Choose the workout you actually performed. The future split recalculates when you save.')
                : past ? 'Record what happened on this date. The future plan updates when you save.'
                : ['run', 'activity', 'regular', 'solo'].includes(kind) && form.elements.date.value === this.view.today ? 'Adding this records it today. No separate completion step.'
                : 'This reserves the day. Any affected gym sessions move forward in order.';
        };
        form.addEventListener('change', update);
        update();
        form.addEventListener('submit', event => {
            event.preventDefault();
            const kind = form.elements.kind.value;
            if (kind === 'gym') this.saveWorkout({ type: 'recordGym', day: form.elements.workoutDay.value === '' ? null : Number(form.elements.workoutDay.value), date: form.elements.date.value }, submit);
            else this.commitChange({ type: 'add', ...activityFields(kind), date: form.elements.date.value, ...(kind === 'activity' ? { title: form.elements.title.value.trim(), demanding: form.elements.demanding.checked } : {}), performed: (['run', 'activity', 'regular', 'solo'].includes(kind) && form.elements.date.value <= this.view.today) || (kind === 'rest' && form.elements.date.value < this.view.today) });
        });
        this.bindCardUndo(this.view.undoDates?.[date]);
    }

    async saveWorkout(intent, button) {
        return this.saveChange(intent, button, 'Workout saved. Future dates updated. Undo is available until affected training changes.');
    }

    async saveChange(intent, button, message = 'Calendar updated. Undo is available.', preview = null) {
        if (button?.disabled || this.engine.pending) return;
        if (button) button.disabled = true;
        const errorMessage = this.dialog.querySelector('.agenda-dialog-error');
        if (errorMessage) errorMessage.textContent = '';
        try {
            // A broadcast can update the list underneath an open dialog. Guard Delete
            // and any regenerated preview, while allowing edits to unrelated cards.
            if (intent.id && this.dialogView && this.dialogView !== this.view) {
                const card = view => view.entries.find(entry => entry.id === intent.id);
                const opened = card(this.dialogView), current = card(this.view);
                const fields = ['date', 'kind', 'title', 'status', 'source', 'day', 'cycleId', 'extraRun',
                    'runOnly', 'demanding', 'pinnedDate', 'recurring', 'watchRun', 'correctable'];
                if (!opened || !current || fields.some(key => opened[key] !== current[key])) {
                    throw new Error('This activity changed. Reopen it to review the latest saved details.');
                }
            }
            const proposal = preview || this.engine.previewSchedule(intent);
            const saved = await this.engine.applySchedule(proposal);
            if (!saved) throw new Error(this.engine.state?.scheduleNotice || 'The workout could not be saved. Try again.');
            if (intent.type === 'move') triggerHaptic('light');
            if (!this.dialog.hidden) this.closeDialog();
            const moves = (proposal.changes || []).filter(change => change.kind === 'gym' && change.action === 'moved');
            const changedDates = moves.slice(0, 3).map(change => `${change.title} moved to ${dateLabel(change.to)}`);
            if (moves.length > 3) changedDates.push(`+${moves.length - 3} more workout dates changed`);
            const warnings = proposal.warnings || [];
            if (warnings.length) changedDates.push(warnings[0]);
            if (warnings.length > 1) changedDates.push(`${warnings.length - 1} more notices.`);
            this.announce([message, ...changedDates].join('\n'));
            this.render();
        } catch (error) {
            if (button) button.disabled = false;
            if (error.code === 'WORKOUT_EXISTS' && error.replaceable && intent.type === 'recordGym' && !intent.replaceId) {
                const title = this.view.workouts.find(workout => workout.day === intent.day)?.title || 'this workout';
                if (window.confirm(`${error.entry.title} is already recorded on ${dateLabel(error.entry.date)}. Replace it with ${title}?`)) {
                    return this.saveChange({ ...intent, replaceId: error.entry.id }, button, 'Workout replaced. Future dates updated. Undo is available until affected training changes.');
                }
                return;
            }
            if (errorMessage && !this.dialog.hidden) errorMessage.textContent = error.message;
            else this.announce(error.message, 'error');
        }
    }

    moveDialog(entry, date = entry.date) {
        this.entryDialog(entry, date);
    }

    discardDialog(entry, preview) {
        this.dialogHTML(`Discard ${entry.title}?`, `<p class="agenda-entry-date">${escape(dateLabel(entry.date))}</p>
            <p class="agenda-form-help">Remove the checks and ${preview.count} saved set${preview.count === 1 ? '' : 's'} from this device. The split returns to the plan. Garmin recordings stay unchanged.</p>`,
            '<button type="button" data-agenda-cancel>Cancel</button><button type="button" class="agenda-remove" data-confirm-discard>Discard workout</button>');
        this.dialog.querySelector('[data-confirm-discard]').onclick = async event => {
            event.currentTarget.disabled = true;
            if (!await this.engine.discardWorkout(preview)) {
                this.dialog.querySelector('.agenda-dialog-error').textContent = 'Could not discard. Reopen the workout and check the saved sets.';
                return;
            }
            this.dialogHTML('Workout discarded', '<p class="agenda-form-help">The workout is back in your plan.</p>',
                '<button type="button" data-agenda-cancel>Done</button>');
            this.bindCardUndo(this.view.undoDates[entry.date]);
        };
    }

    entryDialog(entry, date = entry.date) {
        if (entry.status === 'completed' && entry.source === 'manual' && !entry.watchRun && (entry.kind === 'run' || entry.extraRun)) {
            this.dialogHTML('Edit run', `<form class="agenda-form" id="edit-run"><p>${escape(dateLabel(date))}</p>
                <label>Run type<select name="kind">${runOptions}</select></label></form>`,
                '<button type="button" data-agenda-cancel>Cancel</button><button type="submit" class="agenda-primary" form="edit-run">Save run</button>');
            const form = this.dialog.querySelector('form');
            const current = entry.extraRun ? 'regular' : 'run';
            form.elements.kind.value = current;
            form.onsubmit = event => {
                event.preventDefault();
                const kind = form.elements.kind.value;
                if (kind === current) return this.closeDialog();
                this.saveChange({type:'correctRun', id:entry.id, kind}, this.dialog.querySelector('[form="edit-run"]'), 'Run type updated.');
            };
            this.bindCardUndo(entry.undo);
            return;
        }
        if (entry.correctable) return this.recordDialog(entry);
        if (entry.movable && entry.date >= this.view.today && date >= this.view.today) return this.plannedDialog(entry, date);
        const title = entry.recovery && !entry.recurring ? 'Recovery' : entry.kind === 'rest' ? 'Rest' : entry.title;
        const editable = Boolean(entry.movable);
        const currentGym = entry.kind === 'gym' && entry.cycleId === this.view.currentCycleId;
        const recordable = ['run', 'activity'].includes(entry.kind) && entry.status !== 'completed' && entry.date <= this.view.today;
        const exercises = (this.engine.summaries?.find(summary => summary.id === entry.id)?.exercises || this.engine.protocolData?.[entry.day]?.exercises || []);
        const prescription = entry.kind === 'gym' && exercises.length ? `<ul class="agenda-exercises">${exercises.map(exercise => `<li>${escape(exercise.name)}</li>`).join('')}</ul>` : '';
        const restDescription = entry.kind === 'rest' ? `<p class="agenda-form-help">${entry.streakBreak ? escape(entry.movableReason) : entry.recovery ? 'Recovery is reserved by the preceding run. Move or change that run to update this day.' : entry.recurring ? 'Recurring Rest. Repeats weekly; moving or deleting this date changes only this occurrence.' : entry.status === 'completed' ? 'Rest recorded for this date only.' : 'Manual Rest. Reserved for this date only.'}</p>` : '';
        this.dialogHTML(title, `<p class="agenda-entry-date">${escape(dateLabel(entry.date))}</p>${restDescription}${editable ? `<form id="agenda-move-form" class="agenda-form"><label>Date<input name="date" type="date" value="${date}" ${entry.kind === 'gym' ? `min="${this.view.today}"` : ''} required></label><p class="agenda-form-help"></p></form>` : `<p class="agenda-form-help">${escape(entry.movableReason || 'Recorded history stays unchanged.')}</p>`}${prescription}`, `${editable ? '<button type="button" class="agenda-remove">Delete</button>' : ''}<button type="button" data-agenda-cancel>Close</button>${entry.kind === 'rest' ? '<button type="button" data-agenda-recurring>Recurring rest days</button>' : ''}${currentGym ? '<button type="button" data-agenda-open>Open workout</button>' : ''}${recordable ? '<button type="button" data-agenda-record>Record activity</button>' : ''}${editable ? '<button type="submit" class="agenda-primary" form="agenda-move-form">Save date</button>' : ''}`);
        this.bindCardUndo(entry.undo);
        this.dialog.querySelector('[data-agenda-recurring]')?.addEventListener('click', () => this.officeDialog());
        this.dialog.querySelector('[data-agenda-open]')?.addEventListener('click', () => { this.closeDialog(); this.openWorkout(entry); });
        this.dialog.querySelector('[data-agenda-record]')?.addEventListener('click', () => this.commitChange({ type: 'complete', id: entry.id }));
        this.dialog.querySelector('.agenda-remove')?.addEventListener('click', event => this.saveChange({ type: 'remove', id: entry.id }, event.currentTarget, entry.kind === 'rest' ? 'Rest removed. Undo is available.' : 'Removed from the plan. Undo is available until affected training changes.'));
        if (!editable) return;
        const form = this.dialog.querySelector('form');
        const update = () => {
            const recording = ['run', 'activity'].includes(entry.kind) && form.elements.date.value <= this.view.today;
            form.querySelector('.agenda-form-help').textContent = recording ? 'This records the existing activity on that date.' : entry.recurring ? 'Changes apply to this occurrence only.' : 'Other unfinished workouts keep their order.';
            const save = this.dialog.querySelector('[form="agenda-move-form"]');
            save.disabled = form.elements.date.value === entry.date;
            save.textContent = recording ? 'Record on this date' : 'Save date';
        };
        form.addEventListener('change', update);
        update();
        form.addEventListener('submit', event => { event.preventDefault(); this.commitChange({ type: 'move', id: entry.id, date: form.elements.date.value, performed: ['run', 'activity'].includes(entry.kind) && form.elements.date.value <= this.view.today }); });
    }

    runDialog(run) {
        const date = run.started.slice(0, 10);
        const same = this.view.entries.filter(e => e.date === date && e.kind === 'run');
        const options = [];
        const add = (label, extra, entryId, runOnly = false) => {
            const intent = { type: 'watchRun', recordingId: run.id, date, extra, entryId, runOnly };
            try {
                const preview = this.engine.previewSchedule(intent);
                const moves = preview.changes.filter(c => c.kind === 'gym' && c.action === 'moved');
                const impact = moves.slice(0, 2).map(c => `${c.title} → ${dateLabel(c.to)}`).join(' · ');
                options.push({ label, intent, preview, impact: [impact, ...preview.warnings].filter(Boolean).join(' · ') });
            } catch (error) { options.push({ label, impact: error.message }); }
        };
        if (!same.length) add('Record Norwegian 4×4', false);
        for (const e of same.filter(e => !e.watchRun)) add(e.status === 'completed' ? 'Link recorded 4×4' : 'Complete planned 4×4', false, e.id);
        for (const e of this.view.entries.filter(e => e.date === date && e.extraRun && !e.watchRun)) add(e.status === 'completed' ? 'Link recorded regular run' : 'Complete planned regular run', true, e.id);
        add('Regular run · gym optional', true);
        if (date === this.view.today) add('Regular run · no gym', true, undefined, true);
        this.dialogHTML('Review Garmin run', `<p class="agenda-entry-date">${dateLabel(date)} · ${escape(run.started.slice(11,16))}${run.norwegian ? ' · 4×4 name matched' : ''}</p>
            <p class="agenda-form-help">A 4×4 reserves the following day for recovery. Regular runs count in averages without resetting your 4×4 schedule.</p>
            <div class="agenda-form">${options.map((o,i) => `<button type="button" class="settings-action-btn" data-run-option="${i}" ${o.intent ? '' : 'disabled'}>${o.label}</button>${o.impact ? `<p class="agenda-form-help">${escape(o.impact)}</p>` : ''}`).join('')}</div>`,
            '<button type="button" data-agenda-cancel>Decide later</button>');
        for (const button of this.dialog.querySelectorAll('[data-run-option]')) {
            const option = options[Number(button.dataset.runOption)];
            button.onclick = () => this.saveChange(option.intent, button, 'Run linked. Undo is available.', option.preview);
        }
    }

    offerChecklistMatch(entry, recording = null) {
        const matches = this.engine.garminChecklistMatches(entry)
            .filter(activity => !recording || activity.id === recording.id);
        if (!matches.length) return;
        const label = recording ? `Review checklist from ${dateLabel(entry.date)}` : 'Review Garmin match';
        this.dialog.querySelector('.agenda-dialog-footer').insertAdjacentHTML('beforeend',
            `<button type="button" data-review-checklist>${escape(label)}</button>`);
        this.dialog.querySelector('[data-review-checklist]').onclick = () => {
            const options = matches.map(activity =>
                `<option value="${escape(activity.id)}">${escape(dateLabel(activity.started.slice(0, 10)))} · ${escape(activity.started.slice(11, 16))}</option>`).join('');
            this.dialogHTML(`Link ${entry.title}?`, `
                <form class="agenda-form" id="agenda-checklist-form">
                    <label>Garmin workout<select name="recording" required>${matches.length > 1 ? '<option value="">Choose a recording</option>' : ''}${options}</select></label>
                    <p class="agenda-form-help">Only link these if they were the same workout. Your ${escape(dateLabel(entry.date))} checklist and saved sets will count once on the Garmin date. This removes the separate Resume card.</p>
                </form>`, '<button type="button" data-agenda-cancel>Cancel</button><button type="submit" class="agenda-primary" form="agenda-checklist-form">Link workout</button>');
            this.dialog.querySelector('form').onsubmit = async event => {
                event.preventDefault();
                const activity = matches.find(item => item.id === event.currentTarget.elements.recording.value);
                const save = this.dialog.querySelector('[form="agenda-checklist-form"]');
                if (!activity || save.disabled) return;
                save.disabled = true;
                const linked = await this.engine.confirmGarminChecklist(entry, activity);
                if (!save.isConnected) return;
                if (!linked) {
                    save.disabled = false;
                    this.dialog.querySelector('.agenda-dialog-error').textContent = 'Could not link this workout. Reopen Calendar and check both dates.';
                    return;
                }
                this.closeDialog();
                this.showDate(activity.started.slice(0, 10));
                this.announce('Workout linked. Checklist and sets kept.');
            };
        };
    }

    garminLinkDialog(recording) {
        const date = recording.started.slice(0, 10);
        const links = this.engine.garminWorkoutLinks;
        const current = this.engine.getGarminWorkoutMatches(this.view.entries).get(recording.id) || links[recording.id];
        const taken = new Set(Object.entries(links).filter(([id]) => id !== recording.id).map(([, workout]) => workout));
        const choices = this.view.entries.filter(entry => entry.kind === 'gym' && entry.date === date && !taken.has(entry.id));
        const selected = current || (choices.length === 1 ? choices[0].id : null);
        const options = choices.map(entry => {
            const status = entry.status === 'completed' ? 'Recorded' : entry.status === 'started' ? 'In progress' : 'Planned';
            return `<option value="${escape(entry.id)}" ${entry.id === selected ? 'selected' : ''}>${escape(entry.title)} · ${status}</option>`;
        }).join('');
        const splitOptions = (this.view.workouts || []).map(workout => {
            const value = `split:${workout.day}`;
            return `<option value="${value}" ${value === selected ? 'selected' : ''}>${escape(workout.title)}</option>`;
        }).join('');
        const dateAndTime = `<p class="agenda-entry-date">${escape(dateLabel(date))} · ${escape(recording.started.slice(11, 16))}</p>`;
        const form = `<form id="agenda-garmin-link-form" class="agenda-form"><label>Workout performed<select name="workout" required><option value="">Choose workout</option>${options ? `<optgroup label="On this date">${options}</optgroup>` : ''}<optgroup label="Choose a split">${splitOptions}</optgroup></select></label></form>`;
        this.dialogHTML('Link Garmin strength', dateAndTime + form, `<button type="button" data-agenda-cancel>Close</button>${current ? '<button type="button" data-garmin-unlink>Unlink</button>' : ''}<button type="submit" class="agenda-primary" form="agenda-garmin-link-form">Save link</button>`);
        const save = async workoutId => {
            try {
                await this.engine.linkGarminWorkout(recording.id, workoutId);
                this.closeDialog();
                this.announce(workoutId ? 'Garmin recording linked.' : 'Garmin recording kept separate.');
                const linkedEntry = workoutId && !workoutId.startsWith('split:');
                const action = linkedEntry ? 'details' : 'garmin-link';
                [...this.element.querySelectorAll(`[data-agenda-action="${action}"]`)]
                    .find(card => card.dataset.entryId === (linkedEntry ? workoutId : recording.id))?.focus({ preventScroll: true });
            } catch (error) {
                this.dialog.querySelector('.agenda-dialog-error').textContent = error.message;
            }
        };
        this.dialog.querySelector('form')?.addEventListener('submit', event => {
            event.preventDefault();
            save(event.currentTarget.elements.workout.value);
        });
        this.dialog.querySelector('[data-garmin-unlink]')?.addEventListener('click', () => save(null));
        if (current?.startsWith('split:')) {
            const draft = this.view.entries.find(e => e.kind === 'gym' && e.cycleId === this.view.currentCycleId
                && e.status === 'started' && `split:${e.day}` === current);
            if (draft) this.offerChecklistMatch(draft, recording);
        }
    }

    recordDialog(entry) {
        this.dialogHTML(entry.title, `<p class="agenda-entry-date">${escape(dateLabel(entry.date))}</p><form id="agenda-record-form" class="agenda-form"><label>Workout performed<select name="workoutDay" required>${(this.view.workouts || []).map(workout => `<option value="${workout.day}" ${workout.day === entry.day ? 'selected' : ''}>${escape(workout.title)}</option>`).join('')}</select></label><p class="agenda-form-help">Unstarted future workouts will follow the corrected record. Completed training stays unchanged.</p></form>`, '<button type="button" class="agenda-remove">Delete</button><button type="button" data-agenda-cancel>Close</button><button type="submit" class="agenda-primary" form="agenda-record-form">Save workout</button>');
        const form = this.dialog.querySelector('form');
        const submit = this.dialog.querySelector('[form="agenda-record-form"]');
        form.addEventListener('submit', event => {
            event.preventDefault();
            const day = form.elements.workoutDay.value === '' ? null : Number(form.elements.workoutDay.value);
            if (day === entry.day) { this.closeDialog(); return; }
            this.saveChange({ type: 'correctGym', id: entry.id, day }, submit, 'Workout corrected. Future plan updated. Undo is available.');
        });
        this.dialog.querySelector('.agenda-remove').addEventListener('click', event => this.saveChange({ type: 'removeGymRecord', id: entry.id }, event.currentTarget, 'Manual workout removed. Future plan updated. Undo is available.'));
        this.bindCardUndo(entry.undo);
    }

    officeDialog() {
        const names = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
        this.dialogHTML('Rest days', `<form id="agenda-office-form" class="agenda-form"><p>Rest repeats on Mondays and Thursdays by default. Recorded and started workouts stay in place. Flexible workouts use newly available dates. Dates you explicitly cleared stay available.</p><label>Apply from<input name="effectiveDate" type="date" value="${this.view.today}" min="${this.view.today}" required></label><fieldset><legend>Repeat on</legend><div class="agenda-weekdays">${[1, 2, 3, 4, 5, 6, 0].map(day => `<label class="agenda-checkbox"><input type="checkbox" name="days" value="${day}" ${this.view.officeDays.includes(day) ? 'checked' : ''}>${names[day]}</label>`).join('')}</div></fieldset></form>`, '<button type="button" data-agenda-cancel>Cancel</button><button type="submit" class="agenda-primary" form="agenda-office-form">Save Rest days</button>');
        this.bindPlanSettings(values => ({type:'officeDays', days:[...this.dialog.querySelectorAll('input[name="days"]:checked')].map(input => Number(input.value)), effectiveDate:values.effectiveDate.value}));
        this.bindCardUndo(this.view.recurrenceUndo);
    }

    async commitChange(intent, preview) {
        const button = this.dialog.hidden ? null : this.dialog.querySelector('.agenda-primary, [data-agenda-record]');
        return this.saveChange(intent, button, undefined, preview);
    }

    attachDrag() {
        this.element.addEventListener('pointerdown', event => {
            const card = event.target.closest('.agenda-entry[data-movable="true"]');
            const control = event.target.closest('button, input, select, a, textarea');
            if (!card || event.button !== 0 || event.isPrimary === false || (control && control !== card) || this.engine.pending) return;
            this.cancelDrag();
            this.drag = { card, id: card.dataset.entryId, pointer: event.pointerId, startX: event.clientX, startY: event.clientY, x: event.clientX, y: event.clientY, active: false };
            this.holdTimer = setTimeout(() => {
                if (!this.drag) return;
                this.drag.active = true;
                card.classList.add('is-moving');
                try { card.setPointerCapture(event.pointerId); } catch { this.cancelDrag(); return; }
                triggerHaptic('impact');
                this.announce('Move to a date, then release to save. Escape cancels.');
                this.dragFrame = requestAnimationFrame(() => this.dragTick());
            }, 350);
        });
        this.element.addEventListener('pointermove', event => {
            if (!this.drag || this.drag.pointer !== event.pointerId) return;
            this.drag.x = event.clientX;
            this.drag.y = event.clientY;
            if (!this.drag.active && (Math.abs(event.clientX - this.drag.startX) > 10 || Math.abs(event.clientY - this.drag.startY) > 10)) this.cancelDrag();
            else if (this.drag.active) event.preventDefault();
        });
        this.element.addEventListener('touchmove', event => { if (this.drag?.active && event.cancelable) event.preventDefault(); }, { passive: false });
        this.element.addEventListener('contextmenu', event => { if (this.drag) event.preventDefault(); });
        this.element.addEventListener('pointerup', event => {
            const drag = this.drag;
            if (!drag || drag.pointer !== event.pointerId) return;
            const date = this.dropDate;
            const error = this.dropError;
            this.cancelDrag();
            if (!drag.active) return;
            this.suppressClick = true;
            setTimeout(() => { this.suppressClick = false; }, 400);
            const entry = this.view.entries.find(item => item.id === drag.id);
            if (!entry || !date || date === entry.date) { this.announce('Move cancelled. The schedule is unchanged.', 'info'); return; }
            if (error) { this.announce(error, 'info'); return; }
            if (['run', 'activity'].includes(entry.kind) && date < this.view.today) this.moveDialog(entry, date);
            else this.commitChange({ type: 'move', id: entry.id, date }, drag.preview);
        });
        this.element.addEventListener('pointercancel', () => this.cancelDrag());
        this.element.addEventListener('lostpointercapture', () => this.cancelDrag());
        document.addEventListener('keydown', event => { if (event.key === 'Escape') this.cancelDrag(); });
        window.addEventListener('blur', () => this.cancelDrag());
        document.addEventListener('visibilitychange', () => { if (document.hidden) this.cancelDrag(); });
        document.addEventListener('scroll', () => { if (this.drag && !this.drag.active) this.cancelDrag(); }, true);
    }

    dragTick() {
        const drag = this.drag;
        if (!drag?.active) return;
        const days = [...this.element.querySelectorAll('.agenda-day')];
        const target = days.find(day => { const bounds = day.getBoundingClientRect(); return drag.y >= bounds.top && drag.y <= bounds.bottom && drag.x >= bounds.left && drag.x <= bounds.right; });
        if (target?.dataset.date !== this.dropDate) {
            this.dropError = null;
            const entry = this.view.entries.find(item => item.id === drag.id);
            if (target && entry && target.dataset.date !== entry.date) {
                try {
                    drag.preview = this.engine.previewSchedule({ type: 'move', id: entry.id, date: target.dataset.date, performed: ['run', 'activity'].includes(entry.kind) && target.dataset.date < this.view.today });
                    triggerHaptic('selection');
                    const {visible} = impactLines(drag.preview);
                    this.announce([`Release on ${dateLabel(target.dataset.date)} to save the move.`, ...visible].join(' · '));
                } catch (error) { this.dropError = error.message; this.announce(error.message); }
            }
        }
        this.dropDate = target?.dataset.date;
        days.forEach(day => { day.classList.toggle('is-drop-target', day === target); day.classList.toggle('is-drop-invalid', day === target && Boolean(this.dropError)); });
        const app = document.getElementById('app');
        if (app) {
            const bounds = app.getBoundingClientRect();
            if (drag.y < bounds.top + 72) app.scrollTop -= 8;
            else if (drag.y > bounds.bottom - 72) app.scrollTop += 8;
        }
        this.dragFrame = requestAnimationFrame(() => this.dragTick());
    }

    cancelDrag() {
        clearTimeout(this.holdTimer);
        cancelAnimationFrame(this.dragFrame);
        const drag = this.drag;
        this.drag = null;
        if (drag?.active) dismissNotice('drag');
        this.dropDate = null;
        this.dropError = null;
        if (drag?.card.hasPointerCapture?.(drag.pointer)) drag.card.releasePointerCapture(drag.pointer);
        this.element.querySelectorAll('.is-moving, .is-drop-target, .is-drop-invalid').forEach(node => node.classList.remove('is-moving', 'is-drop-target', 'is-drop-invalid'));
    }
}
