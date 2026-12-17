/**
 * Retro pixel-art icons rendered as inline SVGs with shape-rendering="crispEdges".
 * Designed to match the Windows 98 / MSN Messenger aesthetic on a 16×16 grid.
 */

interface PixelIconProps {
  name: "smile" | "attach" | "camera" | "mic" | "send";
  size?: number;
}

// Each icon is defined as a list of [x, y, w, h, color] rectangles on a 16×16 grid.
const ICONS: Record<string, Array<[number, number, number, number, string]>> = {
  smile: [
    // Yellow face circle (approximated as rounded square)
    [3, 2, 10, 1, "#FFD200"],
    [2, 3, 12, 10, "#FFD200"],
    [3, 13, 10, 1, "#FFD200"],
    // Outline
    [3, 1, 10, 1, "#000"],
    [2, 2, 1, 1, "#000"],
    [13, 2, 1, 1, "#000"],
    [1, 3, 1, 10, "#000"],
    [14, 3, 1, 10, "#000"],
    [2, 13, 1, 1, "#000"],
    [13, 13, 1, 1, "#000"],
    [3, 14, 10, 1, "#000"],
    // Eyes
    [4, 5, 2, 2, "#000"],
    [10, 5, 2, 2, "#000"],
    // Smile
    [4, 9, 1, 1, "#000"],
    [5, 10, 6, 1, "#000"],
    [11, 9, 1, 1, "#000"],
  ],
  attach: [
    // Paperclip - grey metallic
    [5, 2, 1, 10, "#888"],
    [6, 2, 4, 1, "#888"],
    [10, 3, 1, 8, "#888"],
    [6, 10, 4, 1, "#888"],
    // Inner loop
    [7, 4, 1, 4, "#888"],
    [8, 4, 1, 1, "#888"],
    [8, 8, 1, 1, "#888"],
    // Highlight
    [5, 3, 1, 1, "#CCC"],
    [6, 3, 1, 1, "#CCC"],
    [10, 4, 1, 1, "#CCC"],
  ],
  camera: [
    // Camera body
    [2, 5, 12, 8, "#444"],
    [2, 5, 12, 8, "#000"],  // outline (same rect, border effect via overlap)
    [3, 6, 10, 6, "#555"],
    // Viewfinder bump
    [5, 3, 6, 2, "#444"],
    [5, 3, 6, 1, "#000"],
    // Lens
    [6, 7, 4, 4, "#000"],
    [7, 8, 2, 2, "#225"],
    // Flash
    [11, 4, 2, 1, "#CC0"],
    // Shutter button
    [11, 3, 2, 1, "#888"],
  ],
  mic: [
    // Microphone head
    [5, 1, 6, 1, "#000"],
    [4, 2, 8, 6, "#000"],
    [5, 3, 6, 4, "#888"],
    [6, 4, 1, 1, "#BBB"],
    [6, 5, 1, 1, "#BBB"],
    // Stand
    [7, 8, 2, 1, "#000"],
    [7, 9, 2, 3, "#000"],
    [4, 12, 9, 1, "#000"],
    [4, 13, 9, 1, "#000"],
  ],
  send: [
    // Paper plane / arrow pointing right
    [2, 7, 12, 1, "#00F"],
    [2, 7, 12, 2, "#00A"],
    // Arrow head
    [11, 5, 1, 1, "#00F"],
    [12, 6, 1, 1, "#00F"],
    [13, 7, 1, 2, "#00F"],
    [12, 9, 1, 1, "#00F"],
    [11, 10, 1, 1, "#00F"],
    // Tail
    [3, 6, 1, 1, "#00F"],
    [3, 9, 1, 1, "#00F"],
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
