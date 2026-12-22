/**
 * Attachment sanitization: EXIF/metadata stripping and file-type validation.
 *
 * When a user sends a photo or video, the raw file often carries metadata
 * that leaks privacy-sensitive information — GPS coordinates, device model,
 * timestamps, software versions, even thumbnail previews. This module strips
 * that metadata before the file is encrypted and uploaded.
 *
 * Images: re-encoded through a <canvas>, which discards ALL metadata (EXIF,
 *   GPS, IPTC, XMP, ICC profiles, thumbnail previews). The output is a clean
 *   JPEG/WebP with only the pixel data.
 *
 * Video: re-muxed through a <video> → <canvas> → MediaRecorder pipeline that
 *   produces a clean WebM with no source metadata. Falls back to the original
 *   blob if the browser cannot transcode (the encryption layer still protects
 *   the bytes, just not the embedded metadata).
 *
 * File-type validation: every file is checked against a magic-byte signature
 *   so a renamed .txt → .jpg is rejected before it touches storage.
 */

// ── Allowed MIME types (whitelist) ────────────────────────────────────

export const ALLOWED_MIME_TYPES = new Set<string>([
  // Images
  "image/jpeg",
  "image/png",
  "image/gif",
  "image/webp",
  // Video
  "video/mp4",
  "video/webm",
  "video/quicktime",
  // Audio
  "audio/webm",
  "audio/ogg",
  "audio/mpeg",
  "audio/mp4",
  "audio/wav",
  "audio/x-wav",
  // Documents
  "application/pdf",
  "text/plain",
  "application/zip",
  // Office (browsers often report these as octet-stream)
  "application/octet-stream",
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  "application/vnd.openxmlformats-officedocument.presentationml.presentation",
]);

export const ALLOWED_EXTENSIONS = new Set<string>([
  "jpg",
  "jpeg",
  "png",
  "gif",
  "webp",
  "mp4",
  "webm",
  "mov",
  "webm",
  "ogg",
  "mp3",
  "wav",
  "m4a",
  "pdf",
  "txt",
  "zip",
  "doc",
  "docx",
  "xls",
  "xlsx",
  "ppt",
  "pptx",
]);

/** Maximum file size (kept in sync with the storage bucket limit). */
export const SANITIZE_MAX_BYTES = 10 * 1024 * 1024;

// ── Magic-byte signatures ─────────────────────────────────────────────

interface Signature {
  mime: string;
  /** Byte offsets and expected values. */
  bytes: { offset: number; values: number[] }[];
}

const SIGNATURES: Signature[] = [
  // JPEG — FF D8 FF
  { mime: "image/jpeg", bytes: [{ offset: 0, values: [0xff, 0xd8, 0xff] }] },
  // PNG — 89 50 4E 47 0D 0A 1A 0A
  {
    mime: "image/png",
    bytes: [{ offset: 0, values: [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a] }],
  },
  // GIF — 47 49 46 38 (GIF8)
  { mime: "image/gif", bytes: [{ offset: 0, values: [0x47, 0x49, 0x46, 0x38] }] },
  // WebP — RIFF....WEBP
  {
    mime: "image/webp",
    bytes: [
      { offset: 0, values: [0x52, 0x49, 0x46, 0x46] },
      { offset: 8, values: [0x57, 0x45, 0x42, 0x50] },
    ],
  },
  // PDF — %PDF
  { mime: "application/pdf", bytes: [{ offset: 0, values: [0x25, 0x50, 0x44, 0x46] }] },
  // MP4/M4A — ftyp at offset 4
  { mime: "video/mp4", bytes: [{ offset: 4, values: [0x66, 0x74, 0x79, 0x70] }] },
  // WebM/Matroska — 1A 45 DF A3
  { mime: "video/webm", bytes: [{ offset: 0, values: [0x1a, 0x45, 0xdf, 0xa3] }] },
  // OGG — OggS
  { mime: "audio/ogg", bytes: [{ offset: 0, values: [0x4f, 0x67, 0x67, 0x53] }] },
  // MP3 — ID3 or FF FB
  {
    mime: "audio/mpeg",
    bytes: [{ offset: 0, values: [0x49, 0x44, 0x33] }],
  },
  // RIFF (WAV) — same RIFF header as WebP but different format tag
  { mime: "audio/wav", bytes: [{ offset: 0, values: [0x52, 0x49, 0x46, 0x46] }] },
  // ZIP — PK\x03\x04 (also covers DOCX/XLSX/PPTX which are zip-based)
  { mime: "application/zip", bytes: [{ offset: 0, values: [0x50, 0x4b, 0x03, 0x04] }] },
];

