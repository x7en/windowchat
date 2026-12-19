import assert from "node:assert/strict";
import { test } from "node:test";

import {
  ALLOWED_MIME_TYPES,
  ALLOWED_EXTENSIONS,
  AttachmentError,
  detectMimeType,
  validateAttachment,
  SANITIZE_MAX_BYTES,
} from "../src/lib/exifStrip.ts";

// ── Helpers ───────────────────────────────────────────────────────────

/** Build a Uint8Array with the given bytes as the header, padded with zeros. */
function fakeFile(header, size = header.length) {
  const buf = new Uint8Array(Math.max(size, 64));
  for (let i = 0; i < header.length; i++) buf[i] = header[i];
  return buf;
}

// ── detectMimeType ────────────────────────────────────────────────────

test("detectMimeType identifies JPEG", () => {
  assert.equal(detectMimeType(fakeFile([0xff, 0xd8, 0xff, 0xe0])), "image/jpeg");
});

test("detectMimeType identifies PNG", () => {
  assert.equal(
    detectMimeType(fakeFile([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])),
    "image/png",
  );
});

test("detectMimeType identifies GIF", () => {
  assert.equal(detectMimeType(fakeFile([0x47, 0x49, 0x46, 0x38, 0x39, 0x61])), "image/gif");
});

test("detectMimeType identifies WebP (RIFF + WEBP)", () => {
  const buf = new Uint8Array(12);
  buf[0] = 0x52; buf[1] = 0x49; buf[2] = 0x46; buf[3] = 0x46;
  buf[8] = 0x57; buf[9] = 0x45; buf[10] = 0x42; buf[11] = 0x50;
  assert.equal(detectMimeType(buf), "image/webp");
});

test("detectMimeType identifies PDF", () => {
  assert.equal(detectMimeType(fakeFile([0x25, 0x50, 0x44, 0x46, 0x2d])), "application/pdf");
});

test("detectMimeType identifies MP4 (ftyp at offset 4)", () => {
  const buf = new Uint8Array(12);
  buf[4] = 0x66; buf[5] = 0x74; buf[6] = 0x79; buf[7] = 0x70;
  assert.equal(detectMimeType(buf), "video/mp4");
});

test("detectMimeType identifies WebM/Matroska", () => {
  assert.equal(detectMimeType(fakeFile([0x1a, 0x45, 0xdf, 0xa3])), "video/webm");
});

test("detectMimeType identifies OGG", () => {
  assert.equal(detectMimeType(fakeFile([0x4f, 0x67, 0x67, 0x53])), "audio/ogg");
});

test("detectMimeType identifies MP3 (ID3 tag)", () => {
  assert.equal(detectMimeType(fakeFile([0x49, 0x44, 0x33, 0x03])), "audio/mpeg");
});

test("detectMimeType identifies MP3 (frame sync FF FB)", () => {
  assert.equal(detectMimeType(fakeFile([0xff, 0xfb, 0x90, 0x00])), "audio/mpeg");
});

test("detectMimeType identifies ZIP (and Office docs which are zip-based)", () => {
  assert.equal(detectMimeType(fakeFile([0x50, 0x4b, 0x03, 0x04])), "application/zip");
});

test("detectMimeType identifies WAV (RIFF header)", () => {
  assert.equal(detectMimeType(fakeFile([0x52, 0x49, 0x46, 0x46])), "audio/wav");
});

test("detectMimeType identifies plain text", () => {
  const text = new TextEncoder().encode("Hello, world!");
  assert.equal(detectMimeType(text), "text/plain");
});

test("detectMimeType returns null for unknown binary", () => {
  assert.equal(detectMimeType(fakeFile([0xde, 0xad, 0xbe, 0xef])), null);
});

test("detectMimeType returns null for empty buffer", () => {
  assert.equal(detectMimeType(new Uint8Array(0)), null);
});

// ── validateAttachment ────────────────────────────────────────────────

test("validateAttachment accepts a valid JPEG", () => {
  const head = fakeFile([0xff, 0xd8, 0xff, 0xe0], 1024);
  const mime = validateAttachment(head, {
    declaredType: "image/jpeg",
    fileName: "photo.jpg",
    size: 1024,
  });
  assert.equal(mime, "image/jpeg");
});

test("validateAttachment accepts a valid PNG", () => {
  const head = fakeFile([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a], 2048);
  const mime = validateAttachment(head, {
    declaredType: "image/png",
    fileName: "screenshot.png",
    size: 2048,
  });
  assert.equal(mime, "image/png");
});

