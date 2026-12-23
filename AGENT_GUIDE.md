# Hypertrophy Protocol Dashboard: Provider-Neutral Agent Guide

**Status:** Canonical project guidance. All assistant entry points (`.agentrules`, `CLAUDE.md`, and `AGENTS.md`) direct here. Update this file when a shared rule changes; do not duplicate shared rules in provider-specific files.

## Start here

Read `PRODUCT_SPEC.md` for the affected behavior and `TRAINING_SCHEDULING_DECISIONS.md` for scheduling decisions. Work on `main` by default. GitHub Issues is the backlog for bugs and actionable improvements.

## Technology and architecture

- Frontend: vanilla ES modules, HTML, and CSS. Do not introduce React, Vue, Tailwind, or a build framework without approval.
- Backend: Python 3.11+, FastAPI, Pydantic, and `garth`.
- `src/core/WorkoutEngine.js` owns workout state. UI modules render and dispatch intent; they do not become a second state store.
- Use `CustomEvent` for cross-module communication. Preserve event names and payload shapes when changing producers or consumers.
- `src/data/core_protocol.json` is the programming-data source of truth. Do not hardcode exercises in UI modules.
- IndexedDB is the durable local source of truth for workout logs. Remote sync is asynchronous and must never block logging or rendering.
- Keep credentials out of source control and browser storage. Provider credentials belong in backend environment variables or bounded, expiring server-memory coach sessions. Never persist phone-entered provider keys in the browser or expose them in responses/logs.

## Product invariants

1. No data loss: write locally before attempting sync.
2. No unnecessary friction: a core workout action should take no more than two taps.
3. No avoidable layout thrashing: keep interactions responsive and animations transform/opacity based where possible.
4. Visual hierarchy, typography, spacing, and quiet surfaces take priority over decorative borders.
5. Network state must be explicit. The intended states are `LIVE`, `CACHED`, and `SYNCING`; reconcile UI and event handling together when changing sync behavior.

## Conflict order

1. Data integrity and security
2. Usability and accessibility
3. Performance
4. Visual design
5. Motion polish

## Task routing

- Product intent and current behavior: `PRODUCT_SPEC.md`
- Accepted training and scheduling rationale: `TRAINING_SCHEDULING_DECISIONS.md`. Keep user preferences, research findings and untested assumptions distinct. Scheduling must not invent recovery scores, substitute exercises automatically, or rewrite started/completed training to fit a plan.
- Product-spec test design and coverage audits: `.agents/skills/product-spec-qa/SKILL.md`
- Garmin/auth/sync/mapping changes: `.agents/skills/garmin-integration/SKILL.md`
- Coaching behavior or provider calls: `.agents/skills/hypertrophy-coaching/SKILL.md`
- UI design or interaction review: `.agents/skills/luxury-ui-review/SKILL.md`
- Focused browser, PWA or offline checks: `.agents/skills/pwa-dashboard-verification/SKILL.md`
- Detailed legacy domain references remain under `skills/` and `.agents/`; link to them instead of copying their contents.

## Checks and release

- Use the smallest relevant regression while developing. For runtime releases run `npm test` and `npm run build`. Run `npm run verify:agent-setup` when editing the guidance or its routing files.
- For changed API, Coach, Garmin or security behavior, run the affected tests in `backend/` listed in `README.md`. Use synthetic workout history for storage, sync and calendar checks. Preserve finished sessions and verify backup recovery for data migrations.
- Check the affected browser, offline or interaction behavior when automation leaves a material gap. Physical-device checks are for specific device-dependent changes. Report actual coverage once.
- An authorized push to `main` uses the existing Git integration. The production project is `my-split` and its hostname is `my-split-five.vercel.app`. Verify the live revision before closing a deployment-backed issue. Vercel serves `dist/`. Keep user data, local screenshots and credentials outside the published output.