function matchesSignature(buf: Uint8Array, sig: Signature): boolean {
  return sig.bytes.every(({ offset, values }) => values.every((v, i) => buf[offset + i] === v));
}

/**
 * Inspects the first bytes of a file to determine its true type.
 * Returns the detected MIME type, or null if no known signature matches.
 */
export function detectMimeType(buf: Uint8Array): string | null {
  // Special case: MP3 can start with ID3 or with a frame sync (FF FB / FF F3 / FF F2)
  if (buf[0] === 0xff && (buf[1] & 0xe0) === 0xe0) {
    return "audio/mpeg";
  }
  for (const sig of SIGNATURES) {
    if (matchesSignature(buf, sig)) return sig.mime;
  }
  // Plain text — no binary signature, mostly printable ASCII/UTF-8
  if (
    buf.length > 0 &&
    buf.every((b) => b === 0x09 || b === 0x0a || b === 0x0d || (b >= 0x20 && b <= 0x7e))
  ) {
    return "text/plain";
  }
  return null;
}

// ── Validation ────────────────────────────────────────────────────────

export class AttachmentError extends Error {}

export interface SanitizeOptions {
  /** MIME type reported by the File object (may be spoofed). */
  declaredType: string;
  /** Original file name. */
  fileName: string;
  /** File size in bytes. */
  size: number;
}

/**
 * Pre-flight validation: checks file size, extension, and that the magic
 * bytes match a known, allowed type. Throws AttachmentError on rejection.
 */
export function validateAttachment(head: Uint8Array, opts: SanitizeOptions): string {
  if (opts.size > SANITIZE_MAX_BYTES) {
    throw new AttachmentError(
      `File is too large (${(opts.size / 1024 / 1024).toFixed(1)} MB). Maximum is 10 MB.`,
    );
  }
  if (opts.size === 0) {
    throw new AttachmentError("File is empty.");
  }

  const ext = /(?:\.([a-zA-Z0-9]+))?$/.exec(opts.fileName)?.[1]?.toLowerCase() ?? "";
  if (ext && !ALLOWED_EXTENSIONS.has(ext)) {
    throw new AttachmentError(
      `File type ".${ext}" is not allowed. Allowed: images, video, audio, PDF, text, ZIP, and Office documents.`,
    );
  }

  const detected = detectMimeType(head);
  if (!detected) {
    throw new AttachmentError(
      "File type could not be verified. The file may be corrupted or an unsupported type.",
    );
  }

  // Map detected type to an allowed category.
  // Office docs (docx/xlsx/pptx) are ZIP-based, so detectMimeType returns
  // "application/zip" for them — that's fine, it's in the allowlist.
  if (!ALLOWED_MIME_TYPES.has(detected)) {
    throw new AttachmentError(`File type "${detected}" is not allowed.`);
  }

  // Cross-check: if the declared type is specific and disagrees with the
  // detected type in a meaningful way, reject. We allow octet-stream as a
  // generic fallback (browsers use it for unfamiliar types).
  // Strip codec parameters (e.g. "audio/webm;codecs=opus" → "audio/webm")
  // because MediaRecorder.mimeType includes them but detectMimeType doesn't.
  const declared = opts.declaredType.toLowerCase().split(";")[0].trim();
  if (declared && declared !== "application/octet-stream" && declared !== detected) {
    // Allow JPEG/JPG aliasing and WAV/WebP RIFF overlap.
    const aliases: Record<string, string[]> = {
      "image/jpeg": ["image/jpg"],
      "audio/wav": ["audio/x-wav", "audio/wave"],
      "audio/mpeg": ["audio/mp3"],
      "video/mp4": ["audio/mp4", "video/quicktime"],
      // Chrome's MediaRecorder produces "video/webm" even for audio-only
      // recordings. Allow the declared "audio/webm" to match detected
      // "video/webm" content.
      "video/webm": ["audio/webm"],
      // Office docs are ZIP-based — detectMimeType returns "application/zip"
      // for them. The declared type is specific but valid.
      "application/zip": [
        "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
        "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        "application/vnd.openxmlformats-officedocument.presentationml.presentation",
      ],
    };
    const accepted = aliases[detected] ?? [];
    if (!accepted.includes(declared)) {
      throw new AttachmentError(
        `File type mismatch: declared "${declared}" but content is "${detected}".`,
      );
    }
  }

  return detected;
}

