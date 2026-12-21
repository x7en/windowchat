/**
 * Toolbar icon component.
 *
 * Renders the user-provided Noun Project line-art icons (black on transparent)
 * at a consistent size for the chat toolbar buttons. The icons live in
 * /public/icons/ as processed PNGs (content-cropped, square-padded).
 *
 * For icons without a provided PNG (send, announce), falls back to inline SVG.
 */

interface ToolbarIconProps {
  /** Icon file name in /icons/ (e.g. "emoji.png", "announce.svg") */
  name: string;
  /** Display size in pixels. */
  size?: number;
  alt?: string;
  className?: string;
}

export function ToolbarIcon({ name, size = 18, alt = "", className = "" }: ToolbarIconProps) {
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
      onError={(e) => {
        (e.currentTarget as HTMLImageElement).style.visibility = "hidden";
      }}
    />
  );
}
