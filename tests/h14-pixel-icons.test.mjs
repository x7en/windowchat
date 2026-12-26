import assert from "node:assert/strict";
import { test } from "node:test";
import { readFile, readdir } from "node:fs/promises";

// H14: Pixel Icon Library icons and Credits window.

test("H14: pixel icon SVGs exist in src/assets/pixel-icons/", async () => {
  const dir = new URL("../src/assets/pixel-icons/", import.meta.url);
  const files = await readdir(dir);
  const svgs = files.filter((f) => f.endsWith(".svg"));
  assert.ok(svgs.length >= 10, `expected ≥10 pixel icon SVGs, got ${svgs.length}`);
  // Must have the key toolbar icons.
  for (const expected of ["emoji.svg", "attach.svg", "camera.svg", "record.svg", "send.svg"]) {
    assert.ok(svgs.includes(expected), `must have ${expected}`);
  }
});

test("H14: SVGs use fill=currentColor and 24x24 viewBox", async () => {
  const svg = await readFile(
    new URL("../src/assets/pixel-icons/emoji.svg", import.meta.url),
    "utf8",
  );
  assert.match(svg, /fill="currentColor"/,
    "SVG must use fill=currentColor for theming");
  assert.match(svg, /viewBox="0 0 24 24"/,
    "SVG must use 24x24 viewBox (pixel grid)");
});

test("H14: PixelIcon component exists and renders inline SVG", async () => {
  const src = await readFile(
    new URL("../src/components/PixelIcon.tsx", import.meta.url),
    "utf8",
  );
  assert.match(src, /export function PixelIcon/,
    "PixelIcon component must exist");
  assert.match(src, /dangerouslySetInnerHTML/,
    "PixelIcon must render SVG inline");
  assert.match(src, /currentColor/,
    "PixelIcon must use currentColor");
});

test("H14: ToolbarIcon delegates to PixelIcon", async () => {
  const src = await readFile(
    new URL("../src/components/ToolbarIcon.tsx", import.meta.url),
    "utf8",
  );
  assert.match(src, /import.*PixelIcon/,
    "ToolbarIcon must import PixelIcon");
});

test("H14: CreditsDialog component exists with Pixel Icon Library attribution", async () => {
  const src = await readFile(
    new URL("../src/components/CreditsDialog.tsx", import.meta.url),
    "utf8",
  );
  assert.match(src, /export function CreditsDialog/,
    "CreditsDialog component must exist");
  assert.match(src, /Pixel Icon Library/,
    "CreditsDialog must credit Pixel Icon Library");
  assert.match(src, /CC BY 4\.0/,
    "CreditsDialog must show the CC BY 4.0 licence");
  assert.match(src, /HackerNoon/,
    "CreditsDialog must credit HackerNoon");
});

test("H14: ChatRoom has a Credits button and renders CreditsDialog", async () => {
  const src = await readFile(
    new URL("../src/components/ChatRoom.tsx", import.meta.url),
    "utf8",
  );
  assert.match(src, /CreditsDialog/,
    "ChatRoom must import and render CreditsDialog");
  assert.match(src, /creditsOpen/,
    "ChatRoom must have a creditsOpen state");
  assert.match(src, /Credits\s*<\/button>/,
    "ChatRoom must have a Credits button");
});
