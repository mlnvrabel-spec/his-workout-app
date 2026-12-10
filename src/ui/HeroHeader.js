export class HeroHeader {
    constructor() {
        this.progress = document.getElementById('workout-progress');
        this.dayTitle = document.getElementById('day-title');
    }

    renderDay(day, summary) {
        if (this.progress) {
            const label = summary?.total ? `${day.title} · ${summary.completed} of ${summary.total} checked` : '';
            if (this.progress.textContent !== label) this.progress.textContent = label;
        }
        if (this.dayTitle) {
            this.dayTitle.textContent = 'Workout';
            this.dayTitle.setAttribute('aria-label', day.title ? `Workout: ${day.title}` : 'Workout');
        }
    }
}
