# Hypertrophy Protocol Dashboard

## Run locally

Use two terminals from the repository root.

```powershell
python -m pip install -r backend/requirements.txt
python -m uvicorn main:app --app-dir backend --host 127.0.0.1 --reload --port 8001
```

```powershell
python -m http.server 3000 --bind 127.0.0.1
```

Open `http://localhost:3000`. The frontend expects the FastAPI Garmin bridge at `http://localhost:8001`.

## Checks

Run `npm.cmd test` and `npm.cmd run build` for runtime releases. Use `npm.cmd run verify:agent-setup` when changing assistant entry points, skills or the browser workflow.

For relevant backend changes, select the affected checks:

```powershell
python backend/test_api.py
python backend/test_coach.py
python backend/test_security.py
python backend/test_phone_import.py
python backend/test_strength_fit.py
python backend/test_watch_fit.py
python -m compileall -q backend
```

## Workout behavior

Home opens first. Open Workouts for the checklist and set logger. Use Calendar to plan
and record dated activities, and History to review or export saved training.
See the [product specification](PRODUCT_SPEC.md) for completion, scheduling and
Undo rules.

The service worker lives at `/service-worker.js`. The production build generates
its cache version automatically. An installed app offers an update; save any unlogged
input before applying it. The local bridge queues sets durably but does not yet
publish workouts to Garmin.

See the [coverage matrix](.agents/skills/product-spec-qa/references/spec-coverage.md) for current checks.

## Coach connection from a phone

Workout and Calendar are the navigation destinations; the separate Coach button opens a dialog. Recent training shows
recorded gym and run sessions/week over the last 14 and 28 calendar days.

Open Coach → AI connection. Use a provider API key, not a DeepSeek account password.
The backend supports DeepSeek (default), OpenAI and Gemini. Provider calls use the
server; keys never enter localStorage or IndexedDB. Only the backend URL is saved.
Phone-entered keys live in server memory for up to seven days, with an HttpOnly
cookie on the phone; disconnect, expiry, eviction or a server restart removes access.

The frontend repository alone does not provide a hosted Python service. To enable
phone use, host `backend/coach_app.py` behind HTTPS, preferably on the same site as the app.
This AI-only entrypoint does not expose the local Garmin bridge's auth/sync routes.
Keep the existing Garmin bridge local; do not expose it as the phone coach service.

- Set `COACH_ALLOWED_ORIGINS` to the exact frontend HTTPS origin (comma-separated
  when needed), and `COACH_ACCESS_CODE` to a random secret of at least 24 characters.
  Generate one privately with `python -c "import secrets; print(secrets.token_urlsafe(32))"`.
- Enter that access code and your provider API key in the phone connection form.
  Alternatively configure `DEEPSEEK_API_KEY`, `OPENAI_API_KEY` or `GEMINI_API_KEY` on
  the backend and leave the phone key field blank. Never commit these values.
- Run one backend worker because sessions are process-local. Use trusted proxy/TLS
  configuration so the app receives the correct HTTPS scheme. Restrict request-body
  logging; never log connection forms, provider headers or chat content. Keep host,
  dependency and account security maintained. Cross-site cookie restrictions on a
  phone can prevent connection; a same-site reverse proxy avoids that dependency.
- No backend was provisioned or deployed by the GitHub push. Until an HTTPS backend
  and a real provider key are available, the app labels its local guidance clearly.

