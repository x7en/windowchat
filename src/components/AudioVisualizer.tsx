/**
 * Pixel-art audio visualizer for the voice recorder.
 *
 * Renders a retro CRT-style waveform on a low-resolution internal canvas
 * that is scaled up with image-rendering: pixelated — producing authentic
 * chunky pixels with no anti-aliasing.
 *
 * Two layers:
 *  1. Frequency bars (background) — a row of vertical bars driven by
 *     getByteFrequencyData, drawn as discrete pixel blocks.
 *  2. Waveform line (foreground) — the actual audio waveform from
 *     getByteTimeDomainData, drawn as connected pixel dots.
 *
 * Both are driven entirely by real microphone input — no fake data.
 */

import { useEffect, useRef } from "react";

interface AudioVisualizerProps {
  stream: MediaStream | null;
  active: boolean;
  paused?: boolean;
  height?: number;
}

// Internal pixel grid resolution. The canvas is drawn at this size and
// scaled up via CSS — this is what gives the chunky pixel look.
const GRID_W = 96;
const GRID_H = 24;

// Retro green phosphor palette.
const COLOR_BG = "#000000";
const COLOR_BAR_LOW = "#003300";
const COLOR_BAR_MID = "#008800";
const COLOR_BAR_HIGH = "#00CC00";
const COLOR_WAVE = "#00FF44";
const COLOR_WAVE_DIM = "#00AA33";
const COLOR_PEAK = "#88FF88";

