import { triggerHaptic, hapticsEnabled, setHapticsEnabled } from './Haptics.js';
import { Modal } from './Modal.js';
import { setupPhoneGarmin, fetchStrengthSets, saveStrengthSets } from './PhoneGarmin.js';
/**
 * SettingsPanel.js
 *
 * A slide-in settings drawer accessible via the gear icon in the header.
 * Manages Garmin connection state visually and lets the user connect/disconnect at any time.
 */

export class SettingsPanel {
    constructor(garminSync, authUI, engine) {
        this.garminSync = garminSync;
        this.authUI = authUI;
        this.engine = engine;
        this.personalGarmin = location.origin === 'http://127.0.0.1:8031';
        this.phoneGarmin = location.protocol === 'https:';
        this.isOpen = false;
        this.isLive = false;

        this.render();
        this.modal = new Modal(this.els.panel, () => this.close(), 'Preferences', () => this.open());
        this.attachListeners();
        if (this.personalGarmin) this.setupPersonalActivities();
        if (this.phoneGarmin) {
            Object.assign(this, setupPhoneGarmin(this.els.panel.querySelector('#garmin-settings-row'), engine));
        }
    }

    setupPersonalActivities() {
        const row = document.getElementById('garmin-settings-row');
        row.innerHTML = `<div class="settings-row-info"><div class="settings-row-label">Garmin activities</div>
            <div class="settings-row-sub" data-activities></div><div role="status"></div></div>
            <button type="button" class="settings-action-btn" data-sync>Sync activities</button>`;
        const button = row.querySelector('[data-sync]');
        const status = row.querySelector('[role=status]');
        const loadActivities = async () => {
            const response = await fetch('/personal/activities', { cache: 'no-store' });
            if (!response.ok) throw new Error('Restart the updated laptop helper to load Garmin activities.');
            const activities = await response.json();
            this.engine.setGarminActivities(activities);
            row.querySelector('[data-activities]').textContent = activities.length
                ? `${activities.length} imported · Latest ${activities[0].started.replace('T', ' ')}`
                : 'No imports yet';
            return activities;
        };
        const showSyncState = state => window.dispatchEvent(new CustomEvent('network:state_change', {
            detail: { state, personalGarmin: true }
        }));
        const syncActivities = async () => {
            if (button.disabled) return 'Garmin sync in progress.';
            // Disabling the focused button sends Escape to the page behind
            // Preferences. Keep keyboard focus in the modal during downloads.
            if (document.activeElement === button) this.els.close.focus({preventScroll:true});
            button.disabled = true;
            showSyncState('SYNCING');
            status.textContent = 'Checking Garmin…';
            let added = 0;
            let found = false;
            let failure = '';
            try {
                for (const type of ['runs', 'strength']) {
                    const response = await fetch('/personal/' + type, { method: 'POST' });
                    const result = await response.json();
                    if (response.status === 404 && result.detail?.startsWith('No recent ')) continue;
                    if (!response.ok) throw new Error(result.detail || 'Sync failed.');
                    found = true;
                    added += Number(result.added);
                }
            } catch (error) {
                failure = error.message;
            }
            try {
                const activities=await loadActivities();
                let message='';
                if (!failure && this.engine.state.schedule) {
                    status.textContent='Checking recorded sets…';
                    const strength=await fetchStrengthSets(this.engine,activities,'/personal/strength-sets',null,AbortSignal.timeout(50_000));
                    this.engine.setGarminActivities(activities);
                    const saved=await saveStrengthSets(this.engine,activities,strength);
                    message=saved.message;
                    failure=saved.problem;
                }
                const summary = added ? `Imported ${added} new ${added === 1 ? 'activity' : 'activities'}.` : '';
                status.textContent = [summary, message || failure].filter(Boolean).join(' ')
                    || (found ? 'Already up to date.' : 'No recent runs or strength sessions found.');
                showSyncState(failure ? 'CACHED' : 'LIVE');
            } catch (error) {
                status.textContent = [failure, error.message].filter(Boolean).join(' ');
                showSyncState('CACHED');
                return 'Could not load Garmin activities. Check Preferences.';
            } finally {
                button.disabled = false;
            }
            return failure ? 'Garmin sync failed. Check Preferences.' : status.textContent;
        };
        this.refreshActivities = syncActivities;
        button.addEventListener('click', syncActivities);
        // Show saved activities while Garmin is syncing on startup.
        button.disabled = true;
        const start = () => loadActivities().then(() => {
            button.disabled = false;
            return syncActivities();
        }).catch(error => {
            status.textContent = error.message;
            showSyncState('CACHED');
            button.disabled = false;
        });
        if (this.engine.state.schedule) start();
        else window.addEventListener('engine:ready',start,{once:true});
    }

