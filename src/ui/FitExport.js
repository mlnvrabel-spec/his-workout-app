import { Modal } from './Modal.js';
import { fitPlan, encodeFit } from '../core/GarminFit.js';

export class FitExport {
    constructor(engine) {
        this.engine = engine;
        const panel = this.panel = document.createElement('section');
        panel.className = 'history-panel fit-panel';
        panel.innerHTML = `<div class="history-head"><h2>Garmin workout</h2>
            <button type="button" aria-label="Close Garmin export">×</button></div>
            <p class="history-intro">Latest saved sets by exercise. Suggested reps fill gaps. Leave unknown kg blank. Use combined weight for dumbbells. Changes apply only to this file.</p>
            <form><div class="fit-list"></div><footer><span role="alert"></span><button class="export-history">Download FIT</button></footer></form>`;
        document.body.append(panel);
        this.modal = new Modal(panel, () => this.modal.close(), 'Garmin workout', () => this.open());
        panel.querySelector('button').onclick = () => this.modal.close();
    }

    open() {
        const panel = this.panel, plan = fitPlan(this.engine);
        const form = panel.querySelector('form'), list = form.querySelector('.fit-list');
        panel.querySelector('h2').textContent = plan.title + ' · Garmin';
        const error = form.querySelector('[role=alert]');
        error.textContent = '';
        list.replaceChildren();
        for (const lift of plan.lifts) {
            const group = document.createElement('fieldset');
            const legend = document.createElement('legend');
            legend.textContent = lift.name;
            group.append(legend);
            for (const set of lift.sets) {
                const row = document.createElement('div');
                const phase = set.label === 'WU' ? 'Warm-up' : 'Set '+set.label;
                row.innerHTML = `<span>${phase}${set.saved ? '' : '<small>Suggested</small>'}</span>
                    <label>kg<input type="number" min="0" max="655.34" step="0.01" inputmode="decimal" placeholder="—"></label>
                    <label>Reps<input type="number" min="1" max="1000" inputmode="numeric" required></label>`;
                const [weight, reps] = row.querySelectorAll('input');
                weight.setAttribute('aria-label', lift.name+' '+phase+' kg');
                reps.setAttribute('aria-label', lift.name+' '+phase+' reps');
                weight.value = set.kg ?? '';
                reps.value = set.reps;
                weight.oninput = () => set.kg = weight.value === '' ? null : weight.valueAsNumber;
                reps.oninput = () => set.reps = reps.valueAsNumber;
                group.append(row);
            }
            list.append(group);
        }
        form.onsubmit = event => {
            event.preventDefault();
            try {
                const url = URL.createObjectURL(new Blob([encodeFit(plan)], {type:'application/octet-stream'}));
                const link = document.createElement('a');
                link.href = url;
                link.download = plan.title.replaceAll(' ', '-') + '-KG.fit';
                setTimeout(() => URL.revokeObjectURL(url), 10000);
                link.click();
                this.modal.close();
            } catch (e) { error.textContent = 'Export failed. ' + e.message; }
        };
        panel.scrollTop = 0;
        this.modal.open();
    }
}
