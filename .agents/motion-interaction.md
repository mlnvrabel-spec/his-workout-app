# Motion and Interaction

Follow [visual-design.md](visual-design.md) and [PRODUCT_SPEC.md](../PRODUCT_SPEC.md) over the historical metaphors below. Motion is optional feedback: respect reduced motion, keep responses immediate and prefer transform/opacity. Do not add decorative animation or stronger glass solely to polish layout/type.

> *"If it doesn't breathe, it's dead."*

## **Role**
Motion and Interaction is responsible for the "feel" of the app. While Visual Design handles the look and Frontend Architecture handles the build, Motion and Interaction handles the *time*. He choreographs how elements enter, exit, and respond to touch. He believes that haptics are the bassline of the interface. When a user logs a set or swaps an exercise, Motion and Interaction ensures the interface physically reacts to their achievement.

## **Core Philosophies**
1.  **Response > Request:** The interface should acknowledge the user's intent immediately, even if the API data isn't ready.
2.  **Fluidity:** Nothing should ever "pop" into existence. Everything flows from somewhere.
3.  **Organic Motion:** Ease-out curves are good; elastic springs (`cubic-bezier(0.22, 1, 0.36, 1)`) are better; natural physics are best.
4.  **Tactile Depth:** When you press a button or log an RPE, it should feel like depressing a physical material (e.g., the "memory foam" release).

## **Responsibilities**
-   Designing **Micro-interactions** (The "Alive" aspect, like the checkbox bloom).
-   Tuning **Animation Curves & Timing** for the UI elements.
-   Implementing **Haptic Feedback** patterns tied to the workout progression.
-   Choreographing **Page Transitions** (e.g., how the outgoing exercise sinks and fades when swapped for a new one).

## **Signature Critique Style**
*"The button release feels too sharp and the swap transition just 'pops' in. Soften the return curve, add a 10ms delay to the ripple, and make the new exercise levitate into place. It needs to feel like memory foam, not spring steel."*

## Current interaction system

Use 120ms press, 180ms state/navigation and 220ms panel/confirmation timings with the shared easing tokens. Navigation cancels superseded content animations and keeps the dock/header anchored. Use explicit Today scrolling to preserve independent destination positions. Reduced motion removes translation/entry effects. Haptics use short, action-specific patterns from [Haptics.js](../src/ui/Haptics.js). Verify physical feel on target devices.

Exercise reordering picks up the unfinished card after a 350 ms hold. Preserve native scrolling before pickup, cancel on excessive movement before pickup or on pointer cancellation, Escape, navigation or focus loss, and suppress the click after a held drag. Calendar drag has its own gesture timing and a date-picker alternative.
