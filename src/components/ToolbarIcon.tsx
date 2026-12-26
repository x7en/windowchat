/**
 * Toolbar icon component.
 *
 * H14: Now uses Pixel Icon Library SVGs (CC BY 4.0, HackerNoon) rendered
 * inline with fill: currentColor. Falls back to emoji if the SVG is missing.
 */

import { PixelIcon } from "@/components/PixelIcon";

interface ToolbarIconProps {
  /** Pixel icon name (e.g. "emoji", "attach") or legacy PNG name (e.g. "emoji.png") */
  name: string;
  /** Display size in pixels. Use 24 or 48 for pixel icons. */
  size?: number;
  alt?: string;
  className?: string;
  /** Text/emoji shown if the icon fails to load. */
  fallback?: string;
}

// Map old PNG names to pixel icon names.
const PNG_TO_PIXEL: Record<string, string> = {
  "emoji.png": "emoji",
  "attach.png": "attach",
  "snapshot.png": "camera",
  "record.png": "record",
  "send.png": "send",
  "announce.svg": "announce",
};

export function ToolbarIcon({
  name,
  size = 18,
  alt = "",
  className = "",
  fallback,
}: ToolbarIconProps) {
  const pixelName = PNG_TO_PIXEL[name] ?? name.replace(/\.(png|svg)$/, "");
  return (
    <PixelIcon name={pixelName} size={size} alt={alt} className={className} fallback={fallback} />
  );
}
