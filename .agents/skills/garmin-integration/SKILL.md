---
name: garmin-integration
description: Safely change Garmin authentication, biometrics, offline synchronization, backend API contracts, or exercise mapping for this dashboard. Use whenever touching GarminSync, FastAPI routers, garth tokens, queued workout logs, or readiness data.
---

# Garmin Integration

## Workflow

1. Read `../../../AGENT_GUIDE.md`, `../../../skills/skill-api-contract.md`, `../../../skills/skill-offline-sync-engine.md`, and the relevant file in `../../../skills/garmin/`.
2. Preserve local-first logging: persist locally, dispatch the queue event, then attempt remote sync without blocking UI.
3. Keep credentials server-side, retain the MFA flow, and never add retry loops that risk rate limits.
4. Change event producers and UI consumers together. Preserve explicit `LIVE`, `CACHED`, and `SYNCING` behavior.
5. Validate request and response shapes in frontend and backend tests. Use `test_render.mjs` for phone setup and relay requests. Select backend checks from `README.md`.
