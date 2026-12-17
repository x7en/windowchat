/**
 * Pixel-style audio visualizer for the voice recorder.
 *
 * Uses the Web Audio API AnalyserNode to read real-time amplitude data
 * from the microphone stream and renders it as a row of discrete LED
 * segments — like the classic Windows 98 / MSN Messenger volume meter:
 * green (low), yellow (mid), red (peak).
 *
 * The visualizer only runs while recording is active. When stopped,
 * the bars go dark.
 */

import { useEffect, useRef } from "react";

interface AudioVisualizerProps {
  /** The MediaStream from getUserMedia — must be the recording stream. */
  stream: MediaStream | null;
  /** Whether recording is active (drives the animation loop). */
  active: boolean;
  /** Number of LED segments. */
  segments?: number;
}

const SEGMENT_COLORS = [
  "#00AA00", // green
  "#00AA00",
  "#00AA00",
  "#00AA00",
  "#22AA22",
  "#44AA44",
  "#88AA00", // yellow-green
  "#AAAA00",
  "#CCCC00",
  "#DDDD00",
  "#E0AA00", // orange
  "#E08800",
  "#E06600",
  "#DD4400", // red
  "#DD0000",
];

export function AudioVisualizer({
  stream,
  active,
  segments = 15,
}: AudioVisualizerProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const analyserRef = useRef<AnalyserNode | null>(null);
  const audioCtxRef = useRef<AudioContext | null>(null);
  const rafRef = useRef<number | null>(null);
  const sourceRef = useRef<MediaStreamAudioSourceNode | null>(null);

  // Set up the AnalyserNode when a stream arrives.
  useEffect(() => {
    if (!stream) return;

    const AudioCtx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext: typeof AudioContext })
        .webkitAudioContext;
    const ctx = new AudioCtx();
    const source = ctx.createMediaStreamSource(stream);
    const analyser = ctx.createAnalyser();
    analyser.fftSize = 64;
    analyser.smoothingTimeConstant = 0.6;
    source.connect(analyser);

    audioCtxRef.current = ctx;
    analyserRef.current = analyser;
    sourceRef.current = source;

    return () => {
      source.disconnect();
      analyser.disconnect();
      ctx.close();
      sourceRef.current = null;
      analyserRef.current = null;
      audioCtxRef.current = null;
    };
  }, [stream]);

  // Animation loop — draws the LED segments.
  useEffect(() => {
    if (!active || !analyserRef.current) {
      // Draw dark bars when inactive.
      drawSegments(canvasRef.current, 0, segments);
      return;
    }

    const analyser = analyserRef.current;
    const data = new Uint8Array(analyser.frequencyBinCount);

    function loop() {
      analyser.getByteFrequencyData(data);
      // Average the low-mid frequency bins for a natural "loudness" reading.
      let sum = 0;
      const bins = Math.min(data.length, 12);
      for (let i = 0; i < bins; i++) sum += data[i];
      const avg = sum / bins / 255; // 0..1
      drawSegments(canvasRef.current, avg, segments);
      rafRef.current = requestAnimationFrame(loop);
    }

    rafRef.current = requestAnimationFrame(loop);
    return () => {
      if (rafRef.current !== null) {
        cancelAnimationFrame(rafRef.current);
        rafRef.current = null;
      }
    };
  }, [active, segments]);

  // Each segment: 4px wide, 2px gap. Canvas height = max segments * 4.
  const segW = 6;
  const gap = 2;
  const canvasW = segments * (segW + gap) - gap;
  const canvasH = 16;

  return (
    <canvas
      ref={canvasRef}
      width={canvasW}
      height={canvasH}
      className="win-visualizer"
      aria-label="Audio level"
    />
  );
}

/**
 * Draw the LED segment bar onto a canvas.
 * `level` is 0..1 — how many segments to light up.
 */
function drawSegments(
  canvas: HTMLCanvasElement | null,
  level: number,
  segments: number,
) {
  if (!canvas) return;
  const ctx = canvas.getContext("2d");
  if (!ctx) return;

  const segW = 6;
  const gap = 2;
  const segH = 4;
  const lit = Math.round(level * segments);
  // Add slight randomness for liveliness when audio is present.
  const jitter = level > 0.02 ? (Math.random() - 0.5) * 2 : 0;
  const litAdjusted = Math.max(0, Math.min(segments, lit + Math.round(jitter)));

  ctx.clearRect(0, 0, canvas.width, canvas.height);

  for (let i = 0; i < segments; i++) {
    const x = i * (segW + gap);
    const y = canvas.height - segH;
    const fromBottom = segments - 1 - i; // 0 = bottom (green), high = top (red)

    if (i < litAdjusted) {
      // Lit segment — colored LED
      const colorIdx = Math.min(fromBottom, SEGMENT_COLORS.length - 1);
      ctx.fillStyle = SEGMENT_COLORS[colorIdx];
      ctx.fillRect(x, y, segW, segH);
      // Glow highlight on top pixel
      ctx.fillStyle = "rgba(255,255,255,0.35)";
      ctx.fillRect(x, y, segW, 1);
    } else {
      // Dark segment — faint outline
      ctx.fillStyle = "#2a2a2a";
      ctx.fillRect(x, y, segW, segH);
      ctx.fillStyle = "#1a1a1a";
      ctx.fillRect(x, y + 1, segW, segH - 1);
    }
  }
}
