import assert from "node:assert/strict";
import { test } from "node:test";

import { describeError, consumeLastCapturedError } from "../src/lib/error-capture.ts";

// Error capture wraps console.error so h3's swallowed errors keep their
// stack and cause chain in the log pipeline. These tests guard the description
// and TTL logic.

test("describeError preserves a plain Error's message and stack", () => {
  const err = new Error("database connection lost");
  const desc = describeError(err);
  assert.ok(desc.includes("database connection lost"));
  assert.ok(desc.includes("Error"));
});

test("describeError follows the cause chain", () => {
  const root = new Error("connection refused");
  const mid = new Error("query failed", { cause: root });
  const top = new Error("request aborted", { cause: mid });
  const desc = describeError(top);
  assert.ok(desc.includes("request aborted"));
  assert.ok(desc.includes("caused by:"));
  assert.ok(desc.includes("query failed"));
  assert.ok(desc.includes("connection refused"));
});

test("describeError handles a non-Error value", () => {
  const desc = describeError("something went wrong");
  assert.ok(desc.includes("something went wrong"));
});

test("describeError handles null without crashing", () => {
  const desc = describeError(null);
  assert.ok(typeof desc === "string");
});

test("describeError handles a circular object without throwing", () => {
  const obj = { name: "x" };
  obj.self = obj;
  const desc = describeError(obj);
  assert.ok(typeof desc === "string");
});

test("describeError includes the HTTP status when present", () => {
  const err = new Error("not found");
  err.status = 404;
  const desc = describeError(err);
  assert.ok(desc.includes("404"));
});

test("describeError truncates extremely long output", () => {
  const err = new Error("x".repeat(20000));
  const desc = describeError(err);
  assert.ok(desc.length <= 8100); // DESCRIPTION_LENGTH_LIMIT + some slack
});

test("consumeLastCapturedError returns undefined when nothing was captured", () => {
  assert.equal(consumeLastCapturedError(), undefined);
});

test("describeError respects the cause depth limit of 5", () => {
  let err = new Error("depth 0");
  for (let i = 1; i <= 10; i++) {
    err = new Error("depth " + i, { cause: err });
  }
  // err is depth 10, cause chain: 10 -> 9 -> 8 -> ... -> 0
  // CAUSE_DEPTH_LIMIT = 5, so it traverses: 10, 9, 8, 7, 6 (5 levels)
  const desc = describeError(err);
  assert.ok(desc.includes("depth 10"), "top-level error must appear");
  assert.ok(desc.includes("depth 6"), "5th cause level must appear");
  assert.ok(!desc.includes("depth 5"), "6th cause level must be cut off");
  assert.ok(!desc.includes("depth 0"), "deepest cause must be cut off");
});
