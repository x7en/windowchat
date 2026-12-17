/**
 * Unified emoticon rendering component.
 *
 * Used everywhere emoticons appear: the picker grid, the message composer
 * preview, sent messages, and chat history. Ensures consistent visual
 * sizing while preserving original aspect ratios and animation.
 *
 * - Uses object-fit: contain so artwork is never stretched or cropped.
 * - Pixel art uses image-rendering: pixelated for crisp upscaling.
 * - Animated GIFs render at their natural size within the display box.
 * - The display box is fixed; the artwork scales to fit inside it.
 */

import { msnEmoticon, msnImageUrl } from "@/lib/msnEmoticons";

interface EmoticonImgProps {
  /** 1-based emoticon ID (matches :msnN: token). */
  id: number;
  /** Target display size in pixels (the artwork fits inside this box). */
  size?: number;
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
  size = 32,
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
        width: size,
        height: size,
        maxWidth: size,
        maxHeight: size,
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
