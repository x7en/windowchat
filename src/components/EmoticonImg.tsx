/**
 * Unified emoticon rendering component.
 *
 * Used everywhere emoticons appear: the picker grid, the message composer
 * preview, sent messages, and chat history.
 *
 * SIZING STRATEGY — aspect-ratio-preserving bounded box:
 * All emoticons are scaled to fit within a bounded area (maxW × maxH)
 * while preserving their original aspect ratio. This ensures:
 * - Consistent visual weight (no emoticon dominates or disappears)
 * - No distortion (aspect ratio always preserved)
 * - No overlap (every emoticon fits within its cell bounds)
 *
 * For a standard 19×19 smiley at maxH=30: renders at 30×30.
 * For a wide 95×18 scene at maxW=72,maxH=30: renders at 72×14
 *   (height reduced to fit width cap, aspect ratio preserved).
 *
 * This matches MSN Messenger behavior — wide scenes took more horizontal
 * space but had bounded size, and all emoticons had similar visual weight.
 */

import { msnEmoticon, msnImageUrl } from "@/lib/msnEmoticons";

interface EmoticonImgProps {
  /** 1-based emoticon ID (matches :msnN: token). */
  id: number;
  /** Maximum display height in pixels. */
  maxHeight?: number;
  /** Maximum display width in pixels (prevents wide emoticons from dominating). */
  maxWidth?: number;
  /** Alt text for accessibility. */
  alt?: string;
  /** Extra class names. */
  className?: string;
  /** Lazy-load the image (default true for grids, false for inline messages). */
  lazy?: boolean;
  /** Title tooltip. */
  title?: string;
}

export function EmoticonImg({
  id,
  maxHeight = 30,
  maxWidth = 72,
  alt = "",
  className = "",
  lazy = true,
  title,
}: EmoticonImgProps) {
  const url = msnImageUrl(id);
  if (!url) return null;

  const meta = msnEmoticon(id);
  const animated = meta?.animated ?? false;

  // Compute display dimensions that fit within (maxWidth, maxHeight)
  // while preserving aspect ratio.
  const origW = meta?.w ?? 19;
  const origH = meta?.h ?? 19;
  const ratio = origW / origH;

  let dispW = maxHeight * ratio; // scale to max height first
  let dispH = maxHeight;

  // If that exceeds max width, scale down to fit width
  if (dispW > maxWidth) {
    dispW = maxWidth;
    dispH = maxWidth / ratio;
  }

  // Round to integers for crisp rendering
  dispW = Math.round(dispW);
  dispH = Math.round(dispH);

  return (
    <img
      src={url}
      alt={alt}
      title={title}
      loading={lazy ? "lazy" : "eager"}
      decoding="async"
      className={`win-emo-img ${animated ? "win-emo-anim" : ""} ${className}`}
      style={{
        width: dispW,
        height: dispH,
      }}
      onError={(e) => {
        (e.currentTarget as HTMLImageElement).style.visibility = "hidden";
      }}
    />
  );
}

/**
 * Inline emoticon for message text. Sized to match the text line height
 * (~19px) so it flows naturally with surrounding text, same as MSN Messenger.
 * Wide emoticons extend wider inline, just as they did in MSN Messenger.
 */
export function InlineEmoticon({ id, alt = "" }: { id: number; alt?: string }) {
  const url = msnImageUrl(id);
  if (!url) return null;
  const meta = msnEmoticon(id);
  const animated = meta?.animated ?? false;

  // Inline: height-based scaling with generous width (messages can wrap)
  const origW = meta?.w ?? 19;
  const origH = meta?.h ?? 19;
  const ratio = origW / origH;
  const dispH = 19;
  const dispW = Math.round(dispH * ratio);

  return (
    <img
      src={url}
      alt={alt}
      decoding="async"
      loading="lazy"
      className={`win-emoticon ${animated ? "win-emo-anim" : ""}`}
      style={{ width: dispW, height: dispH }}
      onError={(e) => {
        (e.currentTarget as HTMLImageElement).style.display = "none";
      }}
    />
  );
}
