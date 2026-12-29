# Workout Split and Her Workout

**Two-way design reference · 23 December 2026**

Use this in either project when deciding whether to borrow a feature. The phase numbers refer to the Workout Split review. The suggestions for Her Workout are future candidates. Its code and exercise demonstrations are unchanged.

## What each app promises

| Decision | Workout Split | Her Workout |
| --- | --- | --- |
| First question | Which split fits today, and where did I stop? | What is my next step at the gym? |
| Audience | A lifter following a rolling hypertrophy program who may use a watch, a checklist or a detailed log. | A beginner learning a gym routine in Slovak. One visit a week by default, optionally two. |
| Rotation | Push A → Pull A → Push B → Pull B. Gym sessions coexist with runs, office days and recovery. | Full-body A and B alternate after a saved visit. Normal, easier and four-exercise short modes serve the same rotation. |
| Navigation | Home, Calendar and Workouts, with History and Coach available separately. | Dnes offers one start or resume action. Plán holds the program and technique help. Pokrok shows actual visits and sets. |
| What counts | Half the prescribed exercises checked qualifies the split. Explicit Finish checks all remaining unskipped exercises. | Finish a nonempty visit with just the recorded sets. Discarding an empty visit gives no credit. |
| Evidence | Show actual sets, labelled estimates and optional RIR. A single comparable session can support a conditional cue. | Keep actual results only. Require two complete comparable performances at the upper bound with at least two reps in reserve for the existing load suggestion. Preserve easier-mode safeguards. |
| Design | Retain the current type, surfaces, split colors, compact controls and direct exercise access. | Keep the quiet landing page, guided focus, familiar Slovak vocabulary and existing illustration controls. |

**Shared rule.** A draft is unfinished input. A logged set is an observation. A prescription is a plan. The user should always know which one they are looking at. Each app owns its own storage, backup format, safety checks and training history.

## What to borrow in each direction

Read left to right when working on Workout Split. Use the last column to evaluate a future Her Workout change. Each row describes a user problem or an outcome worth preserving.

| Phase and review item | Pattern worth keeping | Workout Split implementation | Her Workout decision |
| --- | --- | --- | --- |
| 1 · #1 | Avoid searching for the next exercise after a save. | Name the next unfinished lift. Respect order and skips. Keep extra sets and review available. | Keep the guided rest screen, named next step and receipt. Preserve the existing rest deadline and time controls. |
| 1 · #2 | A phone interruption should cost no retyping. | Preserve intentional edits through phase changes. Offer same-tab recovery after reload only for matching saved context. | **Try first.** Offer a single restore action only when the visit, mode, exercise variation and set still match. Keep Dnes clear. |
| 1 · #3 | Make the previous weight trustworthy. | Match exercise, phase and position, preferring the split. Date the result even if the latest visit had only a warm-up. | Show a short last-result line for the same variation and weight convention. Keep comparison details in Pokrok. |
| 1 · #4 | Editing an input must update what the app claims. | Reconcile automatic checks and qualification on a working-set correction. Preserve explicit and legacy decisions. | Recalculate the actual result and future eligibility after an edit. Keep advancement tied to finishing the visit. |
| 2 · #5 | Explain a tradeoff before committing. | Show planned gym counts over identical dates, the deferred lift and recovery before saving a run. | For short mode, explain which four exercises remain and that rests stay intact. Skip calendar planning. |
| 2 · #6 | Let someone stop without claiming extra work. | Pause below half. Leave a qualifying day editable without checking anything else. Keep Finish separate. | Preserve partial Finish, actual sets and the empty discard path. Show the next A/B visit on the receipt. |
| 2 · #7 | Give progress a stable meaning. | Keep the full exercise denominator and show skips separately. | Keep the weekly visit target independent of exercise count, short mode and viewing the other plan. |
| 2 · #8 | Explain a suggestion with comparable evidence. | Use one comparable working session. Another split can inform a draft. It cannot earn an increase. | Keep two performances, normal effort, the same variant and unit. Explain one reason in plain Slovak only when useful. |
| 2 · #9 | Prevent false conclusions from sparse logging. | Compare logged volume first. Separate estimates for both windows and show coverage. | Preserve a simple history of actual work and the honest empty state. Omit estimates and muscle dashboards. |
| 3 · #10 | Make effort optional and correctable. | Distinguish blank from zero throughout logging, Edit and History. Preserve unverified effort. | Keep the plain-language effort question optional. Avoid asking a beginner to learn two scales. |
| 3 · #11 | Make the correct set easy to edit. | Keep Edit beside its row and align read-only History. | Keep compact receipts. Test the tap area with the longest translated label and the keyboard open. |
| 3 · #12 | Avoid mental arithmetic at a machine. | Optional local step per exercise. A 2 kg step each moves a 48 kg pair to 52 kg. | Keep the existing equipment-specific buttons. Consider a setup note for a seat or pin if users repeatedly forget it. |
| 3 · #13 | Explain why something is next. | Explain a proposed 4×4 using recorded intervals, configured dates and known recovery overlap. | Explain the A/B order in Plán when needed. No readiness score, run schedule or weekly reset. |
| 3 · #14 | State what a number means before entry. | New pull-ups use added kilograms. Zero means bodyweight. Earlier ambiguous weights retain their original meaning. | Keep the unit beside each field. Never convert earlier records or compare a machine with a different variation. |

