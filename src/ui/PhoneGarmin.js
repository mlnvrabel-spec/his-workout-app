import { dateKey } from '../core/TrainingSchedule.js';
export const PHONE_GARMIN_CACHE_KEY = 'hv3_phone_garmin';

const syncFailures = {
    relay_unconfigured: 'Your private Garmin relay is missing its configuration.',
    garmin_access: 'Garmin rejected the relay’s connection. Check its Garmin API key and access.',
    garmin_rate_limited: 'Garmin is limiting requests. Try again later.',
    garmin_unavailable: 'Garmin is unavailable. Try again later.'
};
const syncFailure = reason => Object.hasOwn(syncFailures, reason) ? syncFailures[reason] : '';

// Only act on a newly recognized name. Repeated syncs must respect Undo and Unlink.
export async function recordNamedRuns(engine, previous, activities) {
    const named = item => item.kind === 'run' && item.norwegian === true;
    const known = new Set(previous.filter(named).map(item => item.id));
    const runs = activities.filter(named).sort((a,b) => a.started.localeCompare(b.started));
    let recorded = 0, review = 0;
    const retry = [];
    for (const run of runs) {
        if (known.has(run.id)) continue;
        if (engine.pending) {
            retry.push(run.id);
            continue;
        }
        const date = run.started.slice(0,10);
        try {
            const view = engine.getScheduleView(date);
            if (view.entries.some(e => e.watchRun === run.id)) continue;
            const same = view.entries.filter(e => e.date === date && e.kind === 'run');
            if (date > view.today || activities.filter(r => r.kind === 'run' && r.started.startsWith(date)).length > 1 ||
                same.length > 1 || same[0]?.watchRun || view.entries.some(e => e.date === date && e.extraRun)) {
                review++;
                continue;
            }
            const preview = engine.previewSchedule({ type:'watchRun', date, recordingId:run.id, entryId:same[0]?.id });
            if (await engine.applySchedule(preview)) recorded++;
            else retry.push(run.id);
        } catch {
            // The import is durable even if the schedule changed during sync.
            review++;
        }
    }
    return { recorded, review, retry };
}

export function recoveryData(data, now = new Date()) {
    if (data?.date !== dateKey(now)) return null;
    const { weeklyAvg, balancedLow, sleep } = data;
    const hrv = [weeklyAvg, balancedLow].every(n => Number.isFinite(n) && n > 0 && n < 1000);
    const validSleep = Number.isInteger(sleep) && sleep > 0 && sleep <= 100;
    return hrv || validSleep ? { date:data.date, updated:now.getTime(),
        ...(hrv && {weeklyAvg, balancedLow}), ...(validSleep && {sleep}) } : null;
}

export function recoveryHint(snapshot, now = new Date()) {
    if (!snapshot || snapshot.date !== dateKey(now) || !Number.isFinite(snapshot.updated)
        || snapshot.updated > now.getTime() || now - snapshot.updated >= 12*3600000) return '';
    const reasons = [];
    if (snapshot.weeklyAvg < snapshot.balancedLow) reasons.push('7-day HRV below your usual range');
    if (snapshot.sleep && snapshot.sleep < 60) reasons.push('Sleep score ' + snapshot.sleep);
    return reasons.length ? reasons.join(' · ') + '. If you feel tired, consider an easier session.' : '';
}

function relayURL(value) {
    const url = URL.parse(value);
    return url?.protocol === 'https:' && url.href === url.origin + '/' ? url : null;
}

