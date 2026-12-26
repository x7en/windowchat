import assert from "node:assert/strict";
import { test } from "node:test";
import { readFile } from "node:fs/promises";

// G14 (updated for H14): ToolbarIcon delegates to PixelIcon, which shows
// a text/emoji fallback when the SVG is missing, instead of hiding entirely.

test("G14: ToolbarIcon has a fallback prop", async () => {
  const src = await readFile(
    new URL("../src/components/ToolbarIcon.tsx", import.meta.url),
    "utf8",
  );
  assert.match(src, /fallback\?: string/,
    "ToolbarIcon must accept a fallback prop");
  // H14: delegates to PixelIcon which renders the fallback.
  assert.match(src, /PixelIcon/,
    "ToolbarIcon must delegate to PixelIcon");
});

test("G14: PixelIcon shows fallback (not visibility: hidden)", async () => {
  const src = await readFile(
    new URL("../src/components/PixelIcon.tsx", import.meta.url),
    "utf8",
  );
  // The old behavior was visibility: hidden — must be gone.
  assert.doesNotMatch(src, /visibility:\s*"hidden"/,
    "PixelIcon must not hide on error (old behavior)");
  // Must render fallback text when SVG is missing.
  assert.match(src, /fallback/,
    "PixelIcon must render fallback text when SVG is missing");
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
