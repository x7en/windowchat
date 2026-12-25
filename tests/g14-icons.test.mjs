import assert from "node:assert/strict";
import { test } from "node:test";
import { readFile } from "node:fs/promises";

// G14: Missing icons — ToolbarIcon now shows a text/emoji fallback
// when an icon image fails to load, instead of hiding entirely.

test("G14: ToolbarIcon has a fallback prop", async () => {
  const src = await readFile(
    new URL("../src/components/ToolbarIcon.tsx", import.meta.url),
    "utf8",
  );
  assert.match(src, /fallback\?: string/,
    "ToolbarIcon must accept a fallback prop");
  // Must render the fallback when the image fails.
  assert.match(src, /failed && fallback/,
    "ToolbarIcon must render fallback text when image fails");
});

test("G14: ToolbarIcon no longer hides on error (visibility: hidden)", async () => {
  const src = await readFile(
    new URL("../src/components/ToolbarIcon.tsx", import.meta.url),
    "utf8",
  );
  // The old behavior was visibility: hidden — must be gone.
  assert.doesNotMatch(src, /visibility:\s*"hidden"/,
    "ToolbarIcon must not hide on error (old behavior)");
  // Must use setFailed state instead.
  assert.match(src, /setFailed/,
    "ToolbarIcon must use a failed state to trigger fallback");
});

test("G14: ChatRoom toolbar icons have fallback props", async () => {
  const src = await readFile(
    new URL("../src/components/ChatRoom.tsx", import.meta.url),
    "utf8",
  );
  // Each ToolbarIcon should have a fallback prop.
  const icons = src.match(/ToolbarIcon name="[^"]+"[^>]*fallback="[^"]+"/g) || [];
  assert.ok(icons.length >= 5,
    `expected ≥5 ToolbarIcon usages with fallback, got ${icons.length}`);
});
