// PixelIcon renders Pixel Icon Library SVGs inline. No React state needed.

/**
 * H14: Renders a Pixel Icon Library SVG inline with fill: currentColor.
 * The SVGs live in src/assets/pixel-icons/ (CC BY 4.0, HackerNoon).
 * Use 24px or 48px only — every "pixel" is 1 unit of a 24 grid.
 *
 * If the SVG fails to load, falls back to the provided text/emoji.
 */

// Vite ?raw imports — the SVG file contents as a string.
import emojiSvg from "@/assets/pixel-icons/emoji.svg?raw";
import attachSvg from "@/assets/pixel-icons/attach.svg?raw";
import cameraSvg from "@/assets/pixel-icons/camera.svg?raw";
import recordSvg from "@/assets/pixel-icons/record.svg?raw";
import sendSvg from "@/assets/pixel-icons/send.svg?raw";
import announceSvg from "@/assets/pixel-icons/announce.svg?raw";
import lockSvg from "@/assets/pixel-icons/lock.svg?raw";
import eyeSvg from "@/assets/pixel-icons/eye.svg?raw";
import eyeCrossSvg from "@/assets/pixel-icons/eye-cross.svg?raw";
import checkSvg from "@/assets/pixel-icons/check.svg?raw";
import exclamationSvg from "@/assets/pixel-icons/exclamation-triangle.svg?raw";
import angleDownSvg from "@/assets/pixel-icons/angle-down.svg?raw";
import usersSvg from "@/assets/pixel-icons/users.svg?raw";

const ICONS: Record<string, string> = {
  emoji: emojiSvg,
  attach: attachSvg,
  camera: cameraSvg,
  record: recordSvg,
  send: sendSvg,
  announce: announceSvg,
  lock: lockSvg,
  eye: eyeSvg,
  "eye-cross": eyeCrossSvg,
  check: checkSvg,
  "exclamation-triangle": exclamationSvg,
  "angle-down": angleDownSvg,
  users: usersSvg,
};

interface PixelIconProps {
  name: string;
  size?: number;
  alt?: string;
  className?: string;
  fallback?: string;
}

export function PixelIcon({ name, size = 18, alt = "", className = "", fallback }: PixelIconProps) {
  const svg = ICONS[name];

  // I10: The emoji fallback only shows for an unknown icon name (!svg).
  // The old onError handler on the span never fired.
  if (!svg) {
    if (fallback) {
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
    return null;
  }

  return (
    <span
      className={`pixel-icon ${className}`}
      role="img"
      aria-label={alt}
      style={{
        display: "inline-flex",
        width: size,
        height: size,
        color: "currentColor",
      }}
      dangerouslySetInnerHTML={{ __html: svg }}
      /* I10: onError on a span never fires. The emoji fallback above only
         shows for an unknown icon name (!svg), not for a render error. */
    />
  );
}