export function setupPhoneGarmin(row, engine) {
    const storage = engine.StorageManager;
    let saved = storage.getLightState(PHONE_GARMIN_CACHE_KEY);
    let accessCode = '';
    let codeOrigin = '';
    let confirmed = false;
    let busy = false;
    let lastAttempt = 0;
    let recoveryAttempt = 0;
    let expiry;
    const ageLabel = () => saved?.syncedAt ? ' Last successful check ' + new Date(saved.syncedAt).toLocaleString(undefined,
        { month:'short', day:'numeric', hour:'2-digit', minute:'2-digit' }) + '.' : '';

    // Health data lives only in this page. Slow or unsupported endpoints
    // must not delay activity reconciliation or overwrite a newer connection.
    function publish(snapshot) {
        clearTimeout(expiry);
        engine.garminRecovery = snapshot;
        if (snapshot) expiry = setTimeout(() => publish(null), Math.min(12*3600000,
            new Date().setHours(24,0,0,0) - Date.now()));
        window.dispatchEvent(new Event('garmin:recovery'));
    }
    async function refreshRecovery(origin, candidate) {
        const attempt = ++recoveryAttempt;
        const day = dateKey();
        let snapshot = null;
        try {
            const response = await fetch(new URL('/recovery?day=' + day, origin), {
                method:'POST', headers:{ Authorization: 'Bearer ' + candidate, 'Content-Type':'application/json' },
                body:'{}', credentials:'omit', cache:'no-store', redirect:'error', signal:AbortSignal.timeout(20000)
            });
            if (response.ok) snapshot = recoveryData(await response.json());
        } catch { /* Optional on older relays. */ }
        if (attempt !== recoveryAttempt || saved?.origin !== origin || candidate !== accessCode) return;
        publish(snapshot);
        status.textContent += snapshot ? ' Updated ' + [snapshot.weeklyAvg && 'HRV', snapshot.sleep && 'sleep'].filter(Boolean).join(' and ') + '.' : ' Recovery data unavailable.';
    }
    row.innerHTML = `
        <form class="settings-row-info" data-phone-sync>
            <label>Private relay URL <input name="endpoint" type="url" required></label>
            <label>Phone sync code <input name="code" type="password" autocomplete="off"></label>
            <div class="settings-row-sub" role="status"></div>
            <button type="submit" class="settings-action-btn">Sync activities</button>
            <button type="button" class="settings-action-btn" data-forget-phone>Forget connection</button>
        </form>`;
    const form = row.querySelector('form');
    const endpoint = form.elements.endpoint;
    const code = form.elements.code;
    const submit = form.querySelector('[type=submit]');
    const forget = form.querySelector('[data-forget-phone]');
    const status = form.querySelector('[role=status]');
    // Keep the reusable secret out of the DOM, including on repeat submissions.
    function updateCodeHint() {
        const available = accessCode && relayURL(endpoint.value)?.origin === codeOrigin;
        code.placeholder = available ? '********' : '';
        code.setAttribute('aria-description', available ? 'Code available for this session. Type to replace.' : '');
    }
    endpoint.addEventListener('input', updateCodeHint);
    const showState = state => window.dispatchEvent(new CustomEvent('network:state_change', {
        detail: { state, personalGarmin: true }
    }));

    endpoint.value = saved?.origin || '';
    forget.hidden = !saved;
    if (saved) {
        engine.setGarminActivities(saved.activities);
        status.textContent = 'Saved activities loaded. Enter your phone sync code to refresh.' + ageLabel();
        showState('CACHED');
    }

    form.addEventListener('submit', event => {
        event.preventDefault();
        if (busy) return;
        const url = relayURL(endpoint.value);
        if (!url) {
            status.textContent = 'Enter the HTTPS address of your private Garmin relay.';
            return;
        }
        const candidate = code.value.trim() || (codeOrigin === url.origin ? accessCode : '');
        if (candidate.length < 32) {
            status.textContent = 'Enter your full phone sync code (at least 32 characters).';
            return;
        }
        code.value = '';
        if (codeOrigin !== url.origin || candidate !== accessCode) {
            confirmed = false;
            publish(null);
        }
        codeOrigin = url.origin;
        accessCode = candidate;
        return syncActivities(url, candidate);
    });

    async function syncActivities(url, candidate) {
        forget.hidden = false;
        code.placeholder = '********';
        lastAttempt = Date.now();
        recoveryAttempt++;
        busy = true;
        for (const control of [endpoint, code, submit, forget]) control.disabled = true;
        status.textContent = 'Checking Garmin…';
        showState('SYNCING');
        try {
            const response = await fetch(new URL('/activities', url), {
                method: 'POST',
                headers: { Authorization: `Bearer ${candidate}`, 'Content-Type': 'application/json' },
                // Send a nonempty body so Cloud Run receives a length on every client.
                body: '{}',
                credentials: 'omit', cache: 'no-store', redirect: 'error', signal: AbortSignal.timeout(65_000)
            });
            if (response.status === 401) {
                confirmed = false;
                accessCode = '';
                forget.hidden = !saved;
                publish(null);
                throw new Error('Check your private sync access code.');
            }
            if (response.status === 403) {
                confirmed = false;
                throw new Error('The private relay denied access. Check its dashboard address and permissions.');
            }
            const payload = await response.json().catch(() => null);
            if (!response.ok) throw new Error(syncFailure(payload?.reason) || 'Garmin sync is unavailable. Try again later.');
            const { activities, failed, reason } = payload || {};
            if (!Array.isArray(activities) || !Array.isArray(failed) || activities.some(item =>
                !item || !/^\d+$/.test(item.id) || !['run', 'strength'].includes(item.kind)
                || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}/.test(item.started))) {
                throw new Error('The relay returned an unreadable activity list.');
            }
            const previous = saved?.origin === url.origin ? saved.activities : [];
            const merged = new Map(previous.map(item => [`${item.kind}:${item.id}`, item]));
            for (const item of activities) {
                const { id, started, kind, split } = item;
                const activity = { id, started, kind, norwegian: kind === 'run' && item.norwegian === true };
                if (kind === 'strength' && engine.protocolData?.some(day => day.title === split)) activity.split = split;
                merged.set(`${kind}:${id}`, activity);
            }
            const count = merged.size - previous.length;
            const previousNamed = new Set(previous.filter(a => a.kind === 'run' && a.norwegian).map(a => a.id));
            const pendingRuns = new Set(saved?.origin === url.origin ? saved.pendingRuns : []);
            for (const activity of merged.values()) {
                if (activity.kind === 'run' && activity.norwegian && !previousNamed.has(activity.id)) pendingRuns.add(activity.id);
            }
            const next = { origin: url.origin,
                syncedAt: failed.length ? (saved?.origin === url.origin ? saved.syncedAt : null) : Date.now(),
                activities: [...merged.values()].sort((a, b) => b.started.localeCompare(a.started)),
                pendingRuns: [...pendingRuns] };
            if (!storage.setLightState(PHONE_GARMIN_CACHE_KEY, next)) throw new Error('Could not save your activities on this phone.');
            saved = next;
            confirmed = true;
            engine.setGarminActivities(saved.activities);
            forget.hidden = false;
            const summary = failed.length ? 'Some activities could not sync. Saved activities are still available.'
                : count ? `Imported ${count} new ${count === 1 ? 'activity' : 'activities'}.`
                : activities.length ? 'No new activities.' : 'No runs or strength activities returned. Check Garmin Connect.';
            status.textContent = summary;
            if (failed.length && syncFailure(reason)) status.textContent += ' ' + syncFailure(reason);
            if (activities.length || failed.length) {
                const latest = kind => failed.includes(kind) ? 'unavailable'
                    : activities.filter(item => item.kind === kind).map(item => item.started.slice(0, 10)).sort().at(-1) || 'none';
                status.textContent += ` Latest from Garmin · Run ${latest('run')} · Strength ${latest('strength')}.`;
            }
            await engine.reconcileGarminStrength?.();
            const { recorded, review, retry } = await recordNamedRuns(engine, previous.filter(a => !pendingRuns.has(a.id)), next.activities);
            if (retry.length !== pendingRuns.size) {
                const settled = { ...saved, pendingRuns: retry };
                if (storage.setLightState(PHONE_GARMIN_CACHE_KEY, settled)) saved = settled;
            }
            if (recorded) status.textContent += ` Auto-recorded 4x4 sessions: ${recorded}. Undo in Calendar.`;
            if (review) status.textContent += ` Review ${review} unmatched 4x4 in Calendar.`;
            if (retry.length) status.textContent += ' Sync again to retry saving the 4×4 to Calendar.';
            status.textContent += ageLabel();
            showState(failed.length ? 'CACHED' : 'LIVE');
            const recent = engine.garminRecovery;
            if (!failed.length && (!recent || recent.date !== dateKey() || Date.now() - recent.updated >= 30*60000)) {
                void refreshRecovery(url.origin, candidate);
            }
            return summary;
        } catch (error) {
            const message = error instanceof TypeError || error.name === 'TimeoutError'
                ? 'Could not reach your private Garmin relay.' : error.message;
            status.textContent = message + ageLabel();
            showState('CACHED');
            return message;
        } finally {
            busy = false;
            updateCodeHint();
            for (const control of [endpoint, code, submit, forget]) control.disabled = false;
        }
    }

    // A pull or resume must never submit unfinished Preferences or retry denied access.
    function refreshActivities() {
        if (busy) return 'Garmin sync in progress.';
        const url = relayURL(endpoint.value);
        if (!confirmed || !accessCode || code.value || !url || url.origin !== codeOrigin || url.origin !== saved?.origin) {
            return saved ? 'Resume Garmin sync in Preferences.' : 'Set up Garmin sync in Preferences.';
        }
        return syncActivities(url, accessCode);
    }

    document.addEventListener('visibilitychange', () => {
        if (document.visibilityState === 'visible' && Date.now() - lastAttempt >= 30*60000 &&
            !document.querySelector('.fit-panel:not([hidden])')) refreshActivities();
    });

    forget.addEventListener('click', () => {
        if (!storage.setLightState(PHONE_GARMIN_CACHE_KEY, null)) {
            status.textContent = 'Could not clear the saved connection.';
            return;
        }
        recoveryAttempt++;
        publish(null);
        saved = null;
        confirmed = false;
        accessCode = '';
        codeOrigin = '';
        endpoint.value = '';
        code.value = '';
        updateCodeHint();
        engine.setGarminActivities([]);
        forget.hidden = true;
        status.textContent = 'Private connection cleared.';
        showState('CACHED');
    });

    // The export sheet may use the current connection but never read its secret.
    // Uploading a workout alone must not trigger a health or activity import.
    const watchTransfer = {
        get origin() {
            const url = relayURL(endpoint.value);
            return url && url.origin === saved?.origin ? url.origin : null;
        },
        get connected() {
            return confirmed && !!accessCode && this.origin === codeOrigin && !code.value;
        },
        async send(bytes, input, signal) {
            const origin = this.origin;
            const candidate = input.trim() || (this.connected ? accessCode : '');
            if (!origin || candidate.length < 32) throw Error('Enter your full phone sync code.');
            const response = await fetch(new URL('/watch/workout.fit', origin), {
                method:'POST', headers:{ Authorization:'Bearer ' + candidate, 'Content-Type':'application/octet-stream' },
                body:bytes, credentials:'omit', cache:'no-store', redirect:'error', referrerPolicy:'no-referrer', signal
            });
            if (response.status === 401 || response.status === 403) {
                if (candidate === accessCode && origin === codeOrigin) {
                    confirmed = false;
                    accessCode = '';
                    updateCodeHint();
                }
                throw Error(response.status === 401 ? 'Check your private phone sync code.' : 'This dashboard cannot use that relay.');
            }
            if ([404,405].includes(response.status)) throw Error('This relay needs the watch update. You can still download the FIT file.');
            if (!response.ok) throw Error('The transfer failed. Try sending again or download the FIT file.');
            const result = await response.json().catch(() => null);
            if (origin !== this.origin || typeof result?.code !== 'string' || !/^\d{8}$/.test(result.code) ||
                result.expiresIn !== 600) throw Error('No valid watch code received. Try sending again.');
            return result.code;
        }
    };
    return { refreshActivities, watchTransfer };
}
