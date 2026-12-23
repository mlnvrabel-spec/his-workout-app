---
name: pwa-dashboard-verification
description: Verify the Hypertrophy Protocol Dashboard after frontend, PWA, service-worker, or Garmin UI changes. Use for browser checks, offline behavior, render regressions, and release-readiness checks.
---

# PWA Dashboard Verification

1. Select scenarios from `../../workflows/test_pwa_dashboard.md` and the affected product requirements. Start with the relevant automated regression.
2. Serve the frontend at port 3000. Use synthetic data on an isolated origin. Start the FastAPI bridge on port 8001 only for changes that need it.
3. Check the changed flow and applicable console, accessibility, persistence, offline or service-worker behavior. For device-dependent changes, use the affected device when its behavior is part of acceptance.
4. Report the observed results and material gaps in the task summary.