// ── GIF metadata stripping (binary parser) ────────────────────────────

/**
 * Strips metadata from a GIF while preserving animation.
 *
 * GIFs can carry metadata in Comment Extensions (0xFE) and Application
 * Extensions (0xFF — includes XMP data, and also the NETSCAPE2.0 looping
 * extension). This parser walks the block structure and:
 *
 *   - KEEPS: Image Descriptors (0x2C), Graphics Control Extensions (0xF9,
 *     needed for frame timing/animation), and the NETSCAPE2.0 looping
 *     Application Extension (so animated GIFs still loop).
 *   - STRIPS: Comment Extensions (0xFE), Plain Text Extensions (0x01),
 *     and non-NETSCAPE Application Extensions (XMP, etc.).
 *
 * The output is a valid GIF that animates identically but has no metadata.
 */
export function stripGifMetadata(buf: Uint8Array): Uint8Array {
  // Must start with GIF87a or GIF89a
  if (buf.length < 13 || buf[0] !== 0x47 || buf[1] !== 0x49 || buf[2] !== 0x46) {
    throw new Error("Not a GIF");
  }

  const out: number[] = [];

  // Copy header (6 bytes) + Logical Screen Descriptor (7 bytes)
  for (let i = 0; i < 13; i++) out.push(buf[i]);

  // Global Color Table — present when bit 7 of packed field (byte 10) is set
  const packed = buf[10];
  const gctFlag = (packed & 0x80) !== 0;
  const gctSize = gctFlag ? 3 * (1 << ((packed & 0x07) + 1)) : 0;

  let pos = 13;
  if (gctFlag) {
    for (let i = 0; i < gctSize; i++) out.push(buf[pos + i]);
    pos += gctSize;
  }

  // Walk remaining blocks
  while (pos < buf.length) {
    const introducer = buf[pos];

    if (introducer === 0x3b) {
      // Trailer — end of GIF
      out.push(0x3b);
      break;
    }

    if (introducer === 0x2c) {
      // Image Descriptor — copy verbatim (10 bytes)
      const blockEnd = copyBlock(buf, pos, out);
      pos = blockEnd;
    } else if (introducer === 0x21) {
      // Extension — check the label
      const label = buf[pos + 1];

      if (label === 0xf9) {
        // Graphics Control Extension — KEEP (animation frame timing)
        const blockEnd = copyBlock(buf, pos, out);
        pos = blockEnd;
      } else if (label === 0xff) {
        // Application Extension — keep only NETSCAPE2.0 (loop control)
        const isNetscape =
          buf[pos + 3] === 0x4e &&
          buf[pos + 4] === 0x45 &&
          buf[pos + 5] === 0x54 &&
          buf[pos + 6] === 0x53 &&
          buf[pos + 7] === 0x43 &&
          buf[pos + 8] === 0x41 &&
          buf[pos + 9] === 0x50 &&
          buf[pos + 10] === 0x45 &&
          buf[pos + 11] === 0x32 &&
          buf[pos + 12] === 0x2e &&
          buf[pos + 13] === 0x30;

        if (isNetscape) {
          const blockEnd = copyBlock(buf, pos, out);
          pos = blockEnd;
        } else {
          // Strip: skip the entire extension
          pos = skipExtension(buf, pos);
        }
      } else {
        // Comment (0xFE) or Plain Text (0x01) — STRIP
        pos = skipExtension(buf, pos);
      }
    } else {
      // Unknown byte — copy it (shouldn't normally happen in valid GIFs)
      out.push(introducer);
      pos++;
    }
  }

  return new Uint8Array(out);
}

