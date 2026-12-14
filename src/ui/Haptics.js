export const HAPTIC_PATTERNS = Object.freeze({
    selection: 10,
    light: 15,
    confirmation: 20,
    impact: 25,
    success: [20, 55, 35]
});

const key = 'hv2_haptics';
let enabled = true;
try {
    enabled = globalThis.localStorage?.getItem(key) !== 'off';
} catch { /* Storage may be restricted. */ }

export function hapticsEnabled() {
    return enabled;
}

export function setHapticsEnabled(value) {
    enabled = value;
    try {
        globalThis.localStorage?.setItem(key, enabled ? 'on' : 'off');
    } catch { /* Keep the preference for this session. */ }
    if (enabled) triggerHaptic('light');
}

let nextTick = 0;

export function triggerHaptic(name) {
    if (!enabled || !Object.hasOwn(HAPTIC_PATTERNS, name)) return false;
    const now = performance.now();
    // Debounce gesture ticks without losing the final drop or save.
    if (name === 'selection' && now < nextTick) return false;
    try {
        if (!globalThis.navigator?.vibrate?.(HAPTIC_PATTERNS[name])) return false;
        nextTick = now + (name === 'success' ? 110 : 60);
        return true;
    } catch {
        return false;
    }
}
