# Product specification — Hypertrophy Protocol Dashboard

## Product goals

The dashboard is a mobile-first installable app for running a hypertrophy program, logging sets offline, and planning training around other activities. Muscle growth takes priority. The rolling split is **Push A → Pull A → Push B → Pull B**, with leg work in each session. The sequence continues across weeks. The [protocol](src/data/core_protocol.json) defines the exercises and prescriptions. [Training and scheduling decisions](TRAINING_SCHEDULING_DECISIONS.md) records rationale and deferred integrations.

Home opens by default with a 28-day training overview. Calendar and Workouts follow in the floating navigation, and Coach opens separately as an overlay. Switching destinations retains their individual scroll positions, the viewed split, and Calendar's range and selection. Reselecting the current destination leaves its position intact. Opening a specific workout from Calendar starts at the top of Workout.

## Workout and set logging

### Completion and progression

Workout shows the selected split, named split selectors, and its exercise checklist. The checklist shows current progress and the split selector marks qualifying sessions. Calendar owns dated plans and History shows exact check counts.

| State | Rule | What the user can do |
| --- | --- | --- |
| In progress | A check or saved set starts the session. It stays unfinished while fewer than half the planned exercises are checked. | Continue editing. On a new local date, resume the unfinished split. |
| Counted toward training | At least 50% of planned exercises are checked. | Edit the checklist on the same day. Falling below 50% removes automatic qualification. On a new local date, advance once to the next unfinished split, even after several missed days. |
| Finished | Explicit **Finish** checks every remaining unskipped exercise and saves the displayed workout at once. Label the action with the split and explain its effect. Disable it while saving and prevent repeated submissions from finishing another day. | Review the sealed session or use **Continue** to return to the active unfinished split. Browsing alone leaves the active session unchanged. |

Keep qualification marks through the cycle. After the last split qualifies automatically, reset on the next local day. Explicit Finish opens the next cycle immediately when it completes the cycle. Skip previously completed days within the cycle, including out-of-order finishes. Start the next cycle at the successor of the last workout actually completed, with empty checks and the user's substitutions retained. Keep workout history and allow manual split selection. Reconcile legacy undated checklists on reopen without claiming their original date is known.

Home and Workout use the full prescribed exercise count. Show skipped slots separately. If the threshold cannot be reached with the remaining slots, explain how to restore a skip. **Pause** below half and **Leave at…** once counted return Home without adding checks, sets or estimates. Explicit Finish keeps its separate confirmation of remaining work.

**Completion Undo** identifies the latest completed workout, removes only that completion, and reopens it with zero checks. Explain that sets and later progress are retained. Keep and recover the next-cycle draft if Undo crosses a cycle boundary. Announce successful completion and Undo visually and to assistive technology. Finish and ordinary completion actions save directly.

**Restart cycle** in Preferences asks for confirmation, then opens a blank cycle at Push A. Keep exercise substitutions and custom order, completed workouts, and all saved sets. Show sets from unfinished workouts in History without counting them as completed workouts. Replan flexible gym dates and keep fixed appointments, other activities, and Rest rules. If a fixed workout cannot fit the new sequence, explain the conflict and keep the original cycle. Completion Undo cannot reopen the deliberately retired cycle.

### Adaptive working targets

Push A and Push B default to Cable Lateral Raise for 3 × 10–15. Keep existing substitutions, started workouts and machine history intact. Standing calf raises stay at three sets on Pull B.