export function AudioVisualizer({
  stream,
  active,
  paused = false,
  height = 72,
}: AudioVisualizerProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const containerRef = useRef<HTMLDivElement | null>(null);
  const analyserRef = useRef<AnalyserNode | null>(null);
  const audioCtxRef = useRef<AudioContext | null>(null);
  const sourceRef = useRef<MediaStreamAudioSourceNode | null>(null);
  const rafRef = useRef<number | null>(null);
  const phaseRef = useRef(0);

  // ── AnalyserNode setup ────────────────────────────────────────────
  useEffect(() => {
    if (!stream) return;

    const AudioCtx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext: typeof AudioContext })
        .webkitAudioContext;
    const ctx = new AudioCtx();
    const source = ctx.createMediaStreamSource(stream);
    const analyser = ctx.createAnalyser();
    analyser.fftSize = 256;
    analyser.smoothingTimeConstant = 0.7;
    source.connect(analyser);

    audioCtxRef.current = ctx;
    analyserRef.current = analyser;
    sourceRef.current = source;

    return () => {
      source.disconnect();
      analyser.disconnect();
      void ctx.close();
      sourceRef.current = null;
      analyserRef.current = null;
      audioCtxRef.current = null;
    };
  }, [stream]);

  // ── Animation loop ────────────────────────────────────────────────
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    // The internal canvas is always GRID_W × GRID_H pixels.
    // CSS scales it up to fill the container width.
    canvas.width = GRID_W;
    canvas.height = GRID_H;

    const analyser = analyserRef.current;
    const freqBins = analyser ? analyser.frequencyBinCount : 128;
    const freqData = new Uint8Array(new ArrayBuffer(freqBins));
    const waveData = new Uint8Array(new ArrayBuffer(analyser?.fftSize ?? 256));

    function loop() {
      phaseRef.current += 0.05;

      // ── Clear background ──────────────────────────────────────────
      ctx!.fillStyle = COLOR_BG;
      ctx!.fillRect(0, 0, GRID_W, GRID_H);

      const isActive = active && !paused && analyser;

      if (isActive && analyser) {
        analyser.getByteFrequencyData(freqData);
        analyser.getByteTimeDomainData(waveData);
      }

      const midY = GRID_H / 2;

      // ── Layer 1: Frequency bars (background, dimmer) ─────────────
      // Map frequency bins onto the grid columns.
      const numBarCols = Math.floor(GRID_W / 2); // every 2px = one bar
      for (let col = 0; col < numBarCols; col++) {
        const ratio = col / numBarCols;
        // Logarithmic mapping — more resolution for low frequencies.
        const binIdx = Math.min(
          freqBins - 1,
          Math.floor(Math.pow(ratio, 1.4) * (freqBins * 0.7)),
        );
        const nextIdx = Math.min(
          freqBins - 1,
          Math.floor(Math.pow((col + 1) / numBarCols, 1.4) * (freqBins * 0.7)),
        );

        let raw = 0;
        let count = 0;
        for (let b = binIdx; b <= nextIdx; b++) {
          raw += isActive ? freqData[b] : 0;
          count++;
        }
        raw = count > 0 ? raw / count / 255 : 0;

        let level: number;
        if (isActive) {
          level = Math.min(1, raw * 1.8);
        } else {
          // Idle shimmer — subtle, never frozen.
          const shimmer =
            Math.sin(phaseRef.current + col * 0.3) * 0.5 +
            Math.sin(phaseRef.current * 0.6 + col * 0.12) * 0.5;
          level = 0.03 + Math.abs(shimmer) * 0.04;
        }

        const barH = Math.round(level * (GRID_H / 2 - 1));
        if (barH < 1) continue;

        const x = col * 2;

        // Draw the bar as pixel blocks (up and down from center).
        for (let py = 0; py < barH; py++) {
          const intensity = py / Math.max(1, barH - 1);
          let color: string;
          if (intensity < 0.4) {
            color = COLOR_BAR_LOW;
          } else if (intensity < 0.75) {
            color = COLOR_BAR_MID;
          } else {
            color = COLOR_BAR_HIGH;
          }
          // Upper half
          ctx!.fillStyle = color;
          ctx!.fillRect(x, midY - 1 - py, 2, 1);
          // Lower half (mirrored)
          ctx!.fillRect(x, midY + py, 2, 1);
        }
      }

      // ── Layer 2: Waveform line (foreground, bright) ──────────────
      // Draw the actual audio waveform as connected pixels across the grid.
      if (isActive && analyser) {
        const waveLen = waveData.length;
        for (let col = 0; col < GRID_W; col++) {
          const sampleIdx = Math.floor((col / GRID_W) * waveLen);
          const sample = waveData[sampleIdx] ?? 128;
          // Convert 0-255 byte data to -1..1 amplitude.
          const amplitude = (sample - 128) / 128;
          const y = Math.round(midY + amplitude * (GRID_H / 2 - 1));

          // Bright waveform pixel
          ctx!.fillStyle = COLOR_WAVE;
          ctx!.fillRect(col, y, 1, 1);

          // Glow — dimmer pixels above and below
          if (y > 0) {
            ctx!.fillStyle = COLOR_WAVE_DIM;
            ctx!.fillRect(col, y - 1, 1, 1);
          }
          if (y < GRID_H - 1) {
            ctx!.fillStyle = COLOR_WAVE_DIM;
            ctx!.fillRect(col, y + 1, 1, 1);
          }
        }
      } else {
        // Idle waveform — gentle sine wave
        for (let col = 0; col < GRID_W; col++) {
          const wave =
            Math.sin(phaseRef.current + col * 0.2) * 0.3 +
            Math.sin(phaseRef.current * 0.5 + col * 0.08) * 0.15;
          const y = Math.round(midY + wave * (GRID_H / 2 - 2));
          ctx!.fillStyle = COLOR_WAVE_DIM;
          ctx!.fillRect(col, y, 1, 1);
        }
      }

      // ── Center line (faint) ──────────────────────────────────────
      ctx!.fillStyle = "rgba(0,255,68,0.08)";
      ctx!.fillRect(0, midY, GRID_W, 1);

      rafRef.current = requestAnimationFrame(loop);
    }

    rafRef.current = requestAnimationFrame(loop);
    return () => {
      if (rafRef.current !== null) {
        cancelAnimationFrame(rafRef.current);
        rafRef.current = null;
      }
    };
  }, [active, paused]);

  return (
    <div ref={containerRef} className="win-viz-container">
      <canvas
        ref={canvasRef}
        className="win-viz-canvas"
        aria-label="Audio level"
        style={{
          width: "100%",
          height: `${height}px`,
          imageRendering: "pixelated",
        }}
      />
    </div>
  );
}
