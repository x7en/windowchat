/**
 * Retro audio visualizer for the voice recorder.
 *
 * Uses the Web Audio API AnalyserNode to read real-time frequency data
 * from the microphone stream and renders it as a horizontal row of
 * animated vertical bars — a classic equalizer display.
 *
 * Design goals:
 *  - Each bar represents a frequency band; bars rise and fall with the
 *    actual audio content (low frequencies on the left, highs on right).
 *  - Speaking loudly produces taller, more energetic bars.
 *  - Speaking softly produces smaller movements.
 *  - Silence produces a subtle idle shimmer — never completely frozen.
 *  - No random/fake data: every bar height comes from getByteFrequencyData.
 *
 * Visual style: retro green-on-black CRT aesthetic with a pixel glow,
 * complementing the Windows 98 / MSN Messenger interface.
 */

import { useEffect, useRef } from "react";

interface AudioVisualizerProps {
  /** The MediaStream from getUserMedia — must be the recording stream. */
  stream: MediaStream | null;
  /** Whether recording is active (drives the animation loop). */
  active: boolean;
  /** Whether the visualizer is paused (recording paused). */
  paused?: boolean;
  /** Height of the visualizer canvas in CSS pixels. */
  height?: number;
}

/** Number of bars — chosen to look good across desktop/tablet/mobile. */
const NUM_BARS = 40;
/** Vertical resolution of each bar in canvas pixels. */
const BAR_STEPS = 24;

/** Retro green palette — each "step" up the bar gets a slightly brighter green. */
const STEP_COLORS: string[] = (() => {
  const colors: string[] = [];
  for (let i = 0; i < BAR_STEPS; i++) {
    const t = i / (BAR_STEPS - 1);
    // Interpolate from dark green (#003300) to bright green (#00FF44)
    const r = Math.round(0 + t * 0);
    const g = Math.round(51 + t * 204);
    const b = Math.round(0 + t * 68);
    colors.push(`rgb(${r},${g},${b})`);
  }
  return colors;
})();