- Compare the prescribed working sets of the same exercise, slot, split and prescription. Keep warm-ups, extra sets, skips, checks without sets and ambiguous history out of the evidence. A skip, **Technique only** visit, lighter workout or gap over 21 days resets the comparison for that lift, even if a workout has only checks. Continue saving actual training and allow an editable reference on return.
- Prioritize one more clean rep within range. Flat performance can prompt a tempo or rest check. Before raising the weight require the ceiling on every set and sufficient reps in reserve. Use reported effort or an optional single confirmation for the lift. Never infer actual RIR. A reported miss overrides confirmation. Allow zero RIR only on a final isolation set. Three visits one rep short with the upper target reserve on every set may offer a manual single-set test of a step up to 5%.
- Use the smallest multiple of the equipment step that changes the total by at least 5 kg. At up to 5%, one qualifying visit can raise the working load. Larger steps require the latest visit and at least one of the preceding two, at the same loads. Try one heavier set first and extend it one set at a time after a successful visit. Above 10%, or for added pull-up weight, require an explicit choice.
- If an increase fails, return to the last sustainable load and require fresh evidence before retrying. Two comparable misses can reduce the weight for one exercise or only its final set. Require a choice for large reductions. Prefill an editable load and clear reps when changing weight. Never change a saved set.
- Offer a lighter workout when at least three exercises across two primary muscles and two recent workouts decline. Look for repeated misses or a drop of at least two reps and 10% against the previous three comparable totals at similar or greater effort. Inspect the last four logged sessions. A lighter day or at least seven days between logged sessions breaks the fatigue comparison. Never schedule a deload by date.
- **Lighter workout** is optional before the first set or check. Remove one set per exercise, keep at least one, and target 3–4 RIR for that session. Use the adjusted counts for completion and estimates. Resume normal targets next workout. After accepting a recovery recommendation, offer up to four lighter workouts in succession, each opt-in, with a check after two. Count completed workouts only. An intervening normal session or a week away ends the offer. A manually selected lighter workout stands alone. Back up these local choices with the workout, outside synchronized set records.

### Log and correct sets

- Saving the final prescribed working set checks the exercise automatically unless a manual decision is in effect. Warm-ups and prep sets do not count. Correcting a phase across the target updates automatic checks and qualification in the same local transaction. Preserve manual overrides and older checks of unknown origin. At target, offer the next unfinished exercise in Resume order or review the split, alongside a secondary extra-set action. Never advance on save alone.
- Preserve typed or adjusted values when the phase changes. Offer explicit recovery after a same-tab reload only for the matching date, cycle, split, exercise and unchanged saved sets. Keep unsaved input out of history, backups, Coach and sync.
- Use optional per-exercise load steps on this device. A paired equipment step is per hand. Apply the 5 kg minimum to the combined adjustment. Allow manually entered actual weights. New weighted pull-up records use added kilograms, with zero meaning bodyweight. Keep older ambiguous kg labelled and separate from prefills, comparisons and coaching.
- With the phone keyboard and accessory row open, Edit set must keep Cancel and Save changes visible or reachable by scrolling.
- Open a compact, scrollable exercise sheet with the current set type, prescribed rest, load, reps and one primary action. Keep the floating navigation out of reach while the sheet is active and coordinate its return with dismissal. Respect reduced motion.
- Keep Load and Log reachable at their final positions from the first frame. A second touch catches a returning sheet where it is. Under reduced motion, keep selection, focus and receipts visible and stop optional effects already in progress.
- Guard a write immediately and show pending feedback after 200 ms. Confirm the submitted load and reps only after a local save. Preserve any newer draft. Show edit and delete confirmations inside the returning exercise sheet, and keep late results from taking over another editor. Keep the Finish receipt still and reserve its checkmark accent for a workout with activity.
- Keep optional effort, set type choices, technique and saved records collapsed until requested. Show one detail at a time without discarding the active entry. **Sets & history** gives access to today's editable sets and dated prior sets, preferring the same split. After a successful save, collapse details and show progress. Canceling an extra set discards its draft without changing saved sets.
- Prefill the corresponding set, keeping load changes made today. Reuse and load or single-rep controls edit the draft only. Optional actual RIR maps to reported RPE (10 minus RIR). Keep prescribed rest visible for use with the watch. Accept load in kilograms and whole-number reps. Label dumbbell weight as the combined pair and allow extra sets. Enter in Load moves to Reps. Preserve focus and drafts during updates, show field errors near the input, and show Saving while blocking duplicate submits. Reserve space for save feedback.
- Quick logging leaves actual effort unreported. Prescribed RIR is a target. Explicitly reported effort keeps its provenance, and legacy numeric effort without provenance remains available as unverified. Apply this across History, export, Coach context and the sync queue.
- Editable sessions offer **Edit set** for load, reps, phase and actual RIR. Show actual RIR throughout the UI, with zero distinct from unreported. A correction keeps its set number, exercise/session identity, original timestamp and effort provenance unless effort was explicitly changed or cleared. Reject stale edits to the same set, preserve edits to other sets, and requeue the corrected version. Sealed sessions show saved sets read-only.
- Keep technique in the optional exercise guide. Lead with the target muscle and one short visualization, followed by **Do**, **Avoid** and **Quick fix** before setup controls. Show the current guide for the actual lift, including substitutions and completed sessions, without changing saved prescriptions or drafts.
- The exercise number provides accessible movement and alternative actions. Holding an unsealed split selector can reset that day's checks and order, with saved sets retained.

