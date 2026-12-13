export const PHONE_GARMIN_CACHE_KEY = 'hv3_phone_garmin';

// Only act on a newly recognized name. Repeated syncs must respect Undo and Unlink.
export async function recordNamedRuns(engine, previous, activities) {
    const named = item => item.kind === 'run' && item.norwegian === true;
    const known = new Set(previous.filter(named).map(item => item.id));
    const runs = activities.filter(named).sort((a,b) => a.started.localeCompare(b.started));
    let recorded = 0, review = 0;
    for (const run of runs) {
        if (known.has(run.id)) continue;
        const date = run.started.slice(0,10);
        try {
            const view = engine.getScheduleView(date);
            if (view.entries.some(e => e.watchRun === run.id)) continue;
            const same = view.entries.filter(e => e.date === date && e.kind === 'run');
            if (date > view.today || runs.filter(r => r.started.startsWith(date)).length > 1 ||
                same.length > 1 || same[0]?.watchRun) {
                review++;
                continue;
            }
            const preview = engine.previewSchedule({ type:'watchRun', date, recordingId:run.id, entryId:same[0]?.id });
            if (await engine.applySchedule(preview)) recorded++;
            else review++;
        } catch {
            // The import is durable even if the schedule changed during sync.
            review++;
        }
    }
    return { recorded, review };
}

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
    // Keep the reusable secret out of the DOM, including on repeat submissions.
    function updateCodeHint() {
        const available = accessCode && URL.parse(endpoint.value)?.origin === saved?.origin;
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
        if (candidate.length < 32) {
            status.textContent = 'Enter your full phone sync code (at least 32 characters).';
            return;
        }
        code.value = '';
        code.placeholder = '********';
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
            for (const item of activities) merged.set(`${item.kind}:${item.id}`, { id: item.id, started: item.started, kind: item.kind, norwegian: item.kind === 'run' && item.norwegian === true });
            const count = merged.size - previous.length;
            const next = { origin: url.origin, activities: [...merged.values()].sort((a, b) => b.started.localeCompare(a.started)) };
            if (!storage.setLightState(PHONE_GARMIN_CACHE_KEY, next)) throw new Error('Could not save your activities on this phone.');
            saved = next;
            accessCode = candidate;
            engine.setGarminActivities(saved.activities);
            forget.hidden = false;
            status.textContent = failed.length ? 'Some activities could not sync. Saved activities are still available.'
                : count ? `Imported ${count} new ${count === 1 ? 'activity' : 'activities'}.` : 'Already up to date.';
            const { recorded, review } = await recordNamedRuns(engine, previous, next.activities);
            if (recorded) status.textContent += ` Auto-recorded 4x4 sessions: ${recorded}. Undo in Calendar.`;
            if (review) status.textContent += ` Review ${review} unmatched 4x4 in Calendar.`;
            showState(failed.length ? 'CACHED' : 'LIVE');
        } catch (error) {
            status.textContent = error instanceof TypeError ? 'Could not reach your private Garmin relay.' : error.message;
            showState('CACHED');
        } finally {
            busy = false;
            updateCodeHint();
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
        updateCodeHint();
        engine.setGarminActivities([]);
        forget.hidden = true;
        status.textContent = 'Private connection cleared.';
        showState('CACHED');
    });
}