## A small next pass for Her Workout

1. **Protect interrupted input.** Close help, lock the phone and reload offline while entering a second set. Restore once, save once and reopen. A second tab saving first must invalidate that offer. Keep the change only if saved set counts stay exact.
2. **Remember the setup if needed.** Try a one-line seat or pin note inside Nastavenie for a recurring setup problem. Keep it local and tied to the exact variation. Remove the idea if a beginner can already repeat the setup without help.
3. **Explain progress in one line.** In Pokrok, try a factual comparison such as one more rep at the same weight. Suppress it when units, mode or variation differ. Ask the user what changed and whether the app changed the plan. A comparison should never alter a target.
4. **Only if occupied machines cause abandonment**, try one visible move-later action on an unstarted exercise. Return to it before finish. Preserve exercise identity, short-mode selection and the one-action flow. Avoid introducing a full reorder editor.

## Tests that keep the differences intact

| Situation | Workout Split passes when | Her Workout passes when |
| --- | --- | --- |
| Leave early | Two of six resumes the split. Three of six counts and stays editable today. Tomorrow advances once. | One saved set can finish a partial visit. An empty discard leaves A/B and weekly count unchanged. |
| Interrupt a set | A changed phase keeps typed numbers. A saved or replaced lift cannot revive the old draft. | Opening technique help keeps the chosen tab and typed values. Finishing or changing variation cannot revive them. |
| Compare different sessions | A warm-up cannot erase an older matching working set. Another split cannot trigger progression. | An easier visit, a different variant or an incomplete performance cannot silently qualify a load increase. |
| Check technique between sets | A long setup list buried the cue. Show the actual variation’s visualization first and fit the correction on a small phone. Preserve the typed set on return. | **Adapt, proposed.** Pair the illustration with one short Slovak cue. Check the chosen variation, paused pose and typed set after closing help. |
| Use one hand | The next lift takes one intentional tap. Save, Edit and Close stay reachable on a narrow phone. | The next action stays obvious during rest. Technique controls work without a gesture and reduced motion starts paused. |

Use synthetic profiles for these checks. Compare task completion, wrong-set edits, retyping and taps before deciding to keep a change. These are acceptance criteria, not measured user-study results. Leave exercise animations in Her Workout for now. Reconsider them for Workout Split only after a recurring technique question and a review of the specific demonstration.

## Where to verify the behavior

- **Workout Split** uses `PRODUCT_SPEC.md`, `TRAINING_SCHEDULING_DECISIONS.md`, `src/core/WorkoutEngine.js`, `src/core/SetRecord.js`, `src/ui/ExerciseCards.js`, `src/ui/Overview.js` and `src/ui/HistoryPanel.js`.
- **Her Workout** uses its own `PRODUCT_SPEC.md`, `public/core.js` and `public/app.js`. Review the visit completion, following exercise, progression and rest-screen paths before applying any recommendation there.

The paths are relative to each project root. The comparison can travel independently of either repository and contains no personal workout history.
