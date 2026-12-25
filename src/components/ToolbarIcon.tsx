/**
 * Toolbar icon component.
 *
 * Renders the user-provided Noun Project line-art icons (black on transparent)
 * at a consistent size for the chat toolbar buttons. The icons live in
 * /public/icons/ as processed PNGs (content-cropped, square-padded).
 *
 * For icons without a provided PNG (send, announce), falls back to inline SVG.
 *
 * G14: If the icon image fails to load (missing file, 404, etc.), the
 * component now shows a text/emoji fallback instead of hiding entirely.
 * This keeps toolbar buttons usable even when icon assets are missing.
 */

import { useState } from "react";

interface ToolbarIconProps {
  /** Icon file name in /icons/ (e.g. "emoji.png", "announce.svg") */
  name: string;
  /** Display size in pixels. */
  size?: number;
  alt?: string;
  className?: string;
  /** G14: Text/emoji shown if the icon image fails to load. */
  fallback?: string;
}

export function ToolbarIcon({
  name,
  size = 18,
  alt = "",
  className = "",
  fallback,
}: ToolbarIconProps) {
  const [failed, setFailed] = useState(false);

  if (failed && fallback) {
    return (
      <span
        className={`win-toolbar-icon-fallback ${className}`}
        aria-label={alt}
        role="img"
        style={{
          display: "inline-flex",
          alignItems: "center",
          justifyContent: "center",
          width: size,
          height: size,
          fontSize: Math.floor(size * 0.7),
          lineHeight: 1,
        }}
      >
        {fallback}
      </span>
    );
  }

  return (
    <img
      src={`/icons/${name}`}
      alt={alt}
      width={size}
      height={size}
      decoding="async"
      className={`win-toolbar-icon ${className}`}
      style={{
        display: "block",
        imageRendering: "auto",
      }}
      onError={() => setFailed(true)}
    />
  );
}
