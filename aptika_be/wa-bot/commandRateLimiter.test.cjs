const assert = require('node:assert/strict');
const test = require('node:test');
const { checkCommandRateLimit, getCommandMuteStatus } = require('./commandRateLimiter');

test('allows at most three commands per minute, then mutes for 15 minutes', () => {
    const sender = `rate-limit-${Date.now()}`;
    const start = Date.now();

    assert.equal(checkCommandRateLimit(sender, start).allowed, true);
    assert.equal(checkCommandRateLimit(sender, start + 10_000).allowed, true);
    assert.equal(checkCommandRateLimit(sender, start + 20_000).allowed, true);

    const muted = checkCommandRateLimit(sender, start + 30_000);
    assert.equal(muted.newlyMuted, true);
    assert.equal(muted.mutedUntil, start + 30_000 + 15 * 60 * 1000);
    assert.equal(getCommandMuteStatus(sender, start + 40_000).muted, true);
    assert.equal(checkCommandRateLimit(sender, start + 40_000).muted, true);
    assert.equal(getCommandMuteStatus(sender, muted.mutedUntil).muted, false);
});

test('three repeated cooldown violations trigger a temporary mute', () => {
    const sender = `cooldown-${Date.now()}`;
    const start = Date.now();

    assert.equal(checkCommandRateLimit(sender, start).allowed, true);
    assert.equal(checkCommandRateLimit(sender, start + 1_000).reason, 'cooldown');
    assert.equal(checkCommandRateLimit(sender, start + 2_000).reason, 'cooldown');

    const muted = checkCommandRateLimit(sender, start + 3_000);
    assert.equal(muted.newlyMuted, true);
    assert.equal(checkCommandRateLimit(sender, start + 15 * 60 * 1000 + 3_001).allowed, true);
});
