import assert from "node:assert/strict";
import { test } from "node:test";

import {
  formatPresence,
  THEME_COLORS,
  STATUS_PRESETS,
} from "../src/lib/profileHelpers.ts";
import { stripGifMetadata } from "../src/lib/exifStrip.ts";

// ── formatPresence ────────────────────────────────────────────────────

test("formatPresence returns null when last_seen_at is null", () => {
  assert.equal(formatPresence(null, false), null);
});

test("formatPresence returns null when presence is hidden", () => {
  const now = new Date().toISOString();
  assert.equal(formatPresence(now, true), null);
});

test("formatPresence returns 'Online now' for < 1 minute", () => {
  const now = new Date().toISOString();
  assert.equal(formatPresence(now, false), "Online now");
});

test("formatPresence returns minutes ago for < 1 hour", () => {
  const fiveMinAgo = new Date(Date.now() - 5 * 60_000).toISOString();
  const result = formatPresence(fiveMinAgo, false);
  assert.ok(result?.includes("5m ago"), `Expected "5m ago" in result: ${result}`);
});

test("formatPresence returns hours ago for < 1 day", () => {
  const threeHrsAgo = new Date(Date.now() - 3 * 3_600_000).toISOString();
  const result = formatPresence(threeHrsAgo, false);
  assert.ok(result?.includes("3h ago"), `Expected "3h ago" in result: ${result}`);
});

test("formatPresence returns date for > 1 day", () => {
  const twoDaysAgo = new Date(Date.now() - 2 * 86_400_000).toISOString();
  const result = formatPresence(twoDaysAgo, false);
  assert.ok(result?.startsWith("Last seen"), `Expected "Last seen" prefix: ${result}`);
});

test("formatPresence handles null hide_presence same as false", () => {
  const now = new Date().toISOString();
  assert.equal(formatPresence(now, null), "Online now");
});

// ── THEME_COLORS ──────────────────────────────────────────────────────

test("THEME_COLORS has at least 10 colors", () => {
  assert.ok(THEME_COLORS.length >= 10, "Should have at least 10 theme colors");
});

test("THEME_COLORS entries are valid hex colors", () => {
  for (const c of THEME_COLORS) {
    assert.match(c, /^#[0-9a-f]{6}$/i, `${c} should be a 6-digit hex color`);
  }
});

// ── GIF metadata stripping ────────────────────────────────────────────

/** Build a minimal GIF89a with a comment extension + a single 1×1 image. */
function buildGifWithComment() {
  const bytes = [];
  // Header: GIF89a
  bytes.push(0x47, 0x49, 0x46, 0x38, 0x39, 0x61);
  // Logical Screen Descriptor: 1×1 canvas, no GCT
  bytes.push(0x01, 0x00); // width = 1
  bytes.push(0x01, 0x00); // height = 1
  bytes.push(0x00); // packed: no GCT
  bytes.push(0x00); // bg color index
  bytes.push(0x00); // pixel aspect ratio

  // Comment Extension
  bytes.push(0x21, 0xFE); // introducer + comment label
  bytes.push(0x05); // sub-block size = 5
  bytes.push(0x48, 0x65, 0x6C, 0x6C, 0x6F); // "Hello"
  bytes.push(0x00); // terminator

  // Image Descriptor (1×1, no LCT)
  bytes.push(0x2C); // image introducer
  bytes.push(0x00, 0x00); // left
  bytes.push(0x00, 0x00); // top
  bytes.push(0x01, 0x00); // width = 1
  bytes.push(0x01, 0x00); // height = 1
  bytes.push(0x00); // packed: no LCT

  // LZW Minimum Code Size
  bytes.push(0x02);
  // Image data sub-block (simplified — just enough to be valid-ish)
  bytes.push(0x02); // sub-block size
  bytes.push(0x4C, 0x01); // data
  bytes.push(0x00); // terminator

  // Trailer
  bytes.push(0x3B);

  return new Uint8Array(bytes);
}

test("stripGifMetadata removes comment extensions", () => {
  const gif = buildGifWithComment();
  const stripped = stripGifMetadata(gif);

  // The comment text "Hello" (0x48 0x65 0x6C 0x6C 0x6F) should NOT appear
  const strippedStr = Array.from(stripped).map(b => String.fromCharCode(b)).join("");
  assert.ok(!strippedStr.includes("Hello"), "Comment text should be stripped");

  // Header should be preserved
  assert.equal(stripped[0], 0x47);
  assert.equal(stripped[1], 0x49);
  assert.equal(stripped[2], 0x46);

  // Trailer should be preserved
  assert.equal(stripped[stripped.length - 1], 0x3B);
});

test("stripGifMetadata preserves image data", () => {
  const gif = buildGifWithComment();
  const stripped = stripGifMetadata(gif);

  // Image descriptor introducer (0x2C) should still be present
  const hasImage = Array.from(stripped).includes(0x2C);
  assert.ok(hasImage, "Image descriptor should be preserved");
});

test("stripGifMetadata throws on non-GIF data", () => {
  assert.throws(() => stripGifMetadata(new Uint8Array([0xFF, 0xD8, 0xFF])), /Not a GIF/);
});

test("stripGifMetadata preserves NETSCAPE2.0 looping extension", () => {
  const bytes = [];
  // Header: GIF89a
  bytes.push(0x47, 0x49, 0x46, 0x38, 0x39, 0x61);
  // Logical Screen Descriptor: 1×1, no GCT
  bytes.push(0x01, 0x00, 0x01, 0x00, 0x00, 0x00, 0x00);

  // NETSCAPE2.0 Application Extension
  bytes.push(0x21, 0xFF); // introducer + app ext label
  bytes.push(0x0B); // block size = 11
  bytes.push(0x4E, 0x45, 0x54, 0x53, 0x43, 0x41, 0x50, 0x45); // NETSCAPE
  bytes.push(0x32, 0x2E, 0x30); // 2.0
  bytes.push(0x03); // sub-block size = 3
  bytes.push(0x01); // sub-block ID
  bytes.push(0x00, 0x00); // loop count = 0 (infinite)
  bytes.push(0x00); // terminator

  // Comment Extension (should be stripped)
  bytes.push(0x21, 0xFE);
  bytes.push(0x03);
  bytes.push(0x41, 0x42, 0x43); // "ABC"
  bytes.push(0x00);

  // Trailer
  bytes.push(0x3B);

  const stripped = stripGifMetadata(new Uint8Array(bytes));
  const arr = Array.from(stripped);

  // NETSCAPE2.0 should be preserved
  const hasNetscape = arr.includes(0x4E) && arr.includes(0x45) && arr.includes(0x54)
    && arr.includes(0x53) && arr.includes(0x43) && arr.includes(0x41)
    && arr.includes(0x50) && arr.includes(0x45);
  assert.ok(hasNetscape, "NETSCAPE2.0 extension should be preserved");

  // Comment "ABC" should be stripped
  const str = arr.map(b => String.fromCharCode(b)).join("");
  assert.ok(!str.includes("ABC"), "Comment should be stripped");
});
