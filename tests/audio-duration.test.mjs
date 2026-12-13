import assert from "node:assert/strict";
import { test } from "node:test";

import { formatClock, isPlausibleDuration, resolveDuration } from "../src/lib/audioDuration.ts";

// Regression: a 3 second clip displayed as 5:48 because Chrome guessed a
// duration from the bitrate of a webm written without a duration header.
test("the measured length beats an absurd guess from the browser", () => {
  assert.equal(resolveDuration(3, 348), 3);
});

test("the measured length beats a slightly wrong guess", () => {
  assert.equal(resolveDuration(3, 8), 3);
});

test("a plausible media duration is used when nothing was measured", () => {
  assert.equal(resolveDuration(null, 12.5), 12.5);
});

test("Infinity and NaN from a broken container are ignored", () => {
  assert.equal(resolveDuration(3, Infinity), 3);
  assert.equal(resolveDuration(null, Number.NaN), 0);
  assert.equal(resolveDuration(null, Infinity), 0);
});

test("zero is not a usable duration", () => {
  assert.equal(isPlausibleDuration(0), false);
  assert.equal(isPlausibleDuration(-1), false);
  assert.equal(isPlausibleDuration(0.4), true);
});

test("impossibly long values are rejected", () => {
  assert.equal(isPlausibleDuration(348), true);
  assert.equal(isPlausibleDuration(60 * 60 + 1), false);
});

test("no information anywhere falls back to zero rather than nonsense", () => {
  assert.equal(resolveDuration(undefined, undefined), 0);
});

test("clocks format the way the player shows them", () => {
  assert.equal(formatClock(0), "0:00");
  assert.equal(formatClock(3), "0:03");
  assert.equal(formatClock(59.9), "0:59");
  assert.equal(formatClock(60), "1:00");
  assert.equal(formatClock(348), "5:48");
  assert.equal(formatClock(Number.NaN), "0:00");
});
