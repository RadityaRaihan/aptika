const WINDOW_MS = 60 * 1000;
const COOLDOWN_MS = 10 * 1000;
const MAX_COMMANDS_PER_WINDOW = 3;
const MUTE_DURATION_MS = 15 * 60 * 1000;
const VIOLATION_WINDOW_MS = 60 * 1000;
const VIOLATIONS_BEFORE_MUTE = 3;

const userLimits = new Map();
let checksSinceCleanup = 0;

function cleanupExpiredLimits(now) {
    checksSinceCleanup += 1;
    if (checksSinceCleanup < 100) return;
    checksSinceCleanup = 0;

    for (const [key, state] of userLimits) {
        const noActiveMute = state.mutedUntil <= now;
        const noRecentCommands = !state.lastCommandAt || now - state.lastCommandAt >= WINDOW_MS;
        if (noActiveMute && noRecentCommands) userLimits.delete(key);
    }
}

function getCommandMuteStatus(senderKey, now = Date.now()) {
    const key = String(senderKey || '').trim();
    if (!key) return { muted: false };

    const state = userLimits.get(key);
    if (!state || !state.mutedUntil) return { muted: false };
    if (state.mutedUntil > now) return { muted: true, mutedUntil: state.mutedUntil };

    userLimits.set(key, { commandTimes: [], violations: [], lastCommandAt: 0, mutedUntil: 0 });
    return { muted: false };
}

function shouldRateLimitCommand(text, isPendingScheduleAction, isDeleteConfirmation) {
    if (isDeleteConfirmation) return false;
    return /^[!/]/.test(String(text || '')) || isPendingScheduleAction;
}

function checkCommandRateLimit(senderKey, now = Date.now()) {
    cleanupExpiredLimits(now);
    const key = String(senderKey || '').trim();
    if (!key) return { allowed: true, muted: false };

    let state = userLimits.get(key) || {
        commandTimes: [],
        violations: [],
        lastCommandAt: 0,
        mutedUntil: 0,
    };

    if (state.mutedUntil > now) {
        return { allowed: false, muted: true, mutedUntil: state.mutedUntil };
    }

    if (state.mutedUntil && state.mutedUntil <= now) {
        state = { commandTimes: [], violations: [], lastCommandAt: 0, mutedUntil: 0 };
    }

    state.commandTimes = state.commandTimes.filter((time) => now - time < WINDOW_MS);
    state.violations = state.violations.filter((time) => now - time < VIOLATION_WINDOW_MS);

    let reason = '';
    if (state.lastCommandAt && now - state.lastCommandAt < COOLDOWN_MS) {
        reason = 'cooldown';
    } else if (state.commandTimes.length >= MAX_COMMANDS_PER_WINDOW) {
        reason = 'rate';
    }

    if (reason) {
        state.violations.push(now);
        if (reason === 'rate' || state.violations.length >= VIOLATIONS_BEFORE_MUTE) {
            state.mutedUntil = now + MUTE_DURATION_MS;
            userLimits.set(key, state);
            return { allowed: false, muted: true, newlyMuted: true, mutedUntil: state.mutedUntil };
        }

        userLimits.set(key, state);
        return { allowed: false, muted: false, reason };
    }

    state.commandTimes.push(now);
    state.lastCommandAt = now;
    userLimits.set(key, state);
    return { allowed: true, muted: false };
}

module.exports = {
    checkCommandRateLimit,
    getCommandMuteStatus,
    shouldRateLimitCommand,
};
