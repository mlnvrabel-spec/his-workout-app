---
name: hypertrophy-coaching
description: Safely evolve the evidence-based coaching prompt, context assembly, fallback behavior, and AI provider calls for the dashboard. Use for changes to ChatAssistant, backend coaching routes, readiness logic, or coaching output constraints.
---

# Hypertrophy Coaching

## Workflow

1. Read `../../../AGENT_GUIDE.md`, `../../../skills/skill-mr-olympia-coach.md`, `../../../skills/skill-data-schema.md`, `../../../src/core/ChatAssistant.js`, and `../../../backend/routers/ai.py`.
2. Keep the coaching policy, input shape, and fallback behavior aligned across the reference, frontend, and backend. Identify one prompt owner instead of copying prompts.
3. Preserve the three-sentence coaching constraint and readiness-based progression rules. Use a local form cue when the backend or provider is unavailable.
4. Keep provider secrets server-side. Treat user health and readiness information as sensitive contextual data.
5. Add or update tests for high readiness, low readiness, first session, malformed response, and offline fallback behavior whenever coaching logic changes.
