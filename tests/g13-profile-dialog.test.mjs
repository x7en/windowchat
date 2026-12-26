import assert from "node:assert/strict";
import { test } from "node:test";
import { readFile } from "node:fs/promises";

// G13: First-run profile dialog should show only name + avatar + Continue,
// hiding advanced fields (status, bio, theme color, hide presence,
// prevent deletion).

test("G13: ScreenNameDialog has a firstRun prop", async () => {
  const src = await readFile(
    new URL("../src/components/ScreenNameDialog.tsx", import.meta.url),
    "utf8",
  );
  assert.match(src, /firstRun\?: boolean/,
    "ScreenNameDialog must have a firstRun prop");
  // firstRun prop must be destructured.
  assert.match(src, /firstRun\b.*\}/,
    "firstRun must be destructured in component params");
});

test("G13: first-run dialog wraps advanced fields in <details> (H12 extension)", async () => {
  const src = await readFile(
    new URL("../src/components/ScreenNameDialog.tsx", import.meta.url),
    "utf8",
  );
  // H12: advanced fields are in a collapsible <details> on first run
  // (previously hidden with firstRun ? null).
  assert.match(src, /details className="wc-more"/,
    "first-run must wrap advanced fields in a <details>");
  assert.match(src, /More options/,
    "first-run must have a 'More options' summary");
});

test("G13: index.tsx passes firstRun on first-run dialog", async () => {
  const src = await readFile(
    new URL("../src/routes/index.tsx", import.meta.url),
    "utf8",
  );
  // The first ScreenNameDialog (first-run) must have firstRun prop.
  const firstDialogIdx = src.indexOf("ScreenNameDialog");
  const block = src.slice(firstDialogIdx, src.indexOf("onSubmit", firstDialogIdx));
  assert.match(block, /firstRun/,
    "first-run ScreenNameDialog must pass firstRun prop");
});
