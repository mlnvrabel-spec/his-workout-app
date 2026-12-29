import { triggerHaptic } from './Haptics.js';
import { Modal } from './Modal.js';
import { actualRir, setTypes, typeOfSet, phaseLabel, pairHint, knownLoad } from '../core/SetRecord.js';

export class SetEditor {
    constructor(engine, feedback) {
        this.engine = engine;
        this.feedback = feedback;
        this.panel = document.createElement('section');
        this.panel.className = 'set-editor';
        this.panel.innerHTML = `<form class="set-editor-form">
            <div class="history-head"><h2>Edit set</h2><button type="button" aria-label="Close set editor">×</button></div>
            <p class="set-editor-context"></p>
            <div class="set-editor-fields">
                <label><span class="weight-label">Load · kg</span><input name="weight" type="number" inputmode="decimal" min="0" max="2000" step="0.25" required><small class="pair-hint"></small></label>
                <label>Reps<input name="reps" type="number" inputmode="numeric" min="1" max="1000" step="1" required></label>
            </div>
            <label class="set-phase">Set type<select name="phase">${Object.entries(setTypes).map(([key,label]) => `<option value="${key}">${label}</option>`).join('')}</select></label>
            <label class="set-phase">Actual RIR<select name="rir">
                <option value="keep" hidden></option><option value="">Unreported</option>
                ${[0,1,2,3,4,5].map(n => `<option>${n}</option>`).join('')}
            </select></label>
            <p class="set-editor-effort"></p>
            <p class="set-editor-status" role="status"></p>
            <p class="set-editor-error" role="alert"></p>
            <div class="set-editor-actions"><button type="button" data-delete>Delete</button><button type="button" data-cancel>Cancel</button><button type="submit">Save changes</button></div>
        </form>`;
        document.body.append(this.panel);
        this.form = this.panel.querySelector('form');
        this.modal = new Modal(this.panel, () => this.close(), 'Edit set');
        this.panel.querySelector('[aria-label="Close set editor"]').onclick = () => this.close();
        this.panel.querySelector('[data-cancel]').onclick = () => { if (!this.saving) this.close(); };
        this.panel.querySelector('[data-delete]').onclick = async () => {
            if (this.saving || !this.edit) return;
            const { original } = this.edit;
            const label = this.panel.querySelector('.set-editor-context').textContent;
            if (!window.confirm(`Delete ${label} (${original.weight_kg} kg × ${original.reps}) from this device?`)) return;
            await this.commit(true);
        };
        this.form.addEventListener('submit', event => {
            event.preventDefault();
            if (!this.saving && this.edit) this.commit(false);
        });
    }

    setSaving(operation) {
        clearTimeout(this.saving?.timer);
        this.saving = operation;
        const busy = Boolean(operation);
        const {weight, reps, phase, rir} = this.form.elements;
        weight.readOnly = reps.readOnly = busy;
        phase.disabled = rir.disabled = busy;
        for (const action of this.form.querySelectorAll('.set-editor-actions button')) {
            if (busy) action.setAttribute('aria-disabled','true');
            else action.removeAttribute('aria-disabled');
        }
        const status = this.form.querySelector('.set-editor-status');
        status.textContent = '';
        if (busy) operation.timer = setTimeout(() => {
            status.textContent = operation.deleting ? 'Deleting…' : 'Saving…';
        }, 200);
    }

    async commit(deleting) {
        const {exerciseId, original, sessionId, effort} = this.edit;
        const {weight, reps, phase, rir} = this.form.elements;
        const value = rir.value;
        const rating = value === effort || value === 'keep' ? undefined : value === '' ? null : Number(value);
        const error = this.form.querySelector('.set-editor-error');
        error.textContent = '';
        const operation = {deleting};
        this.setSaving(operation);
        let saved = false;
        try {
            saved = deleting ? await this.engine.deleteSet(exerciseId, original, sessionId)
                : await this.engine.editSet(exerciseId, original.set_number, Number(weight.value), Number(reps.value),
                    original, sessionId, phase.value, rating);
        } catch {
            // Rejected writes leave the submitted values available for retry.
        }
        // Back can dismiss this editor and the same panel can be editing another set.
        if (this.saving !== operation) return;
        this.setSaving(null);
        if (saved) {
            if (!deleting) triggerHaptic('confirmation');
            this.close(deleting ? 'Set deleted on this device' : 'Set corrected on this device');
        } else {
            error.textContent = deleting ? 'Could not delete this set. Reopen Edit and check the saved values.'
                : 'Changes were not saved. If this set changed elsewhere, cancel and open Edit again.';
            error.scrollIntoView({block:'nearest'});
        }
    }

    open(exerciseId, setNumber) {
        const sets = this.engine.getExerciseLogs(exerciseId);
        const original = sets.find(set => set.set_number === setNumber);
        if (!original || this.engine.isDaySealed()) return;
        this.edit = { exerciseId, original: structuredClone(original), sessionId: this.engine.currentSession.session_id };
        const exercise = this.engine.protocolData[this.engine.state.day].exercises.find(ex => ex._exerciseId === exerciseId);
        this.panel.querySelector('.set-editor-context').textContent = `${exercise?.name || 'Exercise'} · ${phaseLabel(sets,sets.indexOf(original))}`;
        const rir = this.form.elements.rir;
        const reported = original.rpe_source === 'reported' && Number.isInteger(original.rpe) && original.rpe >= 5 && original.rpe <= 10;
        const preserve = Number.isFinite(original.rpe) && !reported;
        rir.options[0].hidden = !preserve;
        rir.options[0].textContent = preserve ? `Keep ${actualRir(original)}` : 'Keep recorded effort';
        rir.value = this.edit.effort = preserve ? 'keep' : reported ? String(10-original.rpe) : '';
        const day = this.engine.state.day;
        const slot = this.engine.protocolData[day].exercises.indexOf(exercise);
        const id = `ex-${day}-${slot}`;
        const legacy = Object.hasOwn(this.engine.state.done[day] || {},id) && !this.engine.state.checkSources?.[day]?.[id];
        this.panel.querySelector('.set-editor-effort').textContent = legacy
            ? 'Earlier checklist kept as saved. Use the exercise checkbox to change it.' : '';
        this.panel.querySelector('.set-editor-error').textContent = '';
        this.form.elements.weight.value = original.weight_kg;
        const entry = this.engine.exerciseLibrary[exerciseId];
        const unknown = !knownLoad(original,entry);
        this.form.querySelector('.weight-label').textContent = unknown ? 'Recorded kg' : entry?.addedLoad ? 'Added kg' : entry?.paired ? 'Pair · kg' : 'Load · kg';
        const weight = this.form.elements.weight;
        weight.oninput = () => {
            this.form.querySelector('.pair-hint').textContent = unknown ? 'Old load basis unknown' :
                entry?.addedLoad ? '0 = bodyweight' : entry?.paired ? pairHint(weight.value) : '';
        };
        weight.oninput();
        this.form.elements.reps.value = original.reps;
        this.form.elements.phase.value = typeOfSet(original);
        this.modal.open();
        this.form.elements.weight.focus();
    }

    close(message) {
        if (this.saving) this.setSaving(null);
        this.modal.close();
        const editButton = [...document.querySelectorAll('[data-edit-set]')]
            .find(button => button.dataset.exercise === this.edit?.exerciseId && Number(button.dataset.editSet) === this.edit?.original.set_number);
        editButton?.focus({ preventScroll: true });
        const restore = this.onReturn;
        this.onReturn = null;
        if (restore) restore(message);
        else if (message) this.feedback?.(message);
    }
}
