import { setTypes } from '../core/SetRecord.js';

// Tab-scoped, disposable input only. Never feed an unfinished draft to stats,
// backups or sync, and never apply one automatically after a page reload.
const storageKey = 'hv3_set_drafts';
const fields = ['weight','reps','phase','rir'];

// Chrome ignores an empty string assigned to RadioNodeList.value. Explicitly
// check the unreported option so a previous set's effort cannot carry over.
export function setDraftValue(control, value) {
    if (value === '' && control.length) {
        for (const option of control) if (option.value === '') option.checked = true;
    } else control.value = value;
}

export class SetDrafts {
    constructor(engine) {
        this.engine = engine;
        this.items = new Map();
        try {
            const stored = JSON.parse(sessionStorage.getItem(storageKey));
            if (Array.isArray(stored)) for (const draft of stored) {
                if (!fields.every(key => typeof draft?.[key] === 'string' && draft[key].length <= 24) ||
                    !Object.hasOwn(setTypes,draft.phase) || !/^[0-5]?$/.test(draft.rir) ||
                    !Array.isArray(draft.edited) || !draft.edited.every(key => fields.includes(key))) continue;
                this.items.set(draft.id,{...draft, offer:true});
            }
        } catch { /* Storage may be disabled. Keep in-memory drafts available. */ }
    }

    persist() {
        try {
            if (this.items.size) sessionStorage.setItem(storageKey,JSON.stringify([...this.items.values()]));
            else sessionStorage.removeItem(storageKey);
        } catch { /* A draft is optional. Logging still uses IndexedDB. */ }
    }

    context(day, exercise) {
        const {engine} = this;
        const session = `${engine.cycleId}:${day}`;
        const sets = engine.logs.find(log => log.session_id === session && log.exercise_id === exercise)?.sets || [];
        return JSON.stringify([engine.storage.getDateKey(),session,exercise,sets]);
    }

    prune() {
        for (const [id,draft] of this.items) {
            const {day,exercise} = draft;
            if (!this.engine.protocolData[day]?.exercises.some(ex => ex._exerciseId === exercise) ||
                this.engine.isDaySealed(day) || draft.context !== this.context(day,exercise)) this.items.delete(id);
        }
        this.persist();
    }

    edited(form) {
        const draft = this.items.get(`${this.engine.state.day}:${form.dataset.exercise}`);
        return draft && !draft.offer ? draft.edited : [];
    }

    track(form, ...names) {
        const day = this.engine.state.day, exercise = form.dataset.exercise;
        const id = `${day}:${exercise}`;
        const prior = this.items.get(id);
        const edited = [...new Set([...(prior?.offer ? [] : prior?.edited || []), ...names])];
        const values = Object.fromEntries(fields.map(key => [key,form.elements[key].value]));
        this.items.set(id,{day,exercise,id,context:this.context(day,exercise),edited,...values});
        form.querySelector('.restore-draft').hidden = true;
        this.persist();
        return edited;
    }

    restore(form, accept = false) {
        const draft = this.items.get(`${this.engine.state.day}:${form.dataset.exercise}`);
        if (!draft) return false;
        const notice = form.querySelector('.restore-draft');
        if (draft.context !== this.context(draft.day,draft.exercise)) {
            this.drop(form);
            return false;
        }
        if (draft.offer && !accept) {
            const result = [draft.weight && draft.weight + ' kg', draft.reps && draft.reps + ' reps',
                draft.rir && draft.rir + ' RIR'].filter(Boolean).join(' · ');
            notice.querySelector('[data-restore-draft]').textContent = 'Restore unsaved ' + (result || setTypes[draft.phase]);
            notice.hidden = false;
            return false;
        }
        for (const key of fields) setDraftValue(form.elements[key],draft[key]);
        notice.hidden = true;
        draft.offer = false;
        return true;
    }

    drop(form) {
        this.items.delete(`${this.engine.state.day}:${form.dataset.exercise}`);
        form.querySelector('.restore-draft').hidden = true;
        this.persist();
    }
}