For loopback development only, HTTP on localhost is supported. Include the local
preview origin in `COACH_ALLOWED_ORIGINS` and run `python -m uvicorn coach_app:app --app-dir backend --host 127.0.0.1 --port 8001`.
New credential-flow checks: `python backend/test_coach.py` (mock providers; no billing).
The current DeepSeek default, `deepseek-flash`, and endpoint were verified against
the [official API guide](https://api-docs.deepseek.com/) on 20 October 2026;
`DEEPSEEK_MODEL` can select another supported model. OpenAI/Gemini model variables
remain supported. Real-provider and physical-phone tests require the actual setup.

## Personal Garmin sync on a phone

The laptop helper remains available at `http://127.0.0.1:8031`. Phone sync
uses the single-owner FastAPI relay in `backend/phone_garmin.py`. The relay accepts
authenticated requests from the configured dashboard origin. It returns activity
type, Garmin ID, local start time and recognized workout hints. It keeps no activity database.

For Cloud Run, use the `backend` source directory. Its upload allowlist includes
only the relay, watch transfer module, shared Garmin client, strength FIT decoder, Dockerfile and pinned direct dependencies.
Use public HTTPS ingress so the dashboard can reach the endpoint and let the
relay authenticate requests with the private access code. Set:

- `GARMIN_DASHBOARD_ORIGIN` to the exact HTTPS dashboard origin without a trailing slash.
- `GARMIN_PERSONAL_API_KEY` from Secret Manager. Enter the key directly there.
- `GARMIN_PHONE_ACCESS_CODE` from a separate Secret Manager secret. Generate a
  unique value in a private terminal with
  `python -c "import secrets; print(secrets.token_urlsafe(32))"`.

Grant Secret Manager access for those two secrets to the relay's runtime service
account. Keep a minimum of zero instances for occasional personal use.

On the phone, open the HTTPS dashboard and go to
**Preferences → Garmin Sync**. Enter the relay's HTTPS address and phone sync
code, then tap **Save & connect**. The dashboard saves imported activities and
the relay address on the phone. The code stays in memory while the page is
open. After a reload, pull down on Home to reconnect with your code.
**Forget connection** clears the address and current authorization while
keeping your imported activities and workout history.

### Recorded strength sets

Update the private relay before the dashboard. The laptop helper uses the same
decoder. Install the updated Python requirements and restart it. No change to
the watch companion is needed. Older phone relays can still list activities.

After the watch syncs with Garmin Connect, use **Garmin Sync**. The first pull
checks up to 30 recent strength recordings, including workouts already in
History. The authenticated POST to `/strength-sets` requests missing originals
by activity ID. The relay decodes the activity FIT in memory with Garmin's SDK
and returns only recorded set results and matching hints. A later sync retries
unavailable files. Edits made in Connect after the watch saved its file may
be absent from the original.

Open **Training history** to review results. Link an unnamed workout and
match uncertain sets to empty positions. Phone entries win at the same
position. Dumbbell weights are combined pair totals. Pull-ups use added kg.
Warm-ups are separate. At the rep ceiling, open the lift in **Garmin workout**
to confirm the previous effort before accepting an increase. Confirmation
can be undone and never records a measured RIR.

Run `node test_garmin_sets.mjs` and `python backend/test_strength_fit.py`
from the project root after installing the locked Node dependencies. These use
disposable storage, generated FIT files and simulated Garmin responses.

### Garmin workout transfer and offline FIT export

See [install and test on the fēnix 8](watch/README.md). Local FIT generation needs no relay. Wireless transfer needs the updated dashboard and a separate release of the phone relay. The watch build must use that relay's HTTPS origin.

The phone posts one of the four split FIT files to `/watch/workout.fit` with its existing origin and access checks. The watch uses GET on the same path with an eight-digit temporary bearer code. A valid retry returns identical bytes. A new accepted upload replaces the pending file. The read code expires after ten minutes or five incorrect guesses. Responses are private and uncached. Keep the relay on **one process and one instance**. A restart loses the pending transfer, so send again. No Garmin API call is required for delivery.

Update the relay before the dashboard. The legacy `/watch/push-a.fit` route serves only Push A to older clients. An updated watch can use it when the new route is missing. Both routes share the same pending transfer and attempt limit.

Open `test_garmin_transfer.html` on a local server for the button size, field spacing and split controls. Run `node test_garmin_fit.mjs`, `node test_render.mjs`, `python backend/test_watch_fit.py` and `python backend/test_phone_import.py` for focused checks. The relay test uses the real JS writer and synthetic sessions.

For a Windows rebuild use Garmin's Connect IQ SDK with the `fenix847mm` device, Java, and a private developer key outside the repo. Start the SDK simulator before running the tests. These commands use PowerShell from the project root.

```powershell
.\watch\build.ps1 -SigningKey $env:CIQ_SIGNING_KEY -Simulator -Tests
.\watch\build.ps1 -SigningKey $env:CIQ_SIGNING_KEY -Relay $env:PHONE_RELAY_ORIGIN
```

Only `watch/bin/MYSPLIT.PRG` is for the device. It includes the relay address. Keep that file private. The simulator build uses loopback on port 8032.

## Publish and update the app

Every project chat shares a tested queue on GitHub at `agent/ready`. Ask **what's ready** for its contents or **deploy** to run combined checks and release it once through `main`. **Preview** is optional. See the [release procedure](AGENT_GUIDE.md#batched-releases) for isolated checkouts, concurrent writers, verification and the GitHub connector. Preserve unmerged work and use Git revert for code recovery.

`npm run build` creates `dist` from the service worker's runtime asset list.
Vercel publishes only `dist`, never the repository root. Source, tests and useful
development documentation stay in GitHub; credentials, local Vercel metadata,
temporary patches and reference/debug screenshots stay out of Git tracking.
See `SECURITY.md` for security boundaries and reporting guidance.
