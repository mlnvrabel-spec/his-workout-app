import assert from 'node:assert/strict';
import { setHapticsEnabled, HAPTIC_PATTERNS, triggerHaptic } from './src/ui/Haptics.js';

const originalNavigator = Object.getOwnPropertyDescriptor(globalThis, 'navigator');
const calls = [];

try {
    Object.defineProperty(globalThis, 'navigator', {
        configurable: true,
        value: {
            vibrate: pattern => {
                calls.push(pattern);
                return true;
            }
        }
    });

    assert.equal(triggerHaptic('selection'), true);
    assert.equal(triggerHaptic('selection'), false);
    assert.equal(triggerHaptic('light'), true);
    assert.deepEqual(calls, [HAPTIC_PATTERNS.selection, HAPTIC_PATTERNS.light]);
    setHapticsEnabled(false);
    assert.equal(triggerHaptic('success'), false);
    setHapticsEnabled(true);
    assert.deepEqual(calls, [10, 15, 15]);
    assert.equal(triggerHaptic('unknown'), false);
    globalThis.navigator.vibrate = () => { throw new Error('unavailable'); };
    assert.equal(triggerHaptic('confirmation'), false);
    delete globalThis.navigator.vibrate;
    assert.equal(triggerHaptic('confirmation'), false);
} finally {
    if (originalNavigator) {
        Object.defineProperty(globalThis, 'navigator', originalNavigator);
    } else {
        delete globalThis.navigator;
    }
}

console.log('Haptics: OK');
