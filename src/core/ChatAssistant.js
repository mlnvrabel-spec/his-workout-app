import { StorageManager } from './StorageManager.js';
import { Modal } from '../ui/Modal.js';
import { CoachConnection } from './CoachConnection.js';
import { describeSet, isWorking, setReference, setResult } from './SetRecord.js';

export class ChatAssistant {
    constructor(engine) {
        this.engine = engine;
        this.storage = engine?.storage || new StorageManager();
        this.currentReadiness = null;
        this.hasReadiness = false;
        this.isOpen = false;
        this.sending = false;
        this.history = [];
        // Remove the retired client-side secret, never read or transmit it.
        try { localStorage.removeItem('ai_key'); } catch {}
        window.addEventListener('garminReadinessUpdated', event => {
            this.hasReadiness = Number.isFinite(event.detail?.readiness_score);
            this.currentReadiness = this.hasReadiness ? event.detail.readiness_score : null;
        });
        this.ov = document.getElementById('chat-ov');
        this.body = document.getElementById('chat-body');
        this.input = document.getElementById('chat-input');
        this.sendBtn = document.getElementById('chat-send-btn');
        if (!this.ov) return;
        this.connection = new CoachConnection();
        this.scope = document.getElementById('coach-lift');
        this.clearScope = document.getElementById('coach-clear-lift');
        this.scope.onchange = () => {
            this.focusedExerciseId = this.scope.value;
            this.clearScope.hidden = !this.scope.value;
        };
        this.clearScope.onclick = () => {
            this.scope.value = '';
            this.scope.onchange();
            this.scope.focus();
        };
        window.addEventListener('coach:exercise', event => {
            this.focusedExerciseId = event.detail;
            if (!this.input.value.trim()) this.input.value = 'Any form tips?';
            document.getElementById('coach-connection').open = false;
            this.open();
        });
        this.setupConnection();
        this.modal = new Modal(this.ov, () => this.close(), 'Coaching assistant', () => this.open());
        document.getElementById('ai-fab').onclick = () => this.toggle();
        document.getElementById('chat-close-btn').onclick = () => this.close();
        this.sendBtn.onclick = () => this.send();
        this.input.addEventListener('keydown', event => { if (event.key === 'Enter') this.send(); });
        this.body.setAttribute('role', 'log');
        this.body.setAttribute('aria-live', 'polite');
        this.addMsg('Coach', 'Ask about your current workout, previous sets, technique, or what comes next.');
    }

    toggle() {
        if (this.isOpen) return this.close();
        this.open();
    }

    open() {
        const exercises = this.engine.protocolData?.[this.engine.state.day]?.exercises || [];
        this.scope.replaceChildren(new Option('Whole workout',''), ...exercises.map(ex => new Option(ex.name,ex._exerciseId)));
        this.scope.value = exercises.some(ex=>ex._exerciseId===this.focusedExerciseId) ? this.focusedExerciseId : '';
        this.scope.onchange();
        this.isOpen = true;
        this.modal.open();
        this.ov.classList.add('show');
        document.getElementById('ai-fab').setAttribute('aria-expanded', 'true');
        this.input.focus();
        this.connection.status().then(() => this.connectionStatus()).catch(() => this.connectionStatus('Local guidance · backend unavailable'));
    }
    close() {
        const form = document.getElementById('coach-connect-form');
        if (form) { form.elements.accessCode.value = ''; form.elements.apiKey.value = ''; }
        this.isOpen = false; this.ov.classList.remove('show'); document.getElementById('ai-fab').setAttribute('aria-expanded', 'false'); this.modal.close();
    }

    connectionStatus(message) {
        document.getElementById('coach-connection-status').textContent = message || (this.connection.connected ? `${this.connection.provider} · session ready` : 'Local guidance');
        document.getElementById('coach-disconnect-btn').disabled = !this.connection.connected;
    }

    setupConnection() {
        const form = document.getElementById('coach-connect-form');
        const feedback = document.getElementById('coach-connect-feedback');
        form.elements.backend.value = this.connection.base;
        form.addEventListener('submit', async event => {
            event.preventDefault();
            const submit = form.querySelector('[type="submit"]');
            submit.disabled = true;
            feedback.textContent = 'Connecting…';
            try {
                await this.connection.connect(form.elements.backend.value, form.elements.provider.value, form.elements.accessCode.value, form.elements.apiKey.value.trim());
                feedback.textContent = 'Session ready. Your API key will be checked when you send a question.';
                this.connectionStatus();
                document.getElementById('coach-connection').open = false;
            } catch (error) { feedback.textContent = error.message || 'Connection failed. Check the backend address.'; }
            finally { form.elements.accessCode.value = ''; form.elements.apiKey.value = ''; submit.disabled = false; }
        });
        document.getElementById('coach-disconnect-btn').addEventListener('click', async () => {
            try { await this.connection.disconnect(); this.history = []; this.connectionStatus(); feedback.textContent = 'Disconnected. The backend session key has been removed.'; }
            catch { feedback.textContent = 'Could not disconnect from the backend. The session expires automatically within 8 hours.'; }
        });
    }

