import { Modal } from './Modal.js';
import { fitPlan, encodeFit } from '../core/GarminFit.js';
import { icon } from './Icons.js';

function liftRows(lift) {
    const section = document.createElement('details');
    section.innerHTML = `<summary><strong></strong><small></small></summary>
        <fieldset><legend></legend><p></p></fieldset>`;
    section.querySelector('strong').textContent = lift.name;
    const fieldset = section.querySelector('fieldset');
    const unit = lift.paired ? 'kg per pair' : lift.addedLoad ? 'kg added' : 'kg';
    fieldset.querySelector('legend').textContent = lift.range+' reps · '+lift.rir+' RIR · '+lift.rest+' s rest';
    fieldset.querySelector('p').textContent = lift.guidance || '';
    const preview = () => {
        const sets = lift.sets.slice(1).map(s => (s.kg ?? '–') + ' × ' + (s.reps || '–'));
        const note = lift.paired ? 'Pair · ' : lift.addedLoad ? 'Added · ' : '';
        section.querySelector('small').textContent = note + sets.join('  ·  ');
    };
    for (const set of lift.sets) {
        const row = document.createElement('div');
        const phase = set.label === 'WU' ? 'Warm-up' : 'Set '+set.label;
        row.innerHTML = `<span>${phase}<small>${set.saved ? 'Logged' : 'Planned'}</small></span>
            <label>${unit}<input type="number" min="0" max="655.34" step="0.01" inputmode="decimal" placeholder="–"></label>
            <label>Reps<input type="number" min="1" max="1000" inputmode="numeric" required></label>`;
        const [weight, reps] = row.querySelectorAll('input');
        weight.setAttribute('aria-label', lift.name+' '+phase+' '+unit);
        reps.setAttribute('aria-label', lift.name+' '+phase+' reps');
        weight.value = set.kg ?? '';
        reps.value = set.reps;
        row.oninput = () => {
            set.kg = weight.value === '' ? null : weight.valueAsNumber;
            set.reps = reps.valueAsNumber;
            row.querySelector('small').textContent = 'File edit';
            preview();
        };
        fieldset.append(row);
    }
    preview();
    return section;
}

export class FitExport {
    constructor(engine) {
        this.engine = engine;
        const panel = this.panel = document.createElement('section');
        panel.className = 'history-panel fit-panel';
        panel.innerHTML = `<div class="history-head"><h2></h2>
            <button type="button" aria-label="Close Garmin export">${icon('close')}</button></div>
            <form>
                <p class="history-intro">Working sets in kg × reps. Tap a lift to review warm-ups or edit this file. Your log stays unchanged.</p>
                <div class="fit-list"></div>
                <footer>
                    <label hidden>Phone sync code <span></span>
                        <input type="password" autocomplete="off" autocapitalize="off" spellcheck="false" enterkeyhint="send">
                    </label>
                    <p role="status"></p>
                    <div class="fit-actions">
                        <button class="fit-export" type="submit">Download FIT</button>
                        <button class="export-history" type="button">Send to Garmin</button>
                    </div>
                </footer>
            </form>`;
        panel.addEventListener('invalid', event => {
            const section = event.target.closest('details');
            if (section) section.open = true;
        }, true);
        document.body.append(panel);
        this.modal = new Modal(panel, () => this.close(), 'Garmin workout', () => this.open(this.transfer));
        panel.querySelector('button').onclick = () => this.close();
    }

    close() {
        this.request?.abort();
        clearTimeout(this.expiry);
        this.panel.querySelector('footer input').value = '';
        this.panel.querySelector('[role=status]').textContent = '';
        this.modal.close();
    }

    open(transfer) {
        this.transfer = transfer;
        const panel = this.panel, plan = fitPlan(this.engine);
        const form = panel.querySelector('form'), list = form.querySelector('.fit-list');
        panel.querySelector('h2').textContent = plan.title + ' · Garmin';
        const status = form.querySelector('[role=status]');
        const [download, send] = form.querySelectorAll('footer button');
        const login = form.querySelector('footer label'), code = login.querySelector('input');
        const origin = transfer?.origin;
        let file;
        const bytes = () => file ??= encodeFit(plan);
        const reset = () => {
            clearTimeout(this.expiry);
            send.hidden = !origin;
            send.disabled = download.disabled = false;
            send.textContent = 'Send to Garmin';
            login.hidden = !origin || transfer.connected;
            login.querySelector('span').textContent = origin ? new URL(origin).host : '';
            status.textContent = transfer && !origin ? 'To send to your watch, connect your private relay in Preferences → Garmin Sync.' : '';
        };
        reset();
        list.inert = false;
        list.replaceChildren(...plan.lifts.map(liftRows));
        // A fresh code can retry the identical FIT. Only edits change the file.
        list.oninput = () => { file = null; reset(); };
        form.onsubmit = event => {
            event.preventDefault();
            try {
                const url = URL.createObjectURL(new Blob([bytes()], {type:'application/octet-stream'}));
                const link = document.createElement('a');
                link.href = url;
                link.download = plan.title.replaceAll(' ', '-') + '-KG.fit';
                setTimeout(() => URL.revokeObjectURL(url), 10000);
                link.click();
            } catch (e) { status.textContent = e.message; }
        };
        code.onkeydown = event => {
            if (event.key === 'Enter' && !event.isComposing) {
                event.preventDefault();
                send.click();
            }
        };
        send.onclick = async () => {
            if (!origin || origin !== transfer.origin || !form.reportValidity()) return;
            if (!navigator.onLine) {
                status.textContent = 'Offline. Download the FIT file or reconnect and send again.';
                return;
            }
            const request = this.request = new AbortController();
            const timeout = setTimeout(() => request.abort('timeout'), 30000);
            send.disabled = list.inert = true;
            status.textContent = 'Sending ' + plan.title + ' to your private relay…';
            login.hidden = true;
            try {
                const input = code.value;
                code.value = '';
                const pin = await transfer.send(bytes(), input, request.signal);
                if (request.signal.aborted) throw request.signal.reason;
                status.innerHTML = '<strong></strong>Enter this code in Workout Split on your watch within 10 minutes.';
                status.querySelector('strong').textContent = pin.slice(0,4) + ' ' + pin.slice(4);
                send.hidden = true;
                this.expiry = setTimeout(() => {
                    reset();
                    status.textContent = 'Watch code expired. Send again if needed.';
                }, 600000);
            } catch (error) {
                if (request.signal.aborted && request.signal.reason !== 'timeout') return;
                login.hidden = transfer.connected;
                status.textContent = request.signal.aborted || error instanceof TypeError ?
                    'Could not reach the relay. Retry or download the FIT file.' : error.message;
            } finally {
                clearTimeout(timeout);
                if (this.request === request) send.disabled = list.inert = false;
            }
        };
        panel.scrollTop = 0;
        this.modal.open();
    }
}
