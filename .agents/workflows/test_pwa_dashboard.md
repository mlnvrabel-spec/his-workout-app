---
description: Test the PWA dashboard against PRODUCT_SPEC.md
---

# PWA Dashboard Testing Workflow

Read `../../PRODUCT_SPEC.md` before testing. Product-spec requirements below override any legacy check that still mentions a readiness card or `LOCAL` status.

Select scenarios that cover the change. Use isolated synthetic data for persistence and sync checks.

## 1. Setup & Launch
- Navigate to `http://localhost:3000`.
- Open the Developer Tools console immediately and note any JavaScript errors or warnings.
- Check the Network tab to ensure `manifest.json` and `service-worker.js` load without errors.

## 2. Core Render Checks
- Check [Product goals](../../PRODUCT_SPEC.md#product-goals) and [Agenda](../../PRODUCT_SPEC.md#agenda). Verify the default destination and navigation order against Product goals. Check independent scroll positions, selected split, Calendar range/selection, Today and per-date Add. Check recurring Rest settings, card/date Undo when available and recorded 14/28-day weekly averages. Coach opens separately and returns focus on close.
- Inspect `.cards`. If it's missing or empty, explicitly check the `WorkoutEngine` variables or report the exact DOM structure under `<main id="cards">` to the main agent.
- Verify the navigation dock (`.nav-dock`) exists and the active day matches the header.
- Ensure the workout has no redundant Last → Today Hero/weekly strip. Check the icon-only network indicator retains explicit accessible `LIVE`, `CACHED`, or `SYNCING` descriptions; History retains its accessible name.

## 3. Interaction Scenarios
### Scenario A: Basic Interaction & State Updates
1. Open Settings and toggle Dark mode (`#dark-mode-toggle`) by pointer and Space. Ensure the document body receives the correct `data-theme`, the switch reflects it after reopening, and the preference persists after reload.
2. Tap navigation tabs - ensure the main header and content switch without flickering.
3. Open a log card, tap a '+' button - ensure the input updates and it visually logs the result.
4. Check Developer Tools Console to confirm event listeners like `workout:sync_queued` or `workoutLogged` emit without errors.

### Scenario B: Garmin Sync Flow
On HTTPS, check that Preferences shows Garmin Sync on first visit without a saved connection. Use a mock relay for request and error checks. For the local bridge follow these steps.

1. Open the Settings Panel via the gear icon (`#settings-btn`).
2. Verify the Settings Panel opens smoothly to the right overlay.
3. Click 'Connect' when the bridge is unauthenticated or 'Disconnect' when LIVE.
4. Verify the `AuthUI` overlay (login/MFA) functions correctly.
5. Watch the network indicator update dynamically through the allowed states.

## [Completion and progression](../../PRODUCT_SPEC.md#completion-and-progression)

1. Check fewer than 50% of planned exercises: the day remains unfinished. Reach 50%: its navigation highlight appears, while same-day exercise checks remain editable. Verify a new calendar day advances qualified workouts once and retains unqualified workouts.
2. Tap Finish and verify all exercises are checked, the selected split is marked complete, and the action is acknowledged. A sealed session offers Continue to the unfinished split.
3. In isolated test data, use the named completion Undo. Verify the reopened checklist is empty, saved sets and later progress remain, and the named Finish action returns.
4. Navigate away, return, and reload. Verify the active day, completion marks and available actions reflect the saved state.
5. Complete the cycle, including a sequence finished out of order. Verify the next cycle starts at the successor of the last split completed and retains substitutions and History.

## Reporting

Summarize what you observed and any material coverage gaps. For a blank screen or failed flow, include the relevant error and reproduction action. Browser, offline, credential and physical-device observations require their respective environments.