    addMsg(sender, text, type = 'ai') {
        if (!this.body) return;
        const row = document.createElement('div');
        row.className = `chat-msg ${type}`;
        const label = document.createElement('strong');
        label.textContent = sender;
        row.append(label, document.createElement('br'), document.createTextNode(text));
        this.body.append(row);
        this.body.scrollTop = this.body.scrollHeight;
    }

    async send() {
        const message = this.input.value.trim();
        if (!message || this.sending || !this.engine?.protocolData) return;
        const workout = this.engine.protocolData[this.engine.state.day];
        const exercise = workout.exercises.find(ex => ex._exerciseId === this.focusedExerciseId)
            || workout.exercises.find(ex => message.toLowerCase().includes(ex.name.toLowerCase()));
        const previous = exercise && setReference(this.engine,exercise._exerciseId,[],'work').progression.at(-1);
        const next = this.engine.protocolData[this.engine._nextDay(this.engine.state, this.engine.state.activeDay)];
        const payload = {
            readiness_score: this.currentReadiness, readiness_available: this.hasReadiness, exercise_name: exercise?.name || 'Whole workout',
            last_session_log: !exercise ? 'No specific exercise selected.' : previous ? describeSet(previous,this.engine.exerciseLibrary?.[exercise._exerciseId]?.paired) : 'No comparable working session on this split.',
            target_rir: exercise ? String(exercise.rir) : '', rep_range: exercise?.reps || '',
            message: message.slice(0, 2000), workout_title: workout.title, next_workout: next.title,
            exercise_names: workout.exercises.map(ex => ex.name), history: this.history.slice(-8)
        };
        this.sending = true;
        // Disabling a focused Send button drops keyboard events outside the dialog.
        if (this.isOpen && document.activeElement === this.sendBtn) this.input.focus({preventScroll:true});
        this.sendBtn.disabled = true;
        this.input.value = '';
        this.addMsg('You', message, 'user');
        try {
            const data = await this.connection.request('chat', { method: 'POST', body: payload });
            if (typeof data.cue !== 'string' || !data.cue.trim()) throw new Error('Empty response');
            this.addMsg(data.source === 'local' ? 'Coach · local guidance' : 'Coach', data.cue);
            if (data.source === 'provider') this.history = [...this.history, { role: 'user', content: message.slice(0, 2000) }, { role: 'assistant', content: data.cue.slice(0, 2000) }].slice(-8);
            else this.connectionStatus('AI unavailable · check connection, key or balance');
        } catch {
            const response = /next|plan|schedule/i.test(message)
                ? `Your current workout is ${workout.title}. Next in program order is ${next.title}. Use Calendar for the actual planned dates.`
                : exercise ? this._fallbackCoachingCue(exercise.name, {repRange:exercise.reps,targetRir:exercise.rir}, previous)
                : `Your current workout is ${workout.title}. Choose an exercise for local guidance or connect Coach for a question-specific answer.`;
            this.addMsg('Coach · offline guidance', response);
        } finally { this.sending = false; this.sendBtn.disabled = false; }
    }

    async generateCoachingCue(exerciseId, exerciseName = "this exercise", prescription = {}) {
        // Keep exercise cues independent of the draft in Coach.
        let previous;
        try {
            const working = this.engine ? setReference(this.engine,exerciseId,[],'work').progression :
                (await this.storage.getLastArchiveLog(exerciseId))?.sets?.filter(isWorking) || [];
            previous = working.at(-1);
            let lastSessionStr = 'No comparable working session on this split.';

            if (working.length) {
                const bestSet = working.reduce((max, set) => set.weight_kg > max.weight_kg ? set : max, working[0]);
                lastSessionStr = describeSet(bestSet,this.engine?.exerciseLibrary?.[exerciseId]?.paired);
            }

            const payload = {
                readiness_score: this.currentReadiness,
                readiness_available: this.hasReadiness,
                exercise_name: exerciseName,
                last_session_log: lastSessionStr,
                target_rir: prescription.targetRir || '1-2',
                rep_range: prescription.repRange || ''
            };

            if (prescription.localOnly) return this._fallbackCoachingCue(exerciseName, prescription, previous);
            const data = this.connection ? await this.connection.request('coach', { method: 'POST', body: payload }) : {};
            return typeof data.cue === 'string' && data.cue.trim() ? data.cue : this._fallbackCoachingCue(exerciseName, prescription, previous);

        } catch (error) {

            return this._fallbackCoachingCue(exerciseName, prescription, previous);
        }
    }

    _fallbackCoachingCue(exerciseName, prescription, previous = null) {
        const repRange = prescription.repRange || 'the prescribed range';
        const targetRir = prescription.targetRir || '1-2';
        const target = this.currentReadiness > 75
            ? `With high readiness, add one rep only if you can stay within ${repRange} at ${targetRir} RIR.`
            : this.currentReadiness !== null && this.currentReadiness < 40
                ? `With low readiness, match or reduce ${previous ? 'the prior load' : 'your chosen load'} within ${repRange} at ${targetRir} RIR.`
                : `Use a repeatable load within ${repRange} and finish around ${targetRir} RIR.`;
        const history = previous ? `You previously logged ${setResult(previous)}.` : 'No comparable working set is available for this split yet.';
        return `${history} ${target} Use a controlled eccentric and full pain-free range on ${exerciseName}.`;
    }
}