    render() {
        // Backdrop
        const backdrop = document.createElement('div');
        backdrop.id = 'settings-backdrop';
        document.body.appendChild(backdrop);

        // Panel
        const panel = document.createElement('div');
        panel.id = 'settings-panel';
        panel.innerHTML = `
            <div class="settings-header">
                <div class="settings-title">Preferences</div>
                <button class="settings-close" id="settings-close" aria-label="Close"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="m6 6 12 12M18 6 6 18"/></svg></button>
            </div>
            <div class="settings-body">
                <div class="settings-row">
                    <label class="settings-row-label" for="dark-mode-toggle">Dark mode</label>
                    <span class="appearance-switch">
                        <input type="checkbox" role="switch" id="dark-mode-toggle">
                        <span class="appearance-switch-track" aria-hidden="true"></span>
                    </span>
                </div>
                ${typeof globalThis.navigator?.vibrate === 'function' ? `
                <div class="settings-row">
                    <label class="settings-row-label" for="haptics-toggle">Haptic feedback</label>
                    <span class="appearance-switch">
                        <input type="checkbox" role="switch" id="haptics-toggle">
                        <span class="appearance-switch-track" aria-hidden="true"></span>
                    </span>
                </div>
                ` : ''}
                <div class="settings-section-label">Workout</div>
                <div class="settings-row">
                    <div class="settings-row-info">
                        <label class="settings-row-label" for="rest-clock-toggle">Rest clock</label>
                        <div class="settings-row-sub" id="rest-clock-status">Elapsed time after working sets. No alerts.</div>
                    </div>
                    <span class="appearance-switch">
                        <input type="checkbox" role="switch" id="rest-clock-toggle" aria-describedby="rest-clock-status">
                        <span class="appearance-switch-track" aria-hidden="true"></span>
                    </span>
                </div>
                <div class="settings-row">
                    <span class="settings-row-label">Workout cycle</span>
                    <button class="settings-action-btn" id="restart-cycle" type="button" aria-expanded="false" aria-controls="restart-cycle-confirmation">Restart cycle</button>
                    <div class="settings-restart-confirmation" id="restart-cycle-confirmation" hidden>
                        <p>Start again at Push A with a blank checklist. Your saved workouts, sets and split setup stay intact. Flexible gym dates are replanned.</p>
                        <div class="settings-restart-actions">
                            <button class="settings-action-btn" id="cancel-cycle-restart" type="button">Cancel</button>
                            <button class="settings-action-btn" id="confirm-cycle-restart" type="button">Restart at Push A</button>
                        </div>
                        <p id="cycle-restart-status" role="status"></p>
                    </div>
                </div>
                ${this.personalGarmin || this.phoneGarmin || this.garminSync ? `<div class="settings-section-label">Garmin Sync</div>
                <div class="settings-row" id="garmin-settings-row">
                    ${this.garminSync ? `<div class="settings-row-info">
                        <div class="settings-row-label">Garmin Connect</div>
                        <div class="settings-row-sub" id="garmin-settings-sub">Not connected</div>
                    </div>
                    <button class="settings-action-btn connect" id="garmin-action-btn">Connect</button>` : ''}
                </div>` : ''}

                <div class="settings-section-label">About</div>
                <div class="settings-row">
                    <div class="settings-row-info">
                        <div class="settings-row-label">Hypertrophy Protocol</div>
                        <div class="settings-row-sub" data-build>Development build</div>
                    </div>
                </div>
            </div>
        `;
        document.body.appendChild(panel);

        this.els = {
            backdrop,
            panel,
            close: document.getElementById('settings-close'),
            actionBtn: document.getElementById('garmin-action-btn'),
            sub: document.getElementById('garmin-settings-sub'),
            appearance: document.getElementById('dark-mode-toggle'),
            restart: document.getElementById('restart-cycle'),
            confirmation: document.getElementById('restart-cycle-confirmation'),
            cancelRestart: document.getElementById('cancel-cycle-restart'),
            confirmRestart: document.getElementById('confirm-cycle-restart'),
            restartStatus: document.getElementById('cycle-restart-status'),
        };
    }

