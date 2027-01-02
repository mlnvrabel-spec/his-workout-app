import { dateKey } from '../core/TrainingSchedule.js';
import { validWatchSets } from '../core/GarminSets.js';
import { Modal } from './Modal.js';
import { icon } from './Icons.js';
export const PHONE_GARMIN_CACHE_KEY = 'hv3_phone_garmin';

const syncFailures = {
    relay_unconfigured: 'Your private Garmin relay is missing its configuration.',
    garmin_access: 'Garmin rejected the relay’s connection. Check its Garmin API key and access.',
    garmin_rate_limited: 'Garmin is limiting requests. Try again later.',
    garmin_unavailable: 'Garmin is unavailable. Try again later.'
};
const syncFailure = reason => Object.hasOwn(syncFailures, reason) ? syncFailures[reason] : '';
const accessFailure = status => status === 401 ? 'Check your private sync access code.'
    : 'The private relay denied access. Check its dashboard address and permissions.';

// Only send IDs from this relay's successful listing. A previously saved
// activity with no sets can be enriched even when there are no new IDs.
export async function fetchStrengthSets(engine, activities, url, code, signal) {
    const ids = [...new Set(activities.filter(a=>a.kind==='strength' && !engine.hasGarminDetails(a))
        .map(a=>a.id))].slice(0,30);
    const details = new Map();
    if (!ids.length) return {details};
    let problem;
    try {
        const response = await fetch(url, {
            method:'POST', headers:{'Content-Type':'application/json', ...(code && {Authorization:'Bearer '+code})},
            body:JSON.stringify({ids}), credentials:'omit', cache:'no-store', redirect:'error',
            signal:AbortSignal.any([signal,AbortSignal.timeout(48_000)])
        });
        if ([401,403].includes(response.status)) return {details,denied:response.status,problem:accessFailure(response.status)};
        const payload=await response.json();
        if (response.ok && Array.isArray(payload?.details)) {
            for (const {id,sets,split} of payload.details) {
                if (!ids.includes(id) || !validWatchSets(sets)) continue;
                const activity=activities.find(a=>a.id===id && a.kind==='strength');
                if (split && engine.protocolData.some(d=>d.title===split)) {
                    const recorded = engine.summaries?.find(s => s.watchStrength === id);
                    if ((activity.split && activity.split !== split) ||
                        (recorded && engine.protocolData[recorded.day].title !== split)) {
                        delete activity.split;
                        activity.conflict = true;
                    } else activity.split = split;
                }
                details.set(id,sets);
            }
        }
        problem=syncFailure(payload?.reason);
        if (response.ok && !problem && details.size < ids.length && payload?.missing === ids.length - details.size) {
            return {details,warning:'Some watch files were unavailable. Sync again to retry.'};
        }
    } catch { /* The list can still be saved. Do not retry until the next sync. */ }
    signal.throwIfAborted();
    if (details.size < ids.length && !problem) problem='Some Garmin sets were unavailable. Sync again to retry.';
    return {details,problem};
}

