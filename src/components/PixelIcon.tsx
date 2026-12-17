/**
 * Retro pixel-art toolbar icons rendered as inline SVG.
 * Each icon is hand-crafted on a 16×16 grid using the classic Windows
 * 95/98 16-color palette, matching the MSN Messenger toolbar aesthetic.
 * Uses shape-rendering="crispEdges" for proper pixel rendering.
 */

interface PixelIconProps {
  name: "smile" | "attach" | "camera" | "mic" | "send";
  size?: number;
}

type R = [number, number, number, number, string];

const K = "#000000"; // black
const W = "#FFFFFF"; // white
const S = "#C0C0C0"; // silver
const G = "#808080"; // gray
const D = "#404040"; // dark gray
const Y = "#FFFF00"; // yellow
const N = "#000080"; // navy
const B = "#0000FF"; // blue
const C = "#00FFFF"; // cyan
const R_ = "#FF0000"; // red

const ICONS: Record<string, R[]> = {
  smile: [
    // Outline
    [5,0,6,1,K],[3,1,2,1,K],[10,1,3,1,K],
    [2,2,1,12,K],[13,2,1,12,K],
    [3,14,2,1,K],[10,14,3,1,K],[5,15,5,1,K],
    // Yellow fill
    [5,1,5,1,Y],[3,2,10,1,Y],[2,3,12,10,Y],[3,13,10,1,Y],[5,14,5,1,Y],
    // Eyes
    [4,5,2,2,K],[10,5,2,2,K],
    // Smile
    [4,9,1,1,K],[5,10,6,1,K],[11,9,1,1,K],
  ],

  attach: [
    // Outer outline — paperclip shape
    [5,2,1,11,K],[6,2,5,1,K],[11,3,1,9,K],[6,12,5,1,K],
    // Silver fill
    [6,3,1,9,S],[7,3,3,1,S],[7,11,3,1,S],
    // Inner loop outline
    [7,4,1,7,K],[8,4,2,1,K],[10,5,1,6,K],[8,10,2,1,K],
    // Inner fill (white)
    [8,5,1,5,W],[9,5,1,5,W],
  ],

  camera: [
    // Viewfinder bump
    [5,2,5,1,K],[5,3,5,1,D],
    // Body outline
    [1,4,14,1,K],[1,5,1,8,K],[14,5,1,8,K],[1,13,14,1,K],
    // Body fill
    [2,5,12,8,D],
    // Top highlight
    [2,5,12,1,G],
    // Lens ring
    [5,6,6,1,K],[4,7,1,4,K],[11,7,1,4,K],[5,11,6,1,K],
    // Lens glass
    [5,7,6,4,N],
    // Lens reflection
    [6,8,2,2,B],[6,8,1,1,C],
    // Flash
    [11,3,2,1,Y],
  ],

  mic: [
    // Head outline
    [5,1,6,1,K],[4,2,1,6,K],[11,2,1,6,K],[5,8,6,1,K],
    // Head fill
    [5,2,6,1,G],[5,3,6,5,S],
    // Grille
    [6,3,1,5,D],[8,3,1,5,D],[10,3,1,5,D],
    // Stand
    [7,8,2,1,K],[7,9,2,4,K],
    // Base
    [4,12,8,1,K],[4,13,8,1,K],[5,12,6,1,G],
  ],

  send: [
    // Envelope outline
    [1,3,14,1,K],[1,3,1,10,K],[14,3,1,10,K],[1,13,14,1,K],
    // Body (white)
    [2,4,12,9,W],
    // Flap (silver)
    [2,4,12,1,S],
    [2,5,6,4,S],[8,5,6,4,S],
    // Flap lines
    [2,4,6,4,K],[8,4,6,4,K],[2,8,6,1,K],[8,8,6,1,K],
    // Blue arrow pointing right (centered)
    [3,8,5,1,B],
    [8,7,1,1,B],[8,8,1,1,B],[8,9,1,1,B],
    [9,6,1,1,B],[9,7,1,1,B],[9,8,1,1,B],[9,9,1,1,B],[9,10,1,1,B],
    [10,8,1,1,B],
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
