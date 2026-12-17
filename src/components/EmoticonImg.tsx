/**
 * Unified emoticon rendering component.
 *
 * Used everywhere emoticons appear: the picker grid, the message composer
 * preview, sent messages, and chat history.
 *
 * SIZING STRATEGY — height-based, not box-based:
 * All emoticons are scaled to the same DISPLAY HEIGHT. Width is auto
 * (preserves aspect ratio). This ensures consistent visual weight:
 * a 19×19 smiley and a 95×18 wide scene both appear at the same height,
 * so neither looks "smaller" than the other.
 *
 * This matches how MSN Messenger actually rendered emoticons — wide
 * multi-character scenes took up more horizontal space but had the same
 * vertical presence as single smileys.
 *
 * - width: auto, height: fixed → browser preserves aspect ratio naturally
 * - Pixel art uses image-rendering: pixelated for crisp upscaling
 * - Animated GIFs preserve all frames, timing, and looping
 */

import { msnEmoticon, msnImageUrl } from "@/lib/msnEmoticons";

interface EmoticonImgProps {
  /** 1-based emoticon ID (matches :msnN: token). */
  id: number;
  /** Target display HEIGHT in pixels (width is auto, preserves aspect ratio). */
  size?: number;
  /** Maximum width cap (prevents extremely wide emoticons from dominating). */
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
  size = 30,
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

  return (
    <img
      src={url}
      alt={alt}
      title={title}
      loading={lazy ? "lazy" : "eager"}
      decoding="async"
      className={`win-emo-img ${animated ? "win-emo-anim" : ""} ${className}`}
      style={{
        height: size,
        width: "auto",
        maxWidth,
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
  return (
    <img
      src={url}
      alt={alt}
      decoding="async"
      loading="lazy"
      className={`win-emoticon ${animated ? "win-emo-anim" : ""}`}
      onError={(e) => {
        (e.currentTarget as HTMLImageElement).style.display = "none";
      }}
    />
  );
}
