/**
 * Unified emoticon rendering component.
 *
 * SIZING: All emoticons render at a consistent HEIGHT. Width is auto —
 * the browser preserves the aspect ratio naturally. A 19×19 smiley and
 * a 95×18 wide scene both render at 30px tall, so neither looks smaller.
 * Wide emoticons simply extend wider, taking up more horizontal space.
 *
 * This matches MSN Messenger: wide multi-character scenes had the same
 * vertical presence as single smileys but were wider.
 *
 * No maxWidth cap — squeezing width would require reducing height to
 * preserve aspect ratio, which makes the artwork tiny again.
 * The flex-wrap grid handles layout without overlap.
 */

import { useState, useEffect } from "react";
import { msnEmoticon, msnImageUrl } from "@/lib/msnEmoticonLookup";

interface EmoticonImgProps {
  id: number;
  /** Display height in pixels (width is auto). */
  size?: number;
  alt?: string;
  className?: string;
  lazy?: boolean;
  title?: string;
}

export function EmoticonImg({
  id,
  size = 30,
  alt = "",
  className = "",
  lazy = true,
  title,
}: EmoticonImgProps) {
  const [url, setUrl] = useState<string | null>(null);
  const [animated, setAnimated] = useState(false);

  useEffect(() => {
    let active = true;
    Promise.all([msnImageUrl(id), msnEmoticon(id)]).then(([u, meta]) => {
      if (!active) return;
      setUrl(u);
      setAnimated(meta?.animated ?? false);
    });
    return () => {
      active = false;
    };
  }, [id]);

  if (!url) return null;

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
      }}
      onError={(e) => {
        (e.currentTarget as HTMLImageElement).style.visibility = "hidden";
      }}
    />
  );
}

/**
 * Inline emoticon for message text — 19px tall, width auto.
 * Matches MSN Messenger inline rendering.
 */
export function InlineEmoticon({ id, alt = "" }: { id: number; alt?: string }) {
  const [url, setUrl] = useState<string | null>(null);
  const [animated, setAnimated] = useState(false);

  useEffect(() => {
    let active = true;
    Promise.all([msnImageUrl(id), msnEmoticon(id)]).then(([u, meta]) => {
      if (!active) return;
      setUrl(u);
      setAnimated(meta?.animated ?? false);
    });
    return () => {
      active = false;
    };
  }, [id]);

  if (!url) return null;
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