/** Copy a full block (image descriptor + data, or extension + sub-blocks) verbatim. */
function copyBlock(buf: Uint8Array, pos: number, out: number[]): number {
  const introducer = buf[pos];
  out.push(introducer);
  pos++;

  if (introducer === 0x21) {
    // Extension: copy label
    out.push(buf[pos]);
    pos++;
  } else if (introducer === 0x2c) {
    // Image Descriptor: copy 9 more bytes (total 10)
    for (let i = 0; i < 9; i++) {
      out.push(buf[pos + i]);
    }
    pos += 9;

    // Local Color Table?
    const lctPacked = buf[pos - 1];
    if ((lctPacked & 0x80) !== 0) {
      const lctSize = 3 * (1 << ((lctPacked & 0x07) + 1));
      for (let i = 0; i < lctSize; i++) out.push(buf[pos + i]);
      pos += lctSize;
    }

    // LZW Minimum Code Size (1 byte)
    out.push(buf[pos]);
    pos++;
  }

  // Copy sub-blocks until terminator (0x00)
  while (pos < buf.length) {
    const blockSize = buf[pos];
    out.push(blockSize);
    pos++;
    if (blockSize === 0) break;
    for (let i = 0; i < blockSize; i++) {
      out.push(buf[pos + i]);
    }
    pos += blockSize;
  }

  return pos;
}

/** Skip an entire extension block without copying it. Returns the new position. */
function skipExtension(buf: Uint8Array, pos: number): number {
  // Skip introducer (0x21) + label (1 byte)
  pos += 2;
  // Skip sub-blocks until terminator (0x00)
  while (pos < buf.length) {
    const blockSize = buf[pos];
    pos++;
    if (blockSize === 0) break;
    pos += blockSize;
  }
  return pos;
}

// ── EXIF / metadata stripping ─────────────────────────────────────────

/**
 * Strips ALL metadata from an image by re-encoding it through a canvas.
 * Only the pixel data survives — no EXIF, GPS, IPTC, XMP, ICC, or thumbnails.
 *
 * Returns the cleaned blob and the MIME type to use for upload.
 */
export async function stripImageMetadata(
  blob: Blob,
  detectedMime: string,
): Promise<{ blob: Blob; mimeType: string }> {
  // GIF: re-encoding through canvas loses animation frames. Instead, parse
  // the binary and strip comment + application extensions (which can carry
  // XMP metadata and arbitrary text) while preserving animation + frames.
  if (detectedMime === "image/gif") {
    try {
      const stripped = stripGifMetadata(new Uint8Array(await blob.arrayBuffer()));
      return {
        blob: new Blob([stripped as BlobPart], { type: "image/gif" }),
        mimeType: "image/gif",
      };
    } catch {
      // If the parser hits a malformed GIF, fall back to canvas re-encode
      // (static first frame, all metadata gone).
      const { blob: fb, mimeType } = await stripImageViaCanvas(blob, "image/png");
      return { blob: fb, mimeType };
    }
  }

  return stripImageViaCanvas(blob, detectedMime);
}

