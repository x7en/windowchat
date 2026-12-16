import assert from "node:assert/strict";
import { test } from "node:test";

import { parseNumeric, measured, connectionUtilisation, formatBytes, formatMillis, formatDuration } from "../src/lib/adminMetrics.ts";

// Security-relevant admin metrics: the panel must never invent a number
// when the database returns nothing. A fabricated "0" for connection count
// would hide a DoS; a fabricated "100%" for cache hit would hide corruption.
// These tests guard every path where a missing value could be mistaken for
// a real one.

// ---- parseNumeric: the gate against fabricated values ----

test("parseNumeric rejects SQL-injection-shaped input", () => {
  assert.equal(parseNumeric("1; DROP TABLE rooms; --"), null);
  assert.equal(parseNumeric("' OR 1=1 --"), null);
});

test("parseNumeric rejects NaN and Infinity strings", () => {
  assert.equal(parseNumeric("NaN"), null);
  assert.equal(parseNumeric("Infinity"), null);
  assert.equal(parseNumeric("-Infinity"), null);
});

test("parseNumeric coerces objects and arrays via String() then rejects non-numeric", () => {
  assert.equal(parseNumeric({ value: 42 }), null); // String({value:42}) = "[object Object]"
  assert.equal(parseNumeric([1, 2]), null); // "1,2" is not a finite number
  assert.equal(parseNumeric([42]), 42); // "42" is numeric — one-element arrays coerce
});

test("parseNumeric accepts integer, float, and negative values", () => {
  assert.equal(parseNumeric(42), 42);
  assert.equal(parseNumeric("3.14"), 3.14);
  assert.equal(parseNumeric("-1"), -1);
  assert.equal(parseNumeric("0"), 0);
});

test("parseNumeric treats whitespace-only and empty as null", () => {
  assert.equal(parseNumeric("   "), null);
  assert.equal(parseNumeric(""), null);
  assert.equal(parseNumeric("\t\n"), null);
});

// ---- measured: unavailable must never be zero ----

test("measured on a valid number returns ok with that value", () => {
  const m = measured("12345");
  assert.equal(m.status, "ok");
  assert.equal(m.value, 12345);
});

test("measured on null returns unavailable, not ok:0", () => {
  const m = measured(null);
  assert.equal(m.status, "unavailable");
  assert.notEqual(m, { status: "ok", value: 0 });
});

test("measured on SQL junk returns unavailable", () => {
  const m = measured("'; DROP TABLE--");
  assert.equal(m.status, "unavailable");
});

// ---- connectionUtilisation: never divide by zero or produce > 100 ----

test("connectionUtilisation returns null when max is zero (no divide-by-zero)", () => {
  assert.equal(connectionUtilisation({ status: "ok", value: 5 }, { status: "ok", value: 0 }), null);
});

test("connectionUtilisation clamps to 100 even if used exceeds max", () => {
  const util = connectionUtilisation({ status: "ok", value: 70 }, { status: "ok", value: 60 });
  assert.equal(util, 100);
});

test("connectionUtilisation returns null when either side is unavailable", () => {
  assert.equal(connectionUtilisation({ status: "unavailable", reason: "x" }, { status: "ok", value: 60 }), null);
  assert.equal(connectionUtilisation({ status: "ok", value: 5 }, { status: "unavailable", reason: "x" }), null);
});

test("connectionUtilisation computes the correct percentage in normal range", () => {
  assert.equal(connectionUtilisation({ status: "ok", value: 15 }, { status: "ok", value: 60 }), 25);
});

// ---- formatBytes: must show a dash for invalid input, not "0 B" or "NaN" ----

test("formatBytes shows a dash for negative values (not a fabricated size)", () => {
  assert.equal(formatBytes(-1), "—");
});

test("formatBytes shows a dash for NaN", () => {
  assert.equal(formatBytes(NaN), "—");
});

test("formatBytes handles zero correctly", () => {
  assert.equal(formatBytes(0), "0 B");
});

test("formatBytes scales through KB, MB, GB", () => {
  assert.equal(formatBytes(1024), "1.0 KB");
  assert.equal(formatBytes(1048576), "1.0 MB");
  assert.equal(formatBytes(1073741824), "1.0 GB");
});

test("formatBytes rounds at >= 10", () => {
  assert.equal(formatBytes(15360), "15 KB"); // 15 * 1024
});

// ---- formatMillis: invalid input must not show "NaN ms" ----

test("formatMillis shows a dash for negative values", () => {
  assert.equal(formatMillis(-1), "—");
});

test("formatMillis shows a dash for NaN", () => {
  assert.equal(formatMillis(NaN), "—");
});

test("formatMillis formats sub-second and multi-second values", () => {
  assert.equal(formatMillis(500), "500 ms");
  assert.equal(formatMillis(2500), "2.5 s");
});

// ---- formatDuration: invalid input must not show "NaN h" ----

test("formatDuration shows a dash for negative values", () => {
  assert.equal(formatDuration(-1), "—");
});

test("formatDuration shows a dash for NaN", () => {
  assert.equal(formatDuration(NaN), "—");
});

test("formatDuration converts hours to minutes when < 1 hour", () => {
  assert.equal(formatDuration(0.5), "30 min");
});

test("formatDuration shows days when >= 48 hours", () => {
  assert.equal(formatDuration(72), "3 days");
});
