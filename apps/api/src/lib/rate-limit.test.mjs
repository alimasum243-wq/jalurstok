import test from "node:test";
import assert from "node:assert/strict";
import { consumeRateLimit, resetRateLimitForTests } from "../middleware/rate-limit.mjs";

test("rate limiter allows requests up to the configured threshold", () => {
  resetRateLimitForTests();
  for (let i = 0; i < 5; i += 1) {
    assert.equal(consumeRateLimit("signup", "203.0.113.1", 5, 60_000, 1000).allowed, true);
  }
  const blocked = consumeRateLimit("signup", "203.0.113.1", 5, 60_000, 1000);
  assert.equal(blocked.allowed, false);
  assert.equal(blocked.retryAfterSeconds, 60);
});

test("rate limiter isolates scopes and client IPs and resets expired buckets", () => {
  resetRateLimitForTests();
  assert.equal(consumeRateLimit("verify", "203.0.113.1", 1, 1000, 1000).allowed, true);
  assert.equal(consumeRateLimit("signup", "203.0.113.1", 1, 1000, 1000).allowed, true);
  assert.equal(consumeRateLimit("verify", "203.0.113.2", 1, 1000, 1000).allowed, true);
  assert.equal(consumeRateLimit("verify", "203.0.113.1", 1, 1000, 2000).allowed, true);
});
