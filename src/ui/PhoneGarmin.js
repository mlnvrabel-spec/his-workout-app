export const PHONE_GARMIN_CACHE_KEY = 'hv3_phone_garmin';

export function setupPhoneGarmin(row, engine) {
    const storage = engine.StorageManager;
    let saved = storage.getLightState(PHONE_GARMIN_CACHE_KEY);
    let accessCode = '';
    let busy = false;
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
    const showState = state => window.dispatchEvent(new CustomEvent('network:state_change', {
        detail: { state, personalGarmin: true }
    }));

    endpoint.value = saved?.origin || '';
    forget.hidden = !saved;
    if (saved) {
        engine.setGarminActivities(saved.activities);
        status.textContent = 'Saved activities loaded. Enter your phone sync code to refresh.';
        showState('CACHED');
    }

    form.addEventListener('submit', async event => {
        event.preventDefault();
        if (busy) return;
        const url = URL.parse(endpoint.value);
        if (!url || url.protocol !== 'https:' || url.username || url.password || url.pathname !== '/' || url.search || url.hash) {
            status.textContent = 'Enter the HTTPS address of your private Garmin relay.';
            return;
        }
        const candidate = code.value.trim() || (saved?.origin === url.origin ? accessCode : '');
        code.value = '';
        if (candidate.length < 32) {
            status.textContent = 'Enter your phone sync code.';
            return;
        }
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
                accessCode = '';
                throw new Error('Check your private sync access code.');
            }
            if (!response.ok) throw new Error('Garmin sync is unavailable. Try again later.');
            const { activities, failed } = await response.json();
            if (!Array.isArray(activities) || !Array.isArray(failed) || activities.some(item =>
                !item || !/^\d+$/.test(item.id) || !['run', 'strength'].includes(item.kind)
                || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}/.test(item.started))) {
                throw new Error('The relay returned an unreadable activity list.');
            }
            const previous = saved?.origin === url.origin ? saved.activities : [];
            const merged = new Map(previous.map(item => [`${item.kind}:${item.id}`, item]));
            for (const item of activities) merged.set(`${item.kind}:${item.id}`, { id: item.id, started: item.started, kind: item.kind });
            const count = merged.size - previous.length;
            const next = { origin: url.origin, activities: [...merged.values()].sort((a, b) => b.started.localeCompare(a.started)) };
            if (!storage.setLightState(PHONE_GARMIN_CACHE_KEY, next)) throw new Error('Could not save your activities on this phone.');
            saved = next;
            accessCode = candidate;
            engine.setGarminActivities(saved.activities);
            forget.hidden = false;
            status.textContent = failed.length ? 'Some activities could not sync. Saved activities are still available.'
                : count ? `Imported ${count} new ${count === 1 ? 'activity' : 'activities'}.` : 'Already up to date.';
            showState(failed.length ? 'CACHED' : 'LIVE');
        } catch (error) {
            status.textContent = error instanceof TypeError ? 'Could not reach your private Garmin relay.' : error.message;
            showState('CACHED');
        } finally {
            busy = false;
            for (const control of [endpoint, code, submit, forget]) control.disabled = false;
        }
    });

    forget.addEventListener('click', () => {
        if (!storage.setLightState(PHONE_GARMIN_CACHE_KEY, null)) {
            status.textContent = 'Could not clear the saved connection.';
            return;
        }
        saved = null;
        accessCode = '';
        endpoint.value = '';
        code.value = '';
        engine.setGarminActivities([]);
        forget.hidden = true;
        status.textContent = 'Private connection cleared.';
        showState('CACHED');
    });
}
