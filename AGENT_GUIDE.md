# Hypertrophy Protocol Dashboard: Provider-Neutral Agent Guide

**Status:** Canonical project guidance. All assistant entry points (`.agentrules`, `CLAUDE.md`, and `AGENTS.md`) direct here. Update this file when a shared rule changes; do not duplicate shared rules in provider-specific files.

## Start here

Read `PRODUCT_SPEC.md` for the affected behavior and `TRAINING_SCHEDULING_DECISIONS.md` for scheduling decisions. GitHub Issues is the backlog. Every Workout Split chat coordinates through the **same GitHub branch** `agent/ready`. Read [Batched releases](#batched-releases) before fixing, backing up, previewing or deploying. Treat `main` as production.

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

## Batched releases

The current chat is the coordinator. No separate chat or slash command is needed. Use only `mlnvrabel-spec/his-workout-app`. Refresh both GitHub refs at the start. Never infer readiness from local files, a conversation, a patch, an issue label or a different branch.

- **Fix** or **check all open GitHub bugs** means reproduce, fix and test clear, authorized low/medium-risk bugs autonomously. Respect a narrower scope, the scheduled job's limits, owner holds and cancellations. Check open issues, PRs and queued commits for duplicate or overlapping work. Escalate unclear, high-risk, sensitive or destructive changes. Logging, read-only reviews and explicitly local preparation keep their own boundaries.
- **What's ready?** lists the commits in `main..agent/ready`, issue references, checks and blockers. It has no side effects on GitHub.
- **Deploy** from the user in any project chat means release the complete ready batch to production once. A narrower request limits the scope. A question, quote, timer, issue or scheduled run gives no production authority. Do not require manual testing, another confirmation or a preview for an ordinary release.
- **Preview** explicitly requests one preview of the checked batch on a separate `preview/<revision>` branch. Reuse an existing preview for that revision. Leave both shared refs and issues alone.

### Prepare and back up

1. Read the actual remote heads. Start from the newer of `main` and `agent/ready` when one contains the other. Start from `main` if the queue does not exist. Use an isolated clean checkout per writer. Preserve unrelated work. If the refs diverge, reconcile the reviewed differences in isolation and retest before publication. Never force-push.
2. Run the focused regression before and after the fix and check adjacent behavior. Follow the checks below. Review the exact diff, build scripts and public contents. Keep private details, data, credentials, local evidence and untested work off GitHub. Include the branch exclusions in the candidate itself. Back up only reviewed, passing changes to `agent/ready`, one single-parent commit per fix. End each message with two lines like these, using actual successful checks. Use `Refs #123` for related issues, never automatic closing keywords.

   ```text
   Ready-For: my-split
   Checks: node test_render.mjs and adjacent rendering case passed
   ```

3. Run `python scripts/release_batch.py queue <full-commit-sha>` in the clean candidate. Check the resulting remote SHA. If another writer won, reapply just this fix to the new tip, resolve overlaps, review and retest before appending. Do not overwrite or drop other work. If blocked, keep the patch private and report it as unqueued. Keep issues open.

### Release once

1. Run `python scripts/release_batch.py status`. Pin the full queue SHA. Inspect every pending commit, its source, tests and author, and check linked GitHub issues for holds, cancellations and changes in scope. Use only owner-authorized work. Resolve problems before shipping. Never silently omit a fix, publish a private draft, or include later arrivals. If a scope limit or hold requires splitting the queue, isolate the selected changes, preserve the remainder and retest both. Do not publish a wider set.
2. In a clean isolated checkout of that exact SHA with locked dependencies, run affected checks below, then `python scripts/release_batch.py deploy <full-queue-sha>`. This runs setup verification, the full tests and the build before a single fast-forward of `main`. On failure leave production alone. If refs moved, inspect them before continuing. A batch that is already on `main` needs no push. Check the existing deployment for pending or failed work instead of retriggering it.
3. Use the existing Vercel Git integration only. Wait for project `my-split` to serve the intended Git revision at `my-split-five.vercel.app`. Verify affected live behavior with synthetic data before closing only the associated verified issues. Report what shipped, what is still pending and any unverified behavior. The frontend release does not publish backend services.

### When Git transport is unavailable

Use the authorized GitHub connector for the same protocol. Read exact refs and parent history, inspect every pending diff and verify file contents against Git blob IDs in an isolated snapshot. For a backup, create the tree on the pinned base, then the single-parent commit. Create the queue directly at the reviewed commit if absent. For a release, run `python scripts/release_batch.py check` plus affected checks on the exact candidate. Re-read both refs and owner holds. Use a single non-forced ref update with the expected old SHA, targeting the reviewed commit. Never rebuild a release as separate per-file writes to `main`. Check the resulting SHA even after a timeout. If identity, history, tests or access cannot be established, report the gap and stop that write.

## Checks and release

- Use the smallest relevant regression while developing. For runtime releases run `npm test` and `npm run build`. Run `npm run verify:agent-setup` when editing the guidance or its routing files.
- For changed API, Coach, Garmin or security behavior, run the affected tests in `backend/` listed in `README.md`. Use synthetic workout history for storage, sync and calendar checks. Preserve finished sessions and verify backup recovery for data migrations.
- Check the affected browser, offline or interaction behavior when automation leaves a material gap. Physical-device checks are for specific device-dependent changes. Report actual coverage once.
- Vercel serves `dist/`. Keep user data, local screenshots and credentials outside the published output.