/** Canvas-based re-encoder shared by JPEG/PNG/WebP (and GIF fallback). */
async function stripImageViaCanvas(
  blob: Blob,
  detectedMime: string,
): Promise<{ blob: Blob; mimeType: string }> {
  // PNG: canvas.toBlob("image/png") preserves transparency and strips metadata.
  // JPEG/WebP: re-encode as JPEG for consistency and smaller size.
  const outputType = detectedMime === "image/png" ? "image/png" : "image/jpeg";
  const quality = 0.92; // High quality — visually lossless for most photos.

  const bitmap = await createImageBitmap(blob);
  const canvas = document.createElement("canvas");
  canvas.width = bitmap.width;
  canvas.height = bitmap.height;
  const ctx = canvas.getContext("2d");
  if (!ctx) {
    // Canvas not available (very old browser) — fall back to original.
    bitmap.close?.();
    return { blob, mimeType: detectedMime };
  }
  ctx.drawImage(bitmap, 0, 0);
  bitmap.close?.();

  const stripped: Blob = await new Promise((resolve, reject) => {
    canvas.toBlob(
      (result) => {
        if (result) resolve(result);
        else reject(new AttachmentError("Could not process the image."));
      },
      outputType,
      quality,
    );
  });

  return { blob: stripped, mimeType: outputType };
}

/**
 * Strips metadata from a video by re-encoding through a canvas + MediaRecorder
 * pipeline. The output is a clean WebM with no source metadata.
 *
 * If the browser cannot transcode (unsupported codec, MediaRecorder unavailable,
 * or the video is too long), falls back to the original blob. The encryption
 * layer still protects the bytes — only the embedded metadata would survive.
 *
 * @param maxDurationSeconds Hard cap to prevent runaway processing.
 * P-9: Lowered from 300s to 120s to reduce wait time on phones.
 */
export async function stripVideoMetadata(
  blob: Blob,
  _detectedMime: string,
  maxDurationSeconds = 120,
): Promise<{ blob: Blob; mimeType: string }> {
  // Guard: MediaRecorder with canvas support is required.
  if (typeof MediaRecorder === "undefined") {
    return { blob, mimeType: blob.type || "video/mp4" };
  }

  const url = URL.createObjectURL(blob);
  const video = document.createElement("video");
  video.muted = true;
  video.playsInline = true;
  video.src = url;

  try {
    // Wait for metadata to load so we know dimensions.
    await new Promise<void>((resolve, reject) => {
      video.onloadedmetadata = () => resolve();
      video.onerror = () => reject(new Error("Could not read video metadata."));
    });

    // Refuse excessively long videos to avoid hanging the tab.
    if (video.duration > maxDurationSeconds) {
      URL.revokeObjectURL(url);
      return { blob, mimeType: blob.type || "video/mp4" };
    }

    const canvas = document.createElement("canvas");
    canvas.width = video.videoWidth || 640;
    canvas.height = video.videoHeight || 480;
    const ctx = canvas.getContext("2d");
    if (!ctx) {
      URL.revokeObjectURL(url);
      return { blob, mimeType: blob.type || "video/mp4" };
    }

    // Pick the best supported recording MIME type.
    const candidates = [
      "video/webm;codecs=vp9,opus",
      "video/webm;codecs=vp8,opus",
      "video/webm;codecs=vp9",
      "video/webm;codecs=vp8",
      "video/webm",
    ];
    let recordMime = "";
    for (const c of candidates) {
      if (MediaRecorder.isTypeSupported(c)) {
        recordMime = c;
        break;
      }
    }
    if (!recordMime) {
      URL.revokeObjectURL(url);
      return { blob, mimeType: blob.type || "video/mp4" };
    }

    const stream = canvas.captureStream(30);
    const chunks: Blob[] = [];
    const recorder = new MediaRecorder(stream, { mimeType: recordMime });
    recorder.ondataavailable = (e) => {
      if (e.data.size > 0) chunks.push(e.data);
    };

    const done = new Promise<Blob>((resolve) => {
      recorder.onstop = () => resolve(new Blob(chunks, { type: "video/webm" }));
    });

    recorder.start();
    video.play();

    // Draw frames at ~30fps until the video ends.
    const drawInterval = setInterval(() => {
      if (video.ended || video.paused) {
        clearInterval(drawInterval);
        return;
      }
      ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
    }, 1000 / 30);

    await new Promise<void>((resolve) => {
      video.onended = () => resolve();
    });

    clearInterval(drawInterval);
    // Give the recorder a moment to flush the last frame.
    await new Promise((r) => setTimeout(r, 100));
    recorder.stop();

    const result = await done;
    URL.revokeObjectURL(url);

    // If the re-encoded video is somehow larger or empty, fall back.
    if (result.size === 0 || result.size > blob.size * 2) {
      return { blob, mimeType: blob.type || "video/mp4" };
    }

    return { blob: result, mimeType: "video/webm" };
  } catch {
    URL.revokeObjectURL(url);
    return { blob, mimeType: blob.type || "video/mp4" };
  }
}

