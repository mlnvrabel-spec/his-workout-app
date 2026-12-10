export const HAPTIC_PATTERNS = Object.freeze({
    setSaved: 18,
    exerciseChecked: 15,
    exerciseUnchecked: 8,
    bulkCompleted: [25, 45, 35],
    bulkCleared: 40,
    exerciseSwapped: 12,
    exerciseSwipeCompleted: [20, 35, 20],
    dayResetReady: [20, 35, 20]
});

export function triggerHaptic(name) {
    const pattern = HAPTIC_PATTERNS[name];
    if (!pattern || typeof globalThis.navigator?.vibrate !== 'function') return false;
    try { return globalThis.navigator.vibrate(pattern); } catch { return false; }
}