export async function saveStrengthSets(engine, activities, {details,problem,warning}) {
    const countSets=()=>engine.logs?.reduce((n,l)=>n+l.sets.filter(s=>s.source==='garmin').length,0) || 0;
    const before=countSets();
    const recordings=activities.filter(a=>a.kind==='strength').map(a=>details.has(a.id) ? {...a,sets:details.get(a.id)} : a);
    await engine.reconcileGarminStrength?.(recordings);
    const count=countSets()-before;
    const imported=recordings.filter(a=>details.has(a.id));
    if (imported.some(a=>!engine.hasGarminDetails(a))) problem='Some Garmin sets could not be saved. Sync again to retry.';
    const unmatched=imported.some(a=>engine.state.garminPending?.[a.id]);
    const review=engine.summaries?.some(s=>details.has(s.watchStrength) && s.watchReview?.length);
    const message=[
        count>0 && ('Saved '+count+' Garmin '+(count===1?'set.':'sets.')),
        unmatched && 'Review unmatched workouts in Calendar.',
        review && 'Some sets need review in Training history.',
        imported.length && !count && !unmatched && !review && !problem && 'No additional sets in the watch files.',
        warning, problem
    ].filter(Boolean).join(' ');
    return {message,problem};
}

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
    // Only a successful import may replace the active session. Neither code is persisted.
    let accessCode = '';
    let retryCode;
    let editing = false;
    let denied = false;
    let finishRefresh;
    let request;
    let lastAttempt = 0;
    let recoveryAttempt = 0;
    let expiry;
    const ageLabel = () => saved?.syncedAt ? 'Last sync ' + new Date(saved.syncedAt).toLocaleString(undefined,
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
        <form class="settings-row-info" data-phone-sync novalidate>
            <div aria-live="polite">
                <div class="settings-row-label" data-phone-state></div>
                <div class="settings-row-sub" data-phone-age></div>
            </div>
            <div data-phone-fields>
                <label>Private relay URL <input name="endpoint" type="url" autocomplete="off" required></label>
                <label>Phone sync code <input name="code" type="password" autocomplete="off"></label>
                <div class="settings-row-sub">The code stays in memory until you reload or close the app.</div>
            </div>
            <div class="settings-row-sub" role="status"></div>
            <button type="submit" class="settings-action-btn">Save &amp; connect</button>
            <button type="button" class="settings-action-btn" data-change-phone></button>
            <button type="button" class="settings-action-btn" data-forget-phone>Forget connection</button>
        </form>`;
    const form = row.querySelector('form');
    const endpoint = form.elements.endpoint;
    const code = form.elements.code;
    const submit = form.querySelector('[type=submit]');
    const forget = form.querySelector('[data-forget-phone]');
    const change = form.querySelector('[data-change-phone]');
    const fields = form.querySelector('[data-phone-fields]');
    const state = form.querySelector('[data-phone-state]');
    const age = form.querySelector('[data-phone-age]');
    const status = form.querySelector('[role=status]');
    const showState = state => window.dispatchEvent(new CustomEvent('network:state_change', {
        detail: { state, personalGarmin: true }
    }));

    function render() {
        const busy = !!request;
        const setup = editing || !accessCode;
        state.textContent = busy ? (setup ? 'Connecting…' : 'Syncing…')
            : accessCode ? 'Connected' : 'Not connected';
        age.textContent = [accessCode && 'Code available this session.', ageLabel()].filter(Boolean).join(' ');
        fields.hidden = !setup;
        submit.textContent = setup ? 'Save & connect' : 'Sync now';
        change.hidden = !accessCode;
        change.textContent = editing ? 'Cancel change' : 'Change connection';
        forget.hidden = !saved?.origin || editing || !!finishRefresh;
        code.placeholder = retryCode ? 'Ready to retry' : '';
        for (const control of [endpoint, code, submit, forget, change]) control.disabled = busy;
    }

    function resetForm() {
        editing = false;
        retryCode = null;
        code.value = '';
        endpoint.value = saved?.origin || '';
        status.textContent = denied ? accessFailure(403)
            : !accessCode && saved?.origin ? 'Relay address saved. Enter your code to reconnect.' : '';
        render();
    }
    resetForm();
    if (saved) {
        engine.setGarminActivities(saved.activities);
        showState('CACHED');
    }
    endpoint.addEventListener('input', () => {
        retryCode = null;
        code.placeholder = '';
    });
    change.addEventListener('click', () => {
        if (editing) return resetForm();
        editing = true;
        status.textContent = 'Your current connection stays active until the new one works.';
        render();
        endpoint.focus();
    });

    // Move the existing form so Home and Preferences share validation, status and a single request.
    const dialog = document.createElement('div');
    dialog.className = 'agenda-dialog phone-connect';
    dialog.innerHTML = `<div class="agenda-dialog-panel"><div class="agenda-dialog-heading">
        <h2>Garmin Sync</h2><button type="button" aria-label="Cancel Garmin sync">${icon('close')}</button>
        </div></div>`;
    document.body.appendChild(dialog);
    const cancel = dialog.querySelector('button');
    let draftAddress;
    const modal = new Modal(dialog, () => closePrompt(), 'Garmin Sync', () => {
        if (finishRefresh) modal.open();
        else if (!accessCode && !request && !denied) {
            // Forward starts a fresh refresh so the new result replaces the cancellation.
            document.getElementById('refresh-btn').click();
            if (finishRefresh && draftAddress) endpoint.value = draftAddress;
        }
    });
    cancel.onclick = () => closePrompt();
    function reconnect() {
        return new Promise(resolve => {
            finishRefresh = resolve;
            dialog.querySelector('.agenda-dialog-panel').append(form);
            render();
            modal.open();
            (endpoint.value ? code : endpoint).focus();
        });
    }
    function closePrompt(result) {
        const resolve = finishRefresh;
        finishRefresh = null;
        draftAddress = result ? '' : endpoint.value;
        if (!result) request?.abort();
        modal.close();
        row.append(form);
        if (!result) resetForm();
        else render();
        resolve(result || (denied ? accessFailure(403) : 'Garmin sync cancelled. Pull down to retry.'));
    }

    function rejectAccess(statusCode) {
        denied = statusCode === 403;
        accessCode = '';
        editing = false;
        recoveryAttempt++;
        publish(null);
        status.textContent = accessFailure(statusCode);
        render();
    }

    form.addEventListener('submit', event => {
        event.preventDefault();
        if (request) return;
        const url = relayURL(endpoint.value);
        const entered = code.value.trim();
        code.value = '';
        if (entered) {
            retryCode = null;
            code.placeholder = '';
        }
        if (!url) {
            status.textContent = 'Enter the HTTPS address of your private Garmin relay.';
            endpoint.focus();
            return;
        }
        const candidate = entered || (retryCode?.origin === url.origin ? retryCode.code : '')
            || (!editing && url.origin === saved?.origin ? accessCode : '');
        if (candidate.length < 32) {
            status.textContent = 'Enter your full phone sync code (at least 32 characters).';
            code.focus();
            return;
        }
        if (accessCode && (url.origin !== saved.origin || candidate !== accessCode)) editing = true;
        return syncActivities(url, candidate, true);
    });

    async function syncActivities(url, candidate, submitted = false) {
        const current = url.origin === saved?.origin && candidate === accessCode;
        if (!current) retryCode = { origin:url.origin, code:candidate };
        request = new AbortController();
        const { signal } = request;
        lastAttempt = Date.now();
        recoveryAttempt++;
        // Keep Escape and Back available while the form controls are disabled.
        if (finishRefresh) cancel.focus({ preventScroll:true });
        render();
        status.textContent = '';
        showState('SYNCING');
        try {
            const response = await fetch(new URL('/activities', url), {
                method: 'POST',
                headers: { Authorization: `Bearer ${candidate}`, 'Content-Type': 'application/json' },
                // Send a nonempty body so Cloud Run receives a length on every client.
                body: '{}',
                credentials: 'omit', cache: 'no-store', redirect: 'error',
                signal: AbortSignal.any([signal, AbortSignal.timeout(65_000)])
            });
            signal.throwIfAborted();
            if (response.status === 401 || response.status === 403) {
                if (current || !accessCode) rejectAccess(response.status);
                if (response.status === 401) retryCode = null;
                throw new Error(accessFailure(response.status));
            }
            const payload = await response.json().catch(() => null);
            signal.throwIfAborted();
            if (!response.ok) throw new Error(syncFailure(payload?.reason) || 'Garmin sync is unavailable. Try again later.');
            const { activities, failed, reason } = payload || {};
            if (!Array.isArray(activities) || !Array.isArray(failed) || activities.some(item =>
                !item || typeof item.id !== 'string' || !/^\d{1,20}$/.test(item.id) || !['run', 'strength'].includes(item.kind)
                || typeof item.started !== 'string' || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}/.test(item.started)
                || !Number.isFinite(Date.parse(item.started)))) {
                throw new Error('The relay returned an unreadable activity list.');
            }
            if (failed.length && !current && (accessCode || (saved?.origin && saved.origin !== url.origin))) {
                throw new Error(syncFailure(reason) || 'Incomplete sync. Try again before changing your connection.');
            }
            // The single owner's import history outlives a relay change or disconnect.
            const strength = {details:new Map()};
            if (payload.strengthSets===true && !failed.length && activities.some(a=>a.kind==='strength')) {
                status.textContent='Checking recorded sets…';
                Object.assign(strength,await fetchStrengthSets(engine,activities,new URL('/strength-sets',url),candidate,signal));
                signal.throwIfAborted();
                if (strength.denied || (strength.problem && !current && (accessCode || (saved?.origin && saved.origin!==url.origin)))) {
                    if (strength.denied && (current || !accessCode)) rejectAccess(strength.denied);
                    if (strength.denied===401) retryCode=null;
                    throw new Error(strength.problem);
                }
            }
            const previous = saved?.activities || [];
            const merged = new Map(previous.map(item => [`${item.kind}:${item.id}`, item]));
            for (const item of activities) {
                const { id, started, kind, split } = item;
                const activity = { id, started, kind, norwegian: kind === 'run' && item.norwegian === true };
                if (kind === 'strength' && engine.protocolData?.some(day => day.title === split)) activity.split = split;
                if (kind === 'strength' && item.conflict === true) activity.conflict = true;
                merged.set(`${kind}:${id}`, activity);
            }
            const count = merged.size - previous.length;
            const previousNamed = new Set(previous.filter(a => a.kind === 'run' && a.norwegian).map(a => a.id));
            const pendingRuns = new Set(saved?.pendingRuns);
            for (const activity of merged.values()) {
                if (activity.kind === 'run' && activity.norwegian && !previousNamed.has(activity.id)) pendingRuns.add(activity.id);
            }
            const next = { origin: url.origin,
                syncedAt: failed.length || strength.problem ? (saved?.origin === url.origin ? saved.syncedAt : null) : Date.now(),
                activities: [...merged.values()].sort((a, b) => b.started.localeCompare(a.started)),
                pendingRuns: [...pendingRuns] };
            if (!storage.setLightState(PHONE_GARMIN_CACHE_KEY, next)) throw new Error('Could not save your activities on this phone.');
            if (!current) publish(null);
            saved = next;
            endpoint.value = next.origin;
            accessCode = candidate;
            retryCode = null;
            editing = denied = false;
            engine.setGarminActivities(saved.activities);
            let summary = failed.length ? 'Some activities could not sync. Saved activities are still available.'
                : count ? `Imported ${count} new ${count === 1 ? 'activity' : 'activities'}.`
                : activities.length ? 'No new activities.' : 'No runs or strength activities returned. Check Garmin Connect.';
            if (!failed.length && !payload.strengthSets && activities.some(a=>a.kind==='strength')) {
                summary+=' Update the private relay to import Garmin sets.';
            }
            // Once the listing is durable the dialog can no longer offer cancellation.
            // Resolve the Home status with the actual IndexedDB result.
            const results=saveStrengthSets(engine,next.activities,strength);
            if (finishRefresh) closePrompt(results.then(r=>'Connected. '+[summary,r.message].filter(Boolean).join(' ')));
            const {message,problem}=await results;
            signal.throwIfAborted();
            if (message) summary+=' '+message;
            status.textContent = summary;
            if (failed.length && syncFailure(reason)) status.textContent += ' ' + syncFailure(reason);
            if (activities.length || failed.length) {
                const latest = kind => failed.includes(kind) ? 'unavailable'
                    : activities.filter(item => item.kind === kind).map(item => item.started.slice(0, 10)).sort().at(-1) || 'none';
                status.textContent += ` Latest from Garmin · Run ${latest('run')} · Strength ${latest('strength')}.`;
            }
            const { recorded, review, retry } = await recordNamedRuns(engine, previous.filter(a => !pendingRuns.has(a.id)), next.activities);
            signal.throwIfAborted();
            if (retry.length !== pendingRuns.size) {
                const settled = { ...saved, pendingRuns: retry };
                if (storage.setLightState(PHONE_GARMIN_CACHE_KEY, settled)) saved = settled;
            }
            if (recorded) status.textContent += ` Auto-recorded 4x4 sessions: ${recorded}. Undo in Calendar.`;
            if (review) status.textContent += ` Review ${review} unmatched 4x4 in Calendar.`;
            if (retry.length) status.textContent += ' Sync again to retry saving the 4×4 to Calendar.';
            showState(failed.length || problem ? 'CACHED' : 'LIVE');
            const recent = engine.garminRecovery;
            if (!failed.length && !problem && (!recent || recent.date !== dateKey() || Date.now() - recent.updated >= 30*60000)) {
                void refreshRecovery(url.origin, candidate);
            }
            return summary;
        } catch (error) {
            if (signal.aborted) {
                showState('CACHED');
                return 'Garmin sync stopped.';
            }
            const message = error instanceof TypeError || error.name === 'TimeoutError'
                ? 'Could not reach your private Garmin relay.' : error.message;
            status.textContent = message + (editing ? ' Your previous connection is unchanged.' : '');
            showState('CACHED');
            return message;
        } finally {
            request = null;
            if (form.closest('#settings-panel[hidden]')) dismissChanges();
            render();
            if (submitted && (finishRefresh || document.activeElement === document.body) && !form.closest('[hidden]')) {
                (fields.hidden || retryCode ? submit : code).focus();
            }
        }
    }

    // A pull or resume must never submit unfinished Preferences or retry denied access.
    async function refreshActivities({ home = false } = {}) {
        if (request) return 'Garmin sync in progress.';
        const origin = watchTransfer.connected && saved.origin;
        const result = origin ? await syncActivities(new URL(origin), accessCode)
            : saved?.origin ? 'Resume Garmin sync in Preferences.' : 'Set up Garmin sync in Preferences.';
        if (!home || accessCode || (origin && saved?.origin !== origin)) return result;
        if (denied) return accessFailure(403);
        // A slow response must not interrupt a new view, an open sheet or unfinished setup.
        if (finishRefresh || code.value || retryCode || endpoint.value !== (saved?.origin || '') ||
            document.body.dataset.view !== 'home' || document.querySelector('#app[inert], dialog[open], [role="dialog"]:not([hidden])')) return result;
        return reconnect();
    }

    document.addEventListener('visibilitychange', () => {
        if (document.visibilityState === 'visible' && Date.now() - lastAttempt >= 30*60000 &&
            !document.querySelector('.fit-panel:not([hidden])')) refreshActivities();
    });

    function disconnect(history) {
        request?.abort();
        draftAddress = '';
        recoveryAttempt++;
        publish(null);
        saved = history;
        denied = false;
        accessCode = '';
        resetForm();
        showState('CACHED');
    }
    // An older tab must not restore a connection forgotten or replaced elsewhere.
    window.addEventListener('storage', event => {
        if (event.key !== PHONE_GARMIN_CACHE_KEY && event.key !== null) return;
        const latest = storage.getLightState(PHONE_GARMIN_CACHE_KEY);
        if (latest?.origin !== saved?.origin) {
            if (finishRefresh) closePrompt('Garmin settings changed. Pull down to retry.');
            disconnect(latest);
        } else saved = latest;
        engine.setGarminActivities(saved?.activities || []);
    });
    forget.addEventListener('click', () => {
        const history = { activities:saved.activities, pendingRuns:saved.pendingRuns };
        if (!storage.setLightState(PHONE_GARMIN_CACHE_KEY, history)) {
            status.textContent = 'Could not clear the saved connection.';
            return;
        }
        disconnect(history);
        status.textContent = 'Connection forgotten. Imported activities are still on this phone.';
        endpoint.focus();
    });

    // The export sheet may use the current connection but never read its secret.
    // Uploading a workout alone must not trigger a health or activity import.
    const watchTransfer = {
        get origin() {
            const url = relayURL(endpoint.value);
            return url && url.origin === saved?.origin ? url.origin : null;
        },
        get connected() {
            return !!accessCode && !!this.origin && !editing && !code.value;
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
                if (candidate === accessCode && origin === saved?.origin) {
                    request?.abort();
                    rejectAccess(response.status);
                    showState('CACHED');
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
    function dismissChanges() {
        if (!request && (editing || code.value || retryCode || endpoint.value !== (saved?.origin || ''))) resetForm();
    }
    return { refreshActivities, watchTransfer, dismissChanges };
}