// ── Top-level sanitize function ───────────────────────────────────────

export interface SanitizedAttachment {
  blob: Blob;
  fileName: string;
  mimeType: string;
  mediaType: "image" | "video" | "audio" | "document";
  /** L-10: Present for document types that can carry metadata we can't strip. */
  warning?: string;
}

function mimeToMediaType(mime: string): "image" | "video" | "audio" | "document" {
  if (mime.startsWith("image/")) return "image";
  // Chrome's MediaRecorder produces "video/webm" for audio-only recordings.
  // Treat webm audio as audio, not video.
  if (mime === "video/webm" || mime.startsWith("video/webm;")) return "audio";
  if (mime.startsWith("video/")) return "video";
  if (mime.startsWith("audio/")) return "audio";
  return "document";
}

/**
 * Read the first N bytes of a blob for magic-byte detection.
 */
async function readHead(blob: Blob, bytes = 64): Promise<Uint8Array> {
  const slice = blob.slice(0, bytes);
  const buf = await slice.arrayBuffer();
  return new Uint8Array(buf);
}

/**
 * Full attachment sanitization pipeline:
 *   1. Validate file size, extension, and magic bytes.
 *   2. If image → strip all metadata via canvas re-encoding.
 *   3. If video → strip metadata via canvas + MediaRecorder re-encoding.
 *   4. Return the cleaned blob + correct MIME type + media type.
 *
 * Audio and document files pass through validation only (no metadata strip),
 * since audio metadata is minimal and documents need their content intact.
 */
export async function sanitizeAttachment(
  blob: Blob,
  fileName: string,
  declaredType: string,
): Promise<SanitizedAttachment> {
  const head = await readHead(blob);
  const detectedMime = validateAttachment(head, {
    declaredType,
    fileName,
    size: blob.size,
  });

  const mediaType = mimeToMediaType(detectedMime);

  if (mediaType === "image") {
    const { blob: stripped, mimeType } = await stripImageMetadata(blob, detectedMime);
    // Update the extension to match the output type.
    const ext = /(?:\.([a-zA-Z0-9]+))?$/.exec(fileName)?.[1]?.toLowerCase() ?? "";
    const newExt = mimeType === "image/png" ? "png" : mimeType === "image/gif" ? "gif" : "jpg";
    const outName =
      ext && ext !== newExt ? fileName.replace(/\.[a-zA-Z0-9]+$/, `.${newExt}`) : fileName;
    return { blob: stripped, fileName: outName, mimeType, mediaType };
  }

  if (mediaType === "video") {
    const { blob: stripped, mimeType } = await stripVideoMetadata(blob, detectedMime);
    // If we got a WebM back, update the extension.
    const ext = /(?:\.([a-zA-Z0-9]+))?$/.exec(fileName)?.[1]?.toLowerCase() ?? "";
    const outName =
      stripped.type === "video/webm" && ext !== "webm"
        ? fileName.replace(/\.[a-zA-Z0-9]+$/, ".webm")
        : fileName;
    return { blob: stripped, fileName: outName, mimeType, mediaType };
  }

  // Audio / document — validated but not re-encoded.
  // L-10: PDF and Office files can carry author names, edit history and
  // locations in their metadata. We can't strip it client-side without a
  // full PDF/Office parser, so we flag it in the warning field so the UI
  // can inform the user.
  const documentWarning =
    mediaType === "document" && detectedMime !== "text/plain" && detectedMime !== "application/zip"
      ? "This file type can contain metadata (author, edit history, location). The file will be uploaded as-is."
      : undefined;

  return { blob, fileName, mimeType: detectedMime, mediaType, warning: documentWarning };
}
