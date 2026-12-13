import assert from "node:assert/strict";
import { test } from "node:test";

import {
  connectionUtilisation,
  formatBytes,
  formatDuration,
  formatMillis,
  measured,
  parseNumeric,
} from "../src/lib/adminMetrics.ts";

// PostgREST returns numeric and bigint columns as strings; treating them as
// numbers directly is how a dashboard ends up showing "NaN" or "1e+21".
test("numeric columns arriving as text are parsed", () => {
  assert.equal(parseNumeric("12498611"), 12498611);
  assert.equal(parseNumeric("99.99"), 99.99);
  assert.equal(parseNumeric(42), 42);
});

test("empty and junk values become null rather than zero", () => {
  assert.equal(parseNumeric(""), null);
  assert.equal(parseNumeric(null), null);
  assert.equal(parseNumeric(undefined), null);
  assert.equal(parseNumeric("abc"), null);
});

test("a missing measurement is reported as unavailable, never as 0", () => {
  assert.deepEqual(measured(null), {
    status: "unavailable",
    reason: "PostgreSQL did not return a value",
  });
  assert.deepEqual(measured("17"), { status: "ok", value: 17 });
});

test("connection utilisation is clamped to 0..100", () => {
  assert.equal(connectionUtilisation(measured(14), measured(60)), (14 / 60) * 100);
  assert.equal(connectionUtilisation(measured(90), measured(60)), 100);
  assert.equal(connectionUtilisation(measured(-1), measured(60)), 0);
});

test("utilisation is unknown when either side is missing", () => {
  assert.equal(
    connectionUtilisation(measured(null), measured(60)),
    null,
  );
  assert.equal(connectionUtilisation(measured(5), measured(null)), null);
  assert.equal(connectionUtilisation(measured(5), measured(0)), null);
});

test("bytes are formatted for humans", () => {
  assert.equal(formatBytes(0), "0 B");
  assert.equal(formatBytes(999), "999 B");
  assert.equal(formatBytes(1024), "1.0 KB");
  assert.equal(formatBytes(99680), "97 KB");
  assert.equal(formatBytes(12498611), "12 MB");
  assert.equal(formatBytes(Number.NaN), "—");
});

test("cpu milliseconds and durations read naturally", () => {
  assert.equal(formatMillis(12.4), "12 ms");
  assert.equal(formatMillis(1500), "1.5 s");
  assert.equal(formatDuration(0.5), "30 min");
  assert.equal(formatDuration(15.27), "15.3 h");
  assert.equal(formatDuration(72), "3 days");
});