    attachListeners() {
        // Gear button opens panel
        document.getElementById('settings-btn').addEventListener('click', () => this.open());
        const clock = document.getElementById('rest-clock-toggle');
        if (clock && this.engine?.storage) {
            clock.checked = this.engine.storage.getLightState('hv3_rest_enabled') === true;
            clock.onchange = () => {
                if (!this.engine.storage.setLightState('hv3_rest_enabled',clock.checked)) {
                    clock.checked = !clock.checked;
                    document.getElementById('rest-clock-status').textContent = 'Could not save your preference.';
                } else if (!clock.checked) this.engine.storage.setLightState('hv3_rest_start',null);
            };
        }
        const haptics = document.getElementById('haptics-toggle');
        if (haptics) {
            haptics.checked = hapticsEnabled();
            haptics.addEventListener('change', () => setHapticsEnabled(haptics.checked));
        }
        this.els.appearance.addEventListener('change', () => triggerHaptic('light'));
        this.els.appearance.addEventListener('change', () => window.dispatchEvent(new CustomEvent('theme:change_requested', { detail: { theme: this.els.appearance.checked ? 'dark' : 'light' } })));
        window.addEventListener('theme:changed', event => { this.els.appearance.checked = event.detail.theme === 'dark'; });

        // Close via × or backdrop
        this.els.close.addEventListener('click', () => this.close());
        this.els.backdrop.addEventListener('click', () => this.close());

        this.els.restart.disabled = !this.engine.cycleId;
        window.addEventListener('engine:ready', () => { this.els.restart.disabled = false; });
        this.els.restart.addEventListener('click', () => {
            this.restartCycleId = this.engine.cycleId;
            this.setRestartConfirmation(true);
            this.els.cancelRestart.focus();
        });
        this.els.cancelRestart.addEventListener('click', () => {
            this.setRestartConfirmation(false);
            this.els.restart.focus();
        });
        this.els.confirmRestart.addEventListener('click', () => this.confirmCycleRestart());

        // Connect / Disconnect action
        this.els.actionBtn?.addEventListener('click', () => {
            if (this.isLive) {
                this.garminSync.disconnect();
            } else {
                this.close();
                // Short delay so panel animates out before login slides in
                setTimeout(() => this.authUI.show('login'), 300);
            }
        });

        // React to status changes from GarminSync
        if (this.els.actionBtn) {
            window.addEventListener('garminStatusChanged', event => this.updateRow(event.detail.live));
        }
    }

    open() {
        this.els.appearance.checked = document.body.dataset.theme === 'dark';
        this.isOpen = true;
        this.els.backdrop.classList.add('open');
        this.els.panel.classList.add('open');
        this.modal.open();
    }

    close() {
        this.dismissChanges?.();
        this.modal.close();
        this.isOpen = false;
        this.els.backdrop.classList.remove('open');
        this.els.panel.classList.remove('open');
        this.setRestartConfirmation(false);
    }

    setRestartConfirmation(open) {
        this.els.confirmation.hidden = !open;
        this.els.restart.setAttribute('aria-expanded', String(open));
        this.els.restartStatus.textContent = '';
    }

    async confirmCycleRestart() {
        const { restart, cancelRestart, confirmRestart, restartStatus } = this.els;
        restart.disabled = cancelRestart.disabled = confirmRestart.disabled = true;
        restartStatus.textContent = 'Restarting workout cycle…';
        const reportError = event => { restartStatus.textContent = event.detail.message; };
        window.addEventListener('engine:error', reportError);
        try {
            if (await this.engine.restartCycle(this.restartCycleId)) this.close();
            else if (restartStatus.textContent === 'Restarting workout cycle…') {
                restartStatus.textContent = 'Could not restart. Your saved workouts are unchanged.';
            }
        } finally {
            window.removeEventListener('engine:error', reportError);
            restart.disabled = cancelRestart.disabled = confirmRestart.disabled = false;
            if (this.isOpen && !this.els.confirmation.hidden) confirmRestart.focus();
        }
    }

    updateRow(live) {
        this.isLive = live;
        if (live) {
            this.els.sub.innerText = 'Connected';
            this.els.actionBtn.innerText = 'Disconnect';
            this.els.actionBtn.className = 'settings-action-btn disconnect';
        } else {
            this.els.sub.innerText = 'Not connected';
            this.els.actionBtn.innerText = 'Connect';
            this.els.actionBtn.className = 'settings-action-btn connect';
        }
    }
}
