/**
 * Authentic Windows 98 / MSN Messenger-era toolbar icons.
 *
 * Each icon is hand-crafted pixel art on a 16×16 grid using the classic
 * Windows 16-color palette with proper bevels (light top-left edges,
 * dark bottom-right shadows). This matches the visual language of
 * MSN Messenger 6/7 toolbars.
 *
 * shape-rendering="crispEdges" ensures pixels render sharp at any scale.
 */

interface PixelIconProps {
  name: "smile" | "attach" | "camera" | "mic" | "send";
  size?: number;
}

type Rect = [number, number, number, number, string];

const K = "#000000";
const W = "#FFFFFF";
const S = "#C0C0C0"; // silver (button face)
const G = "#808080"; // gray (shadow)
const D = "#404040"; // dark
const Y = "#FFFF00"; // yellow
const YO = "#FFD000"; // yellow-orange (face shadow)
const N = "#000080"; // navy
const B = "#0066CC"; // blue
const LB = "#3D9BFF"; // light blue
const R = "#CC0000"; // red
const GN = "#008000"; // green
const BR = "#806040"; // brown
const SK = "#FFCC99"; // skin

const ICONS: Record<string, Rect[]> = {
  /* Classic yellow smiley — the MSN emoticon button */
  smile: [
    // Bottom shadow ring
    [4, 1, 8, 1, YO],
    [3, 2, 1, 1, YO],
    [11, 2, 1, 1, YO],
    [2, 3, 1, 10, YO],
    [13, 3, 1, 10, YO],
    [3, 13, 1, 1, YO],
    [11, 13, 1, 1, YO],
    [4, 14, 8, 1, YO],
    // Black outline
    [4, 0, 8, 1, K],
    [3, 1, 1, 1, K],
    [11, 1, 1, 1, K],
    [2, 2, 1, 11, K],
    [13, 2, 1, 11, K],
    [3, 13, 1, 1, K],
    [11, 13, 1, 1, K],
    [4, 14, 8, 1, K],
    // Yellow fill
    [4, 1, 8, 1, Y],
    [3, 2, 8, 1, Y],
    [12, 2, 1, 1, Y],
    [3, 3, 10, 10, Y],
    [3, 12, 8, 1, Y],
    [12, 3, 1, 9, Y],
    // Eyes (black)
    [5, 5, 2, 3, K],
    [9, 5, 2, 3, K],
    // Eye highlights
    [5, 5, 1, 1, W],
    [9, 5, 1, 1, W],
    // Smile (black)
    [4, 9, 1, 1, K],
    [5, 10, 6, 1, K],
    [11, 9, 1, 1, K],
    // Smile fill
    [5, 9, 6, 1, K],
  ],

  /* Metallic paperclip — the Attach button */
  attach: [
    // Outer shape — silver paperclip with bevel
    // Top bar
    [4, 3, 8, 1, K],
    [4, 4, 8, 1, W],
    [4, 5, 8, 1, S],
    // Left vertical (outer)
    [4, 3, 1, 9, K],
    [5, 4, 1, 8, W],
    [5, 5, 1, 7, S],
    // Right vertical (outer)
    [11, 3, 1, 9, K],
    [10, 4, 1, 8, G],
    [10, 5, 1, 7, S],
    // Bottom bar
    [4, 11, 8, 1, K],
    [5, 11, 7, 1, G],
    [4, 12, 8, 1, K],
    // Inner loop — left
    [6, 5, 1, 5, K],
    [7, 5, 1, 5, W],
    // Inner loop — top
    [6, 5, 4, 1, K],
    [7, 6, 3, 1, W],
    // Inner loop — right
    [9, 5, 1, 5, K],
    [8, 6, 1, 4, G],
    // Inner loop — bottom
    [6, 10, 4, 1, K],
    [7, 10, 3, 1, G],
    // Inner gap (transparent — just outline)
  ],

  /* Camera — the Snap button */
  camera: [
    // Viewfinder bump (top)
    [5, 2, 6, 1, K],
    [5, 3, 6, 1, D],
    // Flash (small light)
    [11, 2, 1, 1, Y],
    // Body outline
    [1, 4, 14, 1, K],
    [1, 5, 1, 8, K],
    [14, 5, 1, 8, K],
    [1, 13, 14, 1, K],
    // Body fill (dark gray)
    [2, 5, 12, 1, G],
    [2, 6, 12, 7, D],
    [2, 13, 12, 1, K],
    // Top highlight
    [2, 5, 12, 1, S],
    // Lens ring (black)
    [6, 6, 4, 1, K],
    [5, 7, 1, 4, K],
    [10, 7, 1, 4, K],
    [6, 11, 4, 1, K],
    // Lens glass (navy)
    [6, 7, 4, 4, N],
    // Lens reflection (light blue)
    [6, 7, 2, 2, LB],
    [7, 7, 1, 1, W],
    // Shutter button (red dot)
    [12, 6, 1, 1, R],
  ],

  /* Microphone — the Voice button */
  mic: [
    // Mic head (capsule) — outline
    [5, 1, 6, 1, K],
    [4, 2, 1, 5, K],
    [11, 2, 1, 5, K],
    [5, 7, 6, 1, K],
    // Mic head fill (silver)
    [5, 2, 6, 1, S],
    [5, 3, 6, 4, W],
    // Grille lines
    [6, 3, 1, 4, G],
    [8, 3, 1, 4, G],
    [10, 3, 1, 4, G],
    // Mic head shadow
    [10, 3, 1, 4, G],
    // Stand (vertical bar)
    [7, 7, 2, 1, K],
    [7, 8, 2, 5, K],
    // Base
    [4, 12, 8, 1, K],
    [4, 13, 8, 1, K],
    [5, 12, 6, 1, S],
    // Side supports (curve suggestion)
    [3, 5, 1, 1, G],
    [3, 6, 1, 1, K],
    [12, 5, 1, 1, G],
    [12, 6, 1, 1, K],
  ],

  /* Envelope with arrow — the Send button */
  send: [
    // Envelope outline
    [1, 3, 14, 1, K],
    [1, 4, 1, 9, K],
    [14, 4, 1, 9, K],
    [1, 13, 14, 1, K],
    // Envelope body (white)
    [2, 4, 12, 9, W],
    // Flap lines (the V shape)
    [2, 4, 6, 4, S],
    [8, 4, 6, 4, S],
    [2, 4, 1, 4, G],
    [2, 8, 6, 1, G],
    [8, 4, 1, 4, G],
    [8, 8, 6, 1, G],
    [7, 4, 1, 4, S],
    [2, 8, 6, 1, S],
    [8, 8, 6, 1, S],
    // Blue arrow (pointing right, centered)
    // Arrow shaft
    [3, 8, 5, 1, B],
    // Arrow head (triangle pointing right)
    [8, 7, 1, 3, B],
    [9, 6, 1, 5, B],
    [10, 5, 1, 7, B],
  ],
};

export function PixelIcon({ name, size = 16 }: PixelIconProps) {
  const rects = ICONS[name];
  if (!rects) return null;
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 16 16"
      shapeRendering="crispEdges"
      style={{ display: "block", imageRendering: "pixelated" }}
      aria-hidden="true"
    >
      {rects.map(([x, y, w, h, fill], i) => (
        <rect key={i} x={x} y={y} width={w} height={h} fill={fill} />
      ))}
    </svg>
  );
}