export function AudioVisualizer({
  stream,
  active,
  paused = false,
  height = 64,
}: AudioVisualizerProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const containerRef = useRef<HTMLDivElement | null>(null);
  const analyserRef = useRef<AnalyserNode | null>(null);
  const audioCtxRef = useRef<AudioContext | null>(null);
  const sourceRef = useRef<MediaStreamAudioSourceNode | null>(null);
  const rafRef = useRef<number | null>(null);

  // Per-bar smoothed levels (for natural rise/fall).
  const levelsRef = useRef<Float32Array>(new Float32Array(NUM_BARS));
  // Peak-hold values for the little caps above each bar.
  const peaksRef = useRef<Float32Array>(new Float32Array(NUM_BARS));
  const peakDecayRef = useRef<Float32Array>(new Float32Array(NUM_BARS));
  // Phase for the idle shimmer animation.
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
    // fftSize=128 → 64 frequency bins. We map these onto NUM_BARS bars.
    analyser.fftSize = 128;
    analyser.smoothingTimeConstant = 0.75;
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

  // ── Canvas resize (responsive) ────────────────────────────────────
  useEffect(() => {
    const canvas = canvasRef.current;
    const container = containerRef.current;
    if (!canvas || !container) return;

    function resize() {
      if (!canvas || !container) return;
      const dpr = window.devicePixelRatio || 1;
      const w = container.clientWidth;
      canvas.width = Math.round(w * dpr);
      canvas.height = Math.round(height * dpr);
      canvas.style.width = `${w}px`;
      canvas.style.height = `${height}px`;
      const ctx = canvas.getContext("2d");
      if (ctx) ctx.scale(dpr, dpr);
    }

    resize();
    const ro = new ResizeObserver(resize);
    ro.observe(container);
    return () => ro.disconnect();
  }, [height]);

  // ── Animation loop ────────────────────────────────────────────────
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;

    const levels = levelsRef.current;
    const peaks = peaksRef.current;
    const peakDecay = peakDecayRef.current;

    function loop() {
      const ctx = canvas?.getContext("2d");
      if (!ctx || !canvas) {
        rafRef.current = requestAnimationFrame(loop);
        return;
      }

      const cssW = canvas.clientWidth;
      const cssH = canvas.clientHeight;
      phaseRef.current += 0.04;

      // Get frequency data from the analyser.
      const analyser = analyserRef.current;
      const numBins = analyser ? analyser.frequencyBinCount : 32;
      const freqData = new Uint8Array(new ArrayBuffer(numBins));

      const isActive = active && !paused && analyser;

      if (isActive && analyser) {
        analyser.getByteFrequencyData(freqData);
      }

      // Map frequency bins onto bars. We use a logarithmic-ish mapping
      // so the lower frequencies (where voice energy is concentrated)
      // get more bars, and the high frequencies get fewer.
      const binCount = freqData.length || 32;

      ctx.clearRect(0, 0, cssW, cssH);

      // Background — subtle dark gradient.
      const bgGrad = ctx.createLinearGradient(0, 0, 0, cssH);
      bgGrad.addColorStop(0, "#0a0f0a");
      bgGrad.addColorStop(1, "#000500");
      ctx.fillStyle = bgGrad;
      ctx.fillRect(0, 0, cssW, cssH);

      // Center reference line (faint).
      ctx.fillStyle = "rgba(0,255,68,0.05)";
      ctx.fillRect(0, cssH / 2 - 1, cssW, 1);

      const gap = 2;
      const barW = (cssW - gap * (NUM_BARS - 1)) / NUM_BARS;
      const usableH = cssH - 4; // leave 2px padding top and bottom
      const midY = cssH / 2;

      for (let i = 0; i < NUM_BARS; i++) {
        // Logarithmic frequency mapping.
        const ratio = i / NUM_BARS;
        const binIdx = Math.min(
          binCount - 1,
          Math.floor(Math.pow(ratio, 1.5) * binCount),
        );
        const nextBinIdx = Math.min(
          binCount - 1,
          Math.floor(Math.pow((i + 1) / NUM_BARS, 1.5) * binCount),
        );

        // Average the bins covered by this bar.
        let raw = 0;
        let count = 0;
        for (let b = binIdx; b <= nextBinIdx; b++) {
          raw += freqData[b] || 0;
          count++;
        }
        raw = count > 0 ? raw / count / 255 : 0; // 0..1

        let target: number;

        if (isActive) {
          // Boost the signal slightly so soft speech is visible.
          target = Math.min(1, raw * 1.6);
        } else {
          // Idle shimmer — subtle sine wave movement, never frozen.
          const shimmer =
            Math.sin(phaseRef.current + i * 0.35) * 0.5 +
            Math.sin(phaseRef.current * 0.7 + i * 0.15) * 0.5;
          target = 0.04 + Math.abs(shimmer) * 0.03;
        }

        // Smooth the bar: fast attack, slow decay.
        const prev = levels[i];
        if (target > prev) {
          // Attack — rise quickly.
          levels[i] = prev + (target - prev) * 0.45;
        } else {
          // Decay — fall gradually.
          levels[i] = prev + (target - prev) * 0.15;
        }

        const level = levels[i];
        const barH = level * usableH;

        // Peak-hold cap.
        if (level > peaks[i]) {
          peaks[i] = level;
          peakDecay[i] = 0;
        } else {
          peakDecay[i] += 0.012;
          peaks[i] = Math.max(level, peaks[i] - peakDecay[i]);
        }

        const x = i * (barW + gap);

        // Draw mirrored bars (up and down from center) for a waveform look.
        const topHalf = barH / 2;
        const stepsLit = Math.ceil(level * BAR_STEPS);

        for (let s = 0; s < stepsLit; s++) {
          const stepH = (usableH / 2) / BAR_STEPS;
          const yUp = midY - (s + 1) * stepH;
          const yDown = midY + s * stepH;
          const colorIdx = Math.min(s, STEP_COLORS.length - 1);
          ctx.fillStyle = STEP_COLORS[colorIdx];
          // Upper half
          ctx.fillRect(x, yUp, barW, stepH + 0.5);
          // Lower half (mirrored)
          ctx.fillRect(x, yDown, barW, stepH + 0.5);
        }

        // Peak cap — bright pixel line.
        const peakY = midY - peaks[i] * (usableH / 2);
        const peakYBottom = midY + peaks[i] * (usableH / 2);
        ctx.fillStyle = "rgba(180,255,180,0.7)";
        if (peaks[i] > 0.02) {
          ctx.fillRect(x, peakY - 1, barW, 2);
          ctx.fillRect(x, peakYBottom - 1, barW, 2);
        }
      }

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
      <canvas ref={canvasRef} className="win-viz-canvas" aria-label="Audio level" />
    </div>
  );
}
