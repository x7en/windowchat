/**
 * Retro pixel-art icons rendered as inline SVGs with shape-rendering="crispEdges".
 * Each icon is hand-crafted on a 16×16 grid to match the Windows 95/98
 * desktop aesthetic — the same visual language as the classic MSN Messenger
 * toolbar.
 */

interface PixelIconProps {
  name: "smile" | "attach" | "camera" | "mic" | "send";
  size?: number;
}

// Each icon is a list of pixel rectangles: [x, y, w, h, color]
// on a 16×16 grid. Colors approximate the Win95 16-color palette.
type Rect = [number, number, number, number, string];

const BLACK = "#000000";
const WHITE = "#FFFFFF";
const SILVER = "#C0C0C0";
const GRAY = "#808080";
const DARK_GRAY = "#404040";
const YELLOW = "#FFFF00";
const NAVY = "#000080";
const GREEN = "#008000";
const RED = "#FF0000";
const BROWN = "#805030";
const BLUE = "#0000FF";
const CYAN = "#00FFFF";

const ICONS: Record<string, Rect[]> = {
  // Classic yellow smiley face — the MSN Messenger emoticon icon
  smile: [
    // Black outline (top)
    [5, 1, 6, 1, BLACK],
    [3, 2, 2, 1, BLACK], [10, 2, 3, 1, BLACK],
    [2, 3, 1, 1, BLACK], [13, 3, 1, 1, BLACK],
    [1, 4, 1, 8, BLACK], [14, 4, 1, 8, BLACK],
    [2, 12, 1, 1, BLACK], [13, 12, 1, 1, BLACK],
    [3, 13, 2, 1, BLACK], [10, 13, 3, 1, BLACK],
    [5, 14, 6, 1, BLACK],
    // Yellow fill
    [5, 2, 5, 1, YELLOW], [3, 3, 10, 1, YELLOW],
    [2, 4, 12, 8, YELLOW],
    [3, 12, 10, 1, YELLOW], [5, 13, 5, 1, YELLOW],
    // Eyes
    [4, 6, 2, 2, BLACK],
    [10, 6, 2, 2, BLACK],
    // Eye highlights
    [4, 6, 1, 1, WHITE], [10, 6, 1, 1, WHITE],
    // Smile (curved mouth)
    [4, 9, 1, 1, BLACK],
    [5, 10, 6, 1, BLACK],
    [11, 9, 1, 1, BLACK],
  ],

  // Paperclip — silver/metallic, classic Office 97 style
  attach: [
    // Outer outline
    [5, 2, 1, 11, BLACK],
    [6, 2, 5, 1, BLACK],
    [11, 3, 1, 9, BLACK],
    [6, 12, 5, 1, BLACK],
    // Silver fill
    [6, 3, 1, 9, SILVER],
    [7, 3, 3, 1, SILVER],
    [7, 11, 3, 1, SILVER],
    // Inner loop outline
    [7, 4, 1, 7, BLACK],
    [8, 4, 2, 1, BLACK],
    [10, 5, 1, 6, BLACK],
    [8, 10, 2, 1, BLACK],
    // Inner loop fill (white)
    [8, 5, 1, 5, WHITE],
    [9, 5, 1, 5, WHITE],
    // Highlight
    [6, 3, 1, 1, WHITE],
  ],

  // Camera — classic brown/black box camera with lens
  camera: [
    // Top viewfinder bump
    [5, 2, 5, 1, BLACK],
    [5, 3, 5, 1, DARK_GRAY],
    // Camera body outline
    [1, 4, 14, 1, BLACK],
    [1, 5, 1, 8, BLACK],
    [14, 5, 1, 8, BLACK],
    [1, 13, 14, 1, BLACK],
    // Body fill (dark gray)
    [2, 5, 12, 8, DARK_GRAY],
    // Body highlight
    [2, 5, 12, 1, GRAY],
    [2, 5, 1, 8, GRAY],
    // Flash (top right)
    [11, 3, 2, 1, YELLOW],
    [11, 2, 2, 1, BLACK],
    // Lens outer ring
    [5, 6, 6, 1, BLACK],
    [4, 7, 1, 4, BLACK],
    [11, 7, 1, 4, BLACK],
    [5, 11, 6, 1, BLACK],
    // Lens glass
    [5, 7, 6, 4, NAVY],
    // Lens reflection
    [6, 8, 2, 2, BLUE],
    [6, 8, 1, 1, CYAN],
    // Shutter button
    [12, 3, 2, 1, GRAY],
    [12, 3, 2, 1, BLACK],
  ],

  // Microphone — classic desktop mic with stand
  mic: [
    // Mic head outline
    [5, 1, 6, 1, BLACK],
    [4, 2, 1, 6, BLACK],
    [11, 2, 1, 6, BLACK],
    [5, 8, 6, 1, BLACK],
    // Mic head fill (gray gradient)
    [5, 2, 6, 1, GRAY],
    [5, 3, 6, 5, SILVER],
    // Grille lines
    [6, 3, 1, 5, DARK_GRAY],
    [8, 3, 1, 5, DARK_GRAY],
    [10, 3, 1, 5, DARK_GRAY],
    // Highlight
    [5, 3, 1, 1, WHITE],
    // Connector to stand
    [7, 8, 2, 1, BLACK],
    // Stand (vertical pole)
    [7, 9, 2, 4, BLACK],
    [7, 9, 1, 4, GRAY],
    // Base
    [4, 12, 8, 1, BLACK],
    [4, 13, 8, 1, BLACK],
    [5, 12, 6, 1, GRAY],
  ],

  // Send — classic envelope with arrow, Win95 style
  send: [
    // Envelope outline
    [1, 4, 14, 1, BLACK],
    [1, 4, 1, 8, BLACK],
    [14, 4, 1, 8, BLACK],
    [1, 12, 14, 1, BLACK],
    // Envelope body (white)
    [2, 5, 12, 7, WHITE],
    // Envelope flap lines
    [2, 5, 6, 4, SILVER],
    [13, 5, -5, 4, SILVER],
    [2, 5, 6, 4, BLACK],
    [8, 5, 5, 4, BLACK],
    [2, 5, 1, 4, BLACK],
    [8, 9, 5, 0, BLACK],
    // Simplified flap
    [2, 5, 12, 1, BLACK],
    [2, 5, 6, 3, BLACK],
    [13, 5, -6, 3, BLACK],
    // Arrow (blue, pointing right)
    [3, 8, 6, 1, BLUE],
    [9, 7, 1, 1, BLUE],
    [9, 8, 1, 1, BLUE],
    [9, 9, 1, 1, BLUE],
    [10, 6, 1, 1, BLUE],
    [10, 7, 1, 1, BLUE],
    [10, 8, 1, 1, BLUE],
    [10, 9, 1, 1, BLUE],
    [10, 10, 1, 1, BLUE],
    // Arrow tail
    [3, 7, 1, 3, BLUE],
    [4, 8, 3, 1, BLUE],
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