### Exercise order

Offer whole-card hold-and-drag on unfinished exercises, plus Move up/down and arrow-key controls on the exercise number. Preserve short taps, embedded controls, normal touch scrolling before pickup, and separate swipe actions. Show the pickup and destination, support edge scrolling, and let cancellation leave the order unchanged.

Swipe left on an unstarted exercise to skip it for this local day. Swipe left again to restore. Keep skipped exercises in place and out of completion and volume counts. Disable Finish if all are skipped. The number menu also offers these actions and substitutions. Swipe right for **Machine busy**.

**Machine busy** on each movable unstarted exercise finds a later position for this session. Hide it when no later unstarted exercise is available. Keep earlier positions, checks and started lifts fixed. Rank the remaining arrangements by adjacent muscle overlap, early compounds and priority placement, breaking ties by minimal movement. These are ordering preferences. Undo cannot move a newly started lift.

For manual moves, honor the selected destination and keep checked slots fixed. Order the remaining unfinished exercises to reduce neighboring muscle overlap, prefer the priority opener when it was left in place, then minimize changes from the requested order. Report remaining overlap when constraints prevent separation. See the [exercise order reference](skills/skill-data-schema.md#exercise-order) for the scoring rules.

Keep slot and exercise identities stable for checks, substitutions, sets and drafts. Save the order locally and include it in the session snapshot. Sealed sessions are fixed. Offer one-step Undo while it can keep checked slots fixed. Automatically started cycles, day resets and old records without a saved order use the prescribed sequence. Completion Undo across cycles restores the prior order and retains the next draft.

## Calendar and planning

### Agenda

Use a dated, vertically scrollable agenda with a month heading, a Today jump, recurring Rest settings, and one **Add** per date. Initially show two prior and nine future days, with independent seven-day expansion and collapse in either direction. Keep one visual group per date, including dates with multiple actual activities. Empty past dates remain visually empty with accessible **No activity recorded** text. Empty future dates show **Available**. Opening details alone leaves the date unchanged.

Entries are whole-row buttons with accessible status and restrictions. Details explain what is fixed and offer applicable actions, including a date picker for editable entries. A future-cycle workout can be viewed without opening or modifying a same-named workout in the active cycle. Support hold-and-drag with a visible target, edge scrolling and cancellable movement. Report changed workout dates after a save and keep the form and its input open when validation fails.

### Plan and edit dates

- Plan one primary activity per date. Recorded history may show multiple distinct activities on the same day. A gym session with any checks or saved sets is started. Started and completed training, fixed appointments, and recurring or manual Rest constrain the planner. Rest defaults to Monday and Thursday. Change the recurrence from today or a future date, or edit a single occurrence. Existing records from earlier recurrence and skip rules remain readable.
- Generated gym dates are flexible. Explicit gym moves fix the chosen date. Use the earliest eligible dates in rolling order for flexible sessions. Recalculate after edits, completion, missed plans or preference changes. A missed gym plan carries forward in sequence. A requested move must respect earlier sessions and fixed dates. Explain any conflict instead of overwriting a protected entry or moving a chain across protected training. Deleting a planned workout clears the date until explicitly reused and keeps the unfinished split in sequence. Deleting recurring Rest affects one occurrence.
- Plan Norwegian 4×4 runs from the latest recorded run. The target and latest intervals default to **7 and 10 days**. Allow an integer target of 2–30 days and a latest interval from that target to 60 days. The soft gym target defaults to **3.5 sessions/week over 28 days**, configurable from 0.5 to 7. Favor earlier runs when either the last seven days or the 28-day average meets the target. Otherwise favor a date that preserves gym opportunities. Gym has no weekly quota, cap or Monday reset. Give a due run priority over flexible gym, respect fixed dates and history, and explain when the next eligible run falls outside the preferred window. Projected runs can space later plans. Actual run history drives urgency, and missing history leaves urgency unknown.
- Regular runs count in running averages and leave the 4×4 clock unchanged. Gym optional allows lifting on the same day. No gym moves flexible lifting off that date. Neither adds recovery.
- Preview a run edit with planned gym counts over the same seven local dates on each side, any lift deferred beyond the window, recovery and the next lift. Keep individual moves available. On Home distinguish a suggested 4×4 from a recorded run and show the actual preference window and overlapping Rest when known.
- A 4×4 run reserves the next calendar day as **Recovery**, blocking planned gym and running. Moving or deleting the run moves or removes its future Recovery. Preserve actual next-day training and reject a new planned run that conflicts with protected or explicitly fixed next-day training. For example, a Friday run reserves Saturday, so the next gym session can use Sunday if available. Rest and Recovery can share a date. A demanding activity may warn about next-day gym training. The app does not score recovery, substitute exercises automatically, or schedule easy runs.
- Add and planned details share a Workout, Run, Rest and Other activity selector. A chosen run can displace flexible gym while preserving the split. Changing recurring Rest to a run creates a one-date exception. Save valid changes directly and disable submission for an unchanged date. Attach **Undo** to the edited entry or cleared date. It reverses that edit and recalculates the plan while preserving independent later edits. Explain conflicts that prevent safe reversal.

## Garmin workout files

- Each workout with at least one included exercise has one **Garmin workout** action. Build a local editable snapshot in the saved order with the current substitutions, skips, one warm-up per lift, work targets and rest. Apply accepted lighter targets and the same progression decisions as logging. Preserve logged positions. Never turn a proposed set into history or an effort report. Leave unknown loads blank and distinguish paired totals from added weight.
- **Download FIT** works offline on all four splits. **Send to Garmin** is available for Push A, Pull A, Push B and Pull B with a configured HTTPS phone relay. Sending requires a deliberate tap. A new accepted file replaces the one pending transfer. A temporary eight-digit code reads only that file. Keep both codes out of browser storage and URLs. Preserve the FIT identity on retry until the preview changes or closes.
- Open the fēnix 8 companion directly on a numeric keypad. Display the eight digits in two groups of four, preserve leading zeros and allow correction before explicit confirmation by touch or START. Clear the entry on submission and offer an empty keypad on retry.
- The fēnix 8 companion checks for the named workout in the Garmin response. If the result is ambiguous, ask the owner to check Strength before retrying. Do not remove workouts, mark the session complete, write to Garmin Connect or change the schedule during export.

## History and export

### Record past activities

Today defaults to planning. Offer an explicit **Record completed activity** action for a run or other activity that already happened. Use the checklist for today's gym session. A planned run needs explicit recording before it counts. Moving a planned activity to its actual past date keeps the record's identity and removes its former appointment. Adding a separate past activity leaves explicitly chosen future appointments intact and can flag a short run interval.

For a past gym workout, require the user to choose the split they performed. Save it as a labelled manual record without inventing checks or sets.

| Existing gym record on the date | Action |
| --- | --- |
| None | **Save workout** records the chosen split and recalculates the plan in one action. An actual workout may coexist with recurring Rest. Reject a conflict with explicitly recorded Rest. |
| Manual record with no checks or sets | Details allow correction or deletion. When adding on that date, confirm replacement with both split names and the date. Cancel preserves the existing record and form selection. Replacement keeps the workout count at one. |
| Started, counted or finished workout | Protect the record, its date, and its sets from replacement or reassignment. |

Reuse the next unstarted gym session when the chosen split and date match its order and chronology. Otherwise, an older or repeated split can be recorded as a distinct session on a different date. Recording it can replace unstarted gym plans with a rolling cycle starting at the chosen split's successor. A restart requires an active workout and next-cycle draft free of protected progress. Corrections and deletions use the latest remaining recorded split to recalculate unstarted training where protected progress permits. Start at Push A if no gym record remains. Preserve actual training and fixed non-gym appointments. Past activity edits can reflow unfinished dates from today, including pulling flexible sessions forward or leaving them in place.

Commit the history change and its schedule together. Link guarded **Undo** to the affected date or record. It restores the previous record and schedule, including the prior active split and cycle when applicable. Reject reversal if later training or calendar changes would be lost. Past Rest entries also reject duplicates and conflicts with started or recorded training.

### Review, averages and export

- Find the latest same-exercise match at the requested phase and position, preferring the current split. Show its date and split even when a more recent session contains preparation only. A different split or prescription is reference-only. Use the adaptive working targets above for progression and keep the effort condition explicit.
- On Home separate logged sets from estimates. History compares logged counts for both periods, separates estimates and shows how many checked exercises have working sets logged alongside session coverage.

- History compares logged sets per primary muscle across adjacent 7, 14, 28 or 90 day periods using local set dates. Include unfinished sessions and show log coverage. A checked exercise without logged work contributes its prescribed working sets as an estimate. Show estimates separately and count unique dates for weekly muscle frequency. Logged work replaces that estimate even when only some sets were logged. Skips never count.
- Use warm-up first for a new exercise and working sets thereafter, including the lighter first working set. Retain historical preparatory ramp-ups as prep only. Reuse weights by phase and position. Only recommend progression within the exercise's own range. Keep the base prescription intact.
- Restore a compatible export into empty training storage with a default calendar using a single transaction. Reject duplicates or conflicting data and preserve existing history.
- Keep downloaded JSON within the 10 MB restore limit. Compact oversized exports first. If necessary, omit Calendar Undo snapshots from the download and explain the omission. Preserve all training, the current calendar and device data. Report an error if the full training records still exceed the limit.
- History shows dates, saved sets, and the session's actual exercise snapshots, substitutions, order and check count. Identify manual past records. Explain retrospective recording when History is empty.
- Calendar always shows one Gym/Runs table for recorded sessions per week over the trailing **14 and 28 calendar days**, including today. Divide the recorded counts by two and four. Count each stable recorded identity once, including distinct actual sessions on the same date. Exclude plans, unfinished sessions, other activities and future dates. Update after recording, correction or Undo. Label the saved-history basis and expose counts in accessible cell labels. Keep planning preferences distinct from these averages.
- Export a readable private JSON file with workout dates, summaries, sets, schedule and resumable workout state. Exclude connection credentials and Coach messages. Explain this beside Export.

## Coach

- **Exercise cues.** Use the prescription's rep range and target RIR, prior performance, and available readiness. Use the same working target as the set editor and distinguish it from past results. Low readiness never forces progression. Use a controlled eccentric without a fixed tempo.
- **Chat.** Answer the actual question in at most three sentences, with technique as the primary use and programming, progression, recovery and scheduling also supported. Use relevant split context, prescription, prior sets and at most eight recent turns. Treat that context as data. Keep exercise cues to three sentences too. Both modes avoid fabricated logs, observations, credentials, readiness and results, and leave training plans unchanged.
- **Connection and privacy.** Default to DeepSeek, with OpenAI and Gemini available. Before connecting, explain the data sent to the chosen provider. Send workout, readiness and question context only after confirming the session. A failed session check clears connected state. Persist only the non-secret backend URL and clear secret fields after every attempt and when the overlay closes. Missing connections and failed or invalid provider responses produce clearly labelled local guidance.
- Phone access uses a configurable HTTPS backend. HTTP is limited to loopback development from a loopback page. Use an exact allowed origin, strong access code and rate limits. Accept a provider key or use the selected provider's server environment key. Phone-entered keys live in bounded server memory for up to seven days. Use an HttpOnly cookie, Secure over HTTPS. Disconnect ends the session. Expiry or restart requires reconnection. Keep keys and codes out of browser storage, logs, URLs, raw errors and exports. Coach responses, including errors, use no-store. Server provider calls require authentication. See [setup](README.md#coach-connection-from-a-phone) and [security boundaries](SECURITY.md).

## Offline, sync, and accessibility

### Saving and connection

Save checks, sets, completion, ordering and calendar changes to durable local storage before announcing success or attempting sync. Validate again against current saved state when committing. Failed or stale writes preserve the last valid state. Concurrent saves must preserve independent changes and avoid duplicate completions. Retain pending logs offline and retry on startup, Finish, reconnect and focus. A bridge acknowledgment applies only to the transmitted version. Use the [agent guide](AGENT_GUIDE.md) for architecture and the [data schema](skills/skill-data-schema.md) for storage contracts.

Garmin recovery guidance is informational. Use only a same-day 7-day HRV average below the personal balanced range or a sleep score under 60. Hide the hint after 12 hours or at local midnight. Health readings remain in memory. Never combine attendance, HRV, sleep or Body Battery into a readiness score. Refresh the phone relay on return after 30 minutes if the in-memory connection is still authorized.

The local Garmin bridge queues logs durably. The private phone relay imports up to 30 recent runs and 30 strength activities per pull. Report relay access, Garmin access, rate limits and service failures separately when the relay can identify them. Keep previously saved activities available during a failure and let the user retry in the same session.

Recognize an unambiguous Norwegian 4×4 from Garmin workout metadata or a normalized activity title. Record it with the usual cadence and recovery rules. Offer review when the classification or link is uncertain. An imported run counts as a run without resetting the 4×4 interval while its classification is pending. A possible duplicate of local training waits for review before it counts separately.

Match strength by a known split and a unique occurrence, or by an explicit link. A same-day match completes an in-progress workout using the existing occurrence and preserves its sets and checks. Advance the split when the active workout completes. Home and Calendar use the same recorded activity identities. Unlink preserves recorded training. Keep ambiguous matches available for review. Garmin Connect write-back is deferred. Garmin credentials stay transient and tokens stay on the backend. See the [security boundaries](SECURITY.md). The header uses a compact status dot with touch and keyboard-accessible descriptions.

- Read recorded reps and kg from active sets in the original Garmin activity file. Ignore rest, empty intervals and prescribed values. Use the workout steps to match the exercise, warm-up and working position. Preserve gaps, substitutions, combined dumbbell loads and zero added weight. Never infer effort.
- Fill missing positions on the same saved workout, including older matches. Keep phone entries, effort and manual check overrides. Save the workout and its sets together in IndexedDB. A repeat sync, delayed download or competing tab must not count training twice. An independent Garmin completion protects the workout from a stale Finish Undo.
- In **Training history**, show the source and working set count. Retain uncertain results locally for offline review. Conflicting split names require a choice. Assign only observed loads and reps to empty positions. Keep unassigned sets out of volume and progression. Hold an increase when more recent work for that lift is unresolved.
- Use matched results for muscle volume, previous sets, working targets and Garmin workout files. Offer the same optional effort confirmation and Undo in the Garmin preview. Preserve file edits. Keep personal Garmin sets and derived guidance out of the outbound sync queue and cloud Coach context.

| State | Meaning |
| --- | --- |
| `LIVE` | The Garmin bridge is connected. |
| `CACHED` | Data stays local while the bridge is unavailable or rate-limited. |
| `SYNCING` | The app is sending pending logs to the bridge. |

Cache the installable app as a single asset version and revalidate on install. Offer updates and activate on request.

At the top of Home, Calendar or Workouts, pull down and release to check for an app update and sync Garmin activities. The header status dot also offers **Refresh**. Keep the current view open. Ignore short pulls, scrolling back to the top, sheet gestures and reordering. A failed update check must not block activity imports, and an unavailable relay must not prevent update checks.

On phones, reuse only a confirmed in-memory connection with unchanged Preferences. Show the last successful sync separately from current authorization. After a reload, retain the relay address and ask for the code again. A manual Home refresh can open the same **Save & connect** form for setup or a rejected code. Background refreshes, service errors and rate limits must never open it. Keep the previous connection until a replacement sync succeeds and saves locally. **Forget connection** clears authorization and the address while preserving imported activities and workout history.

### Shared interaction and accessibility

Use the shared compact header and card hierarchy across Workout, Calendar and overlays. Keep the split in the accessible Workout heading and name icon controls. Keep zoom enabled, strong keyboard focus, clear status announcements, and touch targets and safe-area clearance. Retain the user's Dark mode preference across reload.

Overlays contain focus and return it on close. Close, Escape and browser Back dismiss the current overlay first. Forward and ordinary overlay navigation preserve the appropriate state and unsaved input. Keep Coach's header and composer in the visible viewport with the phone keyboard open. Connection setup uses a scrollable panel while the conversation and composer are hidden.

Give immediate press and focus feedback. Keep navigation anchored during transitions and switch immediately with reduced motion. Haptics are optional short confirmations and fail harmlessly when unsupported. See the [visual brief](.agents/visual-design.md) and [motion brief](.agents/motion-interaction.md) for presentation and the [verification record](REVIEW_VERIFICATION.md) for tested behavior.
