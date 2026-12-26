import assert from "node:assert/strict";
import { test } from "node:test";
import { readFile } from "node:fs/promises";

// H12: First-run and edit-profile makeover — custom dropdown (Listbox),
// "More options" details for first run, fixed wording, light color scheme.

test("H12: Listbox component exists", async () => {
  const src = await readFile(
    new URL("../src/components/ui/Listbox.tsx", import.meta.url),
    "utf8",
  );
  assert.match(src, /export function Listbox/,
    "Listbox component must exist");
  assert.match(src, /role="listbox"/,
    "Listbox must use role=listbox for accessibility");
  assert.match(src, /aria-selected/,
    "Listbox options must have aria-selected");
});

test("H12: ScreenNameDialog uses Listbox for status (not native select)", async () => {
  const src = await readFile(
    new URL("../src/components/ScreenNameDialog.tsx", import.meta.url),
    "utf8",
  );
  assert.match(src, /import.*Listbox.*from/,
    "ScreenNameDialog must import Listbox");
  // Must NOT use a native <select> for status.
  assert.doesNotMatch(src, /<select[^>]*id="screen-status"/,
    "must not use native <select> for status");
});

test("H12: first-run wraps advanced fields in <details> (not hidden)", async () => {
  const src = await readFile(
    new URL("../src/components/ScreenNameDialog.tsx", import.meta.url),
    "utf8",
  );
  // Must have a <details> for the first-run "More options".
  assert.match(src, /details className="wc-more"/,
    "first-run must wrap advanced fields in a <details>");
  assert.match(src, /More options/,
    "first-run must have a 'More options' summary");
});

test("H12: wording says 'may be removed by the site admin' (not 'automatically deleted')", async () => {
  const src = await readFile(
    new URL("../src/components/ScreenNameDialog.tsx", import.meta.url),
    "utf8",
  );
  assert.match(src, /may be removed by the site admin/,
    "wording must say 'may be removed by the site admin'");
  assert.doesNotMatch(src, /are automatically deleted/,
    "must NOT say 'automatically deleted'");
});

test("H12: styles-profile.css has color-scheme: light", async () => {
  const src = await readFile(
    new URL("../src/styles-profile.css", import.meta.url),
    "utf8",
  );
  assert.match(src, /color-scheme:\s*light/,
    "must have color-scheme: light to prevent dark mode");
});
