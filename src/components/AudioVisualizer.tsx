/**
 * Pixel-art audio visualizer for the voice recorder.
 *
 * Renders a retro waveform on a low-resolution internal canvas that is
 * scaled up with image-rendering: pixelated — producing authentic chunky
 * pixels with no anti-aliasing.
 *
 * High pixel count (192×32) so the waveform shows fine intricacy while
 * keeping the blocky pixel aesthetic. Blue phosphor palette, transparent
 * background.
 *
 * Two layers:
 *  1. Frequency bars (background) — driven by getByteFrequencyData.
 *  2. Waveform line (foreground) — actual audio shape from
 *     getByteTimeDomainData.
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

// Internal pixel grid resolution. Higher = more waveform detail.
// Scaled up via CSS image-rendering: pixelated for chunky pixels.
const GRID_W = 192;
const GRID_H = 32;

// Blue phosphor palette.
const COLOR_BAR_LOW = "#0a1a3a";
const COLOR_BAR_MID = "#1a4aaa";
const COLOR_BAR_HIGH = "#2a7aff";
const COLOR_WAVE = "#3da5ff";
const COLOR_WAVE_BRIGHT = "#6dc0ff";
const COLOR_WAVE_DIM = "#1a6ac0";

export function AudioVisualizer({
  stream,
  active,
  paused = false,
  height = 80,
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
    analyser.fftSize = 512;
    analyser.smoothingTimeConstant = 0.65;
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

    canvas.width = GRID_W;
    canvas.height = GRID_H;

    const analyser = analyserRef.current;
    const freqBins = analyser ? analyser.frequencyBinCount : 256;
    const freqData = new Uint8Array(new ArrayBuffer(freqBins));
    const waveData = new Uint8Array(new ArrayBuffer(analyser?.fftSize ?? 512));

    function loop() {
      phaseRef.current += 0.05;

      // Transparent background — no black fill.
      ctx!.clearRect(0, 0, GRID_W, GRID_H);

      const isActive = active && !paused && analyser;

      if (isActive && analyser) {
        analyser.getByteFrequencyData(freqData);
        analyser.getByteTimeDomainData(waveData);
      }

      const midY = GRID_H / 2;

      // ── Layer 1: Frequency bars (background, dimmer) ─────────────
      // Every column gets its own bar — 1px wide for maximum detail.
      for (let col = 0; col < GRID_W; col++) {
        const ratio = col / GRID_W;
        // Logarithmic mapping — more resolution for low frequencies.
        const binIdx = Math.min(
          freqBins - 1,
          Math.floor(Math.pow(ratio, 1.4) * (freqBins * 0.6)),
        );
        const nextIdx = Math.min(
          freqBins - 1,
          Math.floor(Math.pow((col + 1) / GRID_W, 1.4) * (freqBins * 0.6)),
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
            Math.sin(phaseRef.current + col * 0.25) * 0.5 +
            Math.sin(phaseRef.current * 0.6 + col * 0.1) * 0.5;
          level = 0.02 + Math.abs(shimmer) * 0.03;
        }

        const barH = Math.round(level * (GRID_H / 2 - 1));
        if (barH < 1) continue;

        // Draw the bar as 1px pixel blocks (up and down from center).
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
          ctx!.fillStyle = color;
          // Upper half
          ctx!.fillRect(col, midY - 1 - py, 1, 1);
          // Lower half (mirrored)
          ctx!.fillRect(col, midY + py, 1, 1);
        }
      }

      // ── Layer 2: Waveform line (foreground, bright) ──────────────
      // Draw the actual audio waveform as 1px pixels across the grid.
      // With GRID_W=192 and fftSize=512 we get fine waveform detail.
      if (isActive && analyser) {
        const waveLen = waveData.length;
        let prevY = midY;
        for (let col = 0; col < GRID_W; col++) {
          const sampleIdx = Math.floor((col / GRID_W) * waveLen);
          const sample = waveData[sampleIdx] ?? 128;
          // Convert 0-255 byte data to -1..1 amplitude.
          const amplitude = (sample - 128) / 128;
          const y = Math.round(midY + amplitude * (GRID_H / 2 - 1));

          // Bright waveform pixel
          ctx!.fillStyle = COLOR_WAVE;
          ctx!.fillRect(col, y, 1, 1);

          // Brighter center pixel for the peak of the wave
          ctx!.fillStyle = COLOR_WAVE_BRIGHT;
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

          // Fill between previous and current Y for a connected look
          // (so the waveform doesn't have gaps when it moves fast).
          if (Math.abs(y - prevY) > 1) {
            const step = y > prevY ? 1 : -1;
            for (let fy = prevY + step; fy !== y; fy += step) {
              ctx!.fillStyle = COLOR_WAVE;
              ctx!.fillRect(col, fy, 1, 1);
            }
          }

          prevY = y;
        }
      } else {
        // Idle waveform — gentle sine wave
        for (let col = 0; col < GRID_W; col++) {
          const wave =
            Math.sin(phaseRef.current + col * 0.15) * 0.3 +
            Math.sin(phaseRef.current * 0.5 + col * 0.06) * 0.15;
          const y = Math.round(midY + wave * (GRID_H / 2 - 2));
          ctx!.fillStyle = COLOR_WAVE_DIM;
          ctx!.fillRect(col, y, 1, 1);
        }
      }

      // ── Center line (faint) ──────────────────────────────────────
      ctx!.fillStyle = "rgba(61,165,255,0.08)";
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