test("validateAttachment rejects file exceeding size limit", () => {
  assert.throws(
    () =>
      validateAttachment(fakeFile([0xff, 0xd8, 0xff], SANITIZE_MAX_BYTES + 1), {
        declaredType: "image/jpeg",
        fileName: "big.jpg",
        size: SANITIZE_MAX_BYTES + 1,
      }),
    AttachmentError,
  );
});

test("validateAttachment rejects empty file", () => {
  assert.throws(
    () =>
      validateAttachment(fakeFile([0xff, 0xd8, 0xff], 0), {
        declaredType: "image/jpeg",
        fileName: "empty.jpg",
        size: 0,
      }),
    AttachmentError,
  );
});

test("validateAttachment rejects disallowed extension", () => {
  assert.throws(
    () =>
      validateAttachment(fakeFile([0xff, 0xd8, 0xff, 0xe0], 1024), {
        declaredType: "image/jpeg",
        fileName: "malware.exe",
        size: 1024,
      }),
    AttachmentError,
  );
});

test("validateAttachment rejects file with unverified magic bytes", () => {
  assert.throws(
    () =>
      validateAttachment(fakeFile([0xde, 0xad, 0xbe, 0xef], 1024), {
        declaredType: "image/jpeg",
        fileName: "fake.jpg",
        size: 1024,
      }),
    AttachmentError,
  );
});

test("validateAttachment rejects MIME type mismatch (declared vs content)", () => {
  // File claims to be PNG but magic bytes are JPEG.
  assert.throws(
    () =>
      validateAttachment(fakeFile([0xff, 0xd8, 0xff, 0xe0], 1024), {
        declaredType: "image/png",
        fileName: "mismatch.png",
        size: 1024,
      }),
    AttachmentError,
  );
});

test("validateAttachment accepts JPEG with .jpg extension alias", () => {
  const mime = validateAttachment(fakeFile([0xff, 0xd8, 0xff, 0xe0], 1024), {
    declaredType: "image/jpeg",
    fileName: "photo.jpg", // .jpg, not .jpeg
    size: 1024,
  });
  assert.equal(mime, "image/jpeg");
});

test("validateAttachment accepts file declared as octet-stream (generic)", () => {
  // Browsers often report octet-stream for unusual types.
  const mime = validateAttachment(fakeFile([0xff, 0xd8, 0xff, 0xe0], 1024), {
    declaredType: "application/octet-stream",
    fileName: "image.jpg", // valid extension, generic declared type
    size: 1024,
  });
  assert.equal(mime, "image/jpeg");
});

test("validateAttachment accepts Office docs (zip-based)", () => {
  // DOCX/XLSX/PPTX are ZIP files. detectMimeType returns "application/zip".
  // The declared type is specific but both are in the allowlist, and
  // the alias map accepts the Office MIME types for zip-detected files.
  const mime = validateAttachment(fakeFile([0x50, 0x4b, 0x03, 0x04], 4096), {
    declaredType: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
    fileName: "document.docx",
    size: 4096,
  });
  assert.equal(mime, "application/zip");
});

// ── Allowlist coverage ────────────────────────────────────────────────

test("ALLOWED_MIME_TYPES includes octet-stream for encrypted uploads", () => {
  assert.ok(ALLOWED_MIME_TYPES.has("application/octet-stream"));
});

test("ALLOWED_MIME_TYPES includes common image types", () => {
  for (const t of ["image/jpeg", "image/png", "image/gif", "image/webp"]) {
    assert.ok(ALLOWED_MIME_TYPES.has(t), `${t} should be allowed`);
  }
});

test("ALLOWED_MIME_TYPES does not include dangerous types", () => {
  for (const t of [
    "application/x-executable",
    "application/x-msdos-program",
    "text/html",
    "application/javascript",
    "image/svg+xml",
  ]) {
    assert.ok(!ALLOWED_MIME_TYPES.has(t), `${t} should NOT be allowed`);
  }
});

test("ALLOWED_EXTENSIONS does not include executable extensions", () => {
  for (const ext of ["exe", "bat", "cmd", "sh", "js", "html", "svg"]) {
    assert.ok(!ALLOWED_EXTENSIONS.has(ext), `.${ext} should NOT be allowed`);
  }
});

// ── SVG rejection (important: SVG can carry scripts) ──────────────────

test("SVG files are rejected (XSS vector)", () => {
  // SVG starts with "<svg" or "<?xml" — plain text detection.
  const svg = new TextEncoder().encode("<svg xmlns=\"http://www.w3.org/2000/svg\">");
  // detectMimeType will return "text/plain" for this, which IS in the
  // allowlist. But the .svg extension is NOT in ALLOWED_EXTENSIONS.
  assert.throws(
    () =>
      validateAttachment(svg, {
        declaredType: "image/svg+xml",
        fileName: "malicious.svg",
        size: svg.length,
      }),
    AttachmentError,
  );
});
