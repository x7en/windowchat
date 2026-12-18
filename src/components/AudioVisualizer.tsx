/**
 * Audacity-grade pixel waveform visualizer.
 *
 * Renders an asymmetric two-tone scrolling waveform on a 1px-per-column
 * canvas, upscaled with image-rendering: pixelated.
 *
 * AUDIO
 *  - Creates its own AudioContext + AnalyserNode from the recording stream.
 *  - Calls ctx.resume() — mobile Chrome starts suspended.
 *  - fftSize=1024, smoothingTimeConstant=0 (raw, spiky).
 *  - Reads getByteTimeDomainData every animation frame (~16ms).
 *  - One column per frame.
 *  - NEVER connects the mic to ctx.destination.
 *  - On cleanup: disconnects nodes + closes ctx + cancels rAF.
 *    Does NOT stop stream tracks — MediaRecorder owns the stream.
 *
 * PER COLUMN
 *  - Computes true max, min, and RMS of the time-domain window.
 *  - Shapes each: (min(1, dev*2.2))^0.7; blends 15% with previous column;
 *    floor 0.008.
 *
 * RENDERING (Audacity two-tone look)
 *  - Peak envelope filled navy #000080 from -min to +max.
 *  - Lighter periwinkle #8a8ae0 RMS body inside the envelope.
 *  - Panel white #fbfbfe; horizontal guides at ±0.5 (#dcdcec) and ±0.25
 *    (#ececf6); center line #a9a9c9; no vertical grid.
 *  - 1px #1084d0 playhead at the write position.
 *
 * BEHAVIOR
 *  - Pause freezes; Stop keeps the waveform; Cancel / new clears.
 *  - ResizeObserver keeps the canvas sized.
 *  - Single rAF loop — no stacking on reopen.
 */

import { useEffect, useRef } from "react";

interface AudioVisualizerProps {
  stream: MediaStream | null;
  active: boolean;
  paused?: boolean;
  /** Increments on each new recording → clears columns. */
  resetKey?: number;
  height?: number;
}

// ── Colors (per spec) ──────────────────────────────────────────────
const PANEL_BG = "#fbfbfe";
const GUIDE_HALF = "#dcdcec"; // ±0.5
const GUIDE_QUARTER = "#ececf6"; // ±0.25
const CENTER_LINE = "#a9a9c9";
const PEAK_FILL = "#000080"; // navy peak envelope
const RMS_FILL = "#8a8ae0"; // periwinkle RMS body
const PLAYHEAD = "#1084d0";

// pixel:1 — backing store = cssWidth × cssHeight (1px columns).
// Upscaled visually is not needed at pixel:1, but we keep pixelated
// rendering so integer coordinates stay crisp.
const PUSH_INTERVAL = 0; // one column per animation frame (~16ms)

interface Column {
  max: number; // shaped max amplitude (0..1)
  min: number; // shaped min amplitude (0..1)
  rms: number; // shaped rms amplitude (0..1)
}

export function AudioVisualizer({
  stream,
  active,
  paused = false,
  resetKey = 0,
  height = 72,
}: AudioVisualizerProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const containerRef = useRef<HTMLDivElement | null>(null);

  // Audio nodes
  const analyserRef = useRef<AnalyserNode | null>(null);
  const audioCtxRef = useRef<AudioContext | null>(null);
  const sourceRef = useRef<MediaStreamAudioSourceNode | null>(null);

  // rAF handle
  const rafRef = useRef<number | null>(null);

  // Scrolling waveform columns
  const columnsRef = useRef<Column[]>([]);
  const prevMaxRef = useRef(0);
  const prevMinRef = useRef(0);
  const prevRmsRef = useRef(0);
  const lastPushRef = useRef(0);

  // Canvas dimensions
  const gridWRef = useRef(0);
  const gridHRef = useRef(0);

  // Pre-allocated time-domain buffer (sized to fftSize = 1024).
  const waveDataRef = useRef<Uint8Array<ArrayBuffer>>(
    new Uint8Array(new ArrayBuffer(1024)),
  );

  // Prop refs so the draw-loop effect (deps: []) always reads fresh values.
  const activeRef = useRef(active);
  activeRef.current = active;
  const pausedRef = useRef(paused);
  pausedRef.current = paused;

  // ── Audio setup — runs when stream arrives ────────────────────────
  useEffect(() => {
    if (!stream) return;

    const AudioCtx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext: typeof AudioContext })
        .webkitAudioContext;
    const ctx = new AudioCtx();

    // Mobile Chrome starts the context suspended.  Resume it — this runs
    // in the user-gesture chain (Record click → getUserMedia → stream).
    if (ctx.state === "suspended") {
      void ctx.resume();
    }

    const src = ctx.createMediaStreamSource(stream);
    const analyser = ctx.createAnalyser();
    analyser.fftSize = 1024;
    analyser.smoothingTimeConstant = 0; // raw, spiky
    src.connect(analyser);
    // NEVER connect to ctx.destination — prevents mic feedback.

    audioCtxRef.current = ctx;
    sourceRef.current = src;
    analyserRef.current = analyser;
    waveDataRef.current = new Uint8Array(
      new ArrayBuffer(analyser.fftSize),
    );

    return () => {
      // Only disconnect our nodes and close our context.
      // Do NOT stop stream tracks — MediaRecorder owns the stream.
      try {
        src.disconnect();
        analyser.disconnect();
      } catch {
        /* already disconnected */
      }
      void ctx.close();
      sourceRef.current = null;
      analyserRef.current = null;
      audioCtxRef.current = null;
    };
  }, [stream]);

  // ── Clear columns on new recording ────────────────────────────────
  useEffect(() => {
    columnsRef.current = [];
    prevMaxRef.current = 0;
    prevMinRef.current = 0;
    prevRmsRef.current = 0;
    lastPushRef.current = 0;
  }, [resetKey]);

  // ── Canvas sizing via ResizeObserver ──────────────────────────────
  useEffect(() => {
    const canvas = canvasRef.current;
    const container = containerRef.current;
    if (!canvas || !container) return;

    function resize() {
      if (!canvas || !container) return;
      const cssW = container.clientWidth;
      const w = Math.max(1, Math.floor(cssW));
      const h = Math.max(1, Math.floor(height));
      canvas.width = w;
      canvas.height = h;
      canvas.style.width = `${cssW}px`;
      canvas.style.height = `${height}px`;
      gridWRef.current = w;
      gridHRef.current = h;
      // Truncate columns if the grid got smaller.
      if (columnsRef.current.length > w) {
        columnsRef.current = columnsRef.current.slice(-w);
      }
    }

    resize();
    const ro = new ResizeObserver(resize);
    ro.observe(container);
    return () => ro.disconnect();
  }, [height]);

  // ── Shape helper ──────────────────────────────────────────────────
  // (min(1, dev*2.2))^0.7; blend 15% with previous; floor 0.008.
  function shape(dev: number, prev: number): number {
    const shaped = Math.pow(Math.min(1, dev * 2.2), 0.7);
    const blended = shaped * 0.85 + prev * 0.15;
    return Math.max(blended, 0.008);
  }

  // ── Draw loop — mounts once, reads everything from refs ───────────
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const rawCtx = canvas.getContext("2d");
    if (!rawCtx) return;
    // Capture in a const so TypeScript keeps the non-null narrowing
    // inside the loop closure.
    const ctx: CanvasRenderingContext2D = rawCtx;

    function loop() {
      const now = performance.now();
      const isActive = activeRef.current && !pausedRef.current;
      const analyser = analyserRef.current;

      // Read time-domain data and push one column per animation frame.
      if (isActive && analyser && now - lastPushRef.current >= PUSH_INTERVAL) {
        lastPushRef.current = now;
        analyser.getByteTimeDomainData(waveDataRef.current);
        const data = waveDataRef.current;
        const len = data.length;

        // True max, min, and RMS of the time-domain window.
        // Byte data is 0-255 centered at 128.  Convert to -1..1.
        let maxVal = 0; // most positive
        let minVal = 0; // most negative
        let sumSq = 0;
        for (let i = 0; i < len; i++) {
          const v = (data[i] - 128) / 128; // -1..1
          if (v > maxVal) maxVal = v;
          if (v < minVal) minVal = v;
          sumSq += v * v;
        }
        const rms = Math.sqrt(sumSq / len);

        // Shape each independently.
        const sMax = shape(maxVal, prevMaxRef.current);
        const sMin = shape(-minVal, prevMinRef.current); // minVal is negative
        const sRms = shape(rms, prevRmsRef.current);

        prevMaxRef.current = sMax;
        prevMinRef.current = sMin;
        prevRmsRef.current = sRms;

        // Fill left→right; scroll left when full.
        const gridW = gridWRef.current;
        const cols = columnsRef.current;
        if (cols.length >= gridW) {
          cols.shift();
        }
        cols.push({ max: sMax, min: sMin, rms: sRms });
      }

      // ── Render ──────────────────────────────────────────────────
      const w = gridWRef.current;
      const h = gridHRef.current;
      if (w < 1 || h < 1) {
        rafRef.current = requestAnimationFrame(loop);
        return;
      }

      const midY = h / 2;
      const halfH = h / 2;

      // Panel background — white
      ctx.fillStyle = PANEL_BG;
      ctx.fillRect(0, 0, w, h);

      // Horizontal guides at ±0.5
      ctx.fillStyle = GUIDE_HALF;
      const y50 = Math.round(midY - halfH * 0.5);
      const y_50 = Math.round(midY + halfH * 0.5);
      ctx.fillRect(0, y50, w, 1);
      ctx.fillRect(0, y_50, w, 1);

      // Horizontal guides at ±0.25
      ctx.fillStyle = GUIDE_QUARTER;
      const y25 = Math.round(midY - halfH * 0.25);
      const y_25 = Math.round(midY + halfH * 0.25);
      ctx.fillRect(0, y25, w, 1);
      ctx.fillRect(0, y_25, w, 1);

      // Center line
      ctx.fillStyle = CENTER_LINE;
      ctx.fillRect(0, Math.floor(midY), w, 1);

      // Waveform columns — two-tone Audacity look.
      const cols = columnsRef.current;
      for (let i = 0; i < cols.length; i++) {
        const col = cols[i];

        // Peak envelope: navy from -min to +max (asymmetric).
        const peakTop = Math.round(midY - col.max * halfH);
        const peakBottom = Math.round(midY + col.min * halfH);
        const peakH = peakBottom - peakTop;
        if (peakH >= 1) {
          ctx.fillStyle = PEAK_FILL;
          ctx.fillRect(i, peakTop, 1, peakH);
        }

        // RMS body: lighter periwinkle inside the envelope.
        const rmsTop = Math.round(midY - col.rms * halfH);
        const rmsBottom = Math.round(midY + col.rms * halfH);
        const rmsH = rmsBottom - rmsTop;
        if (rmsH >= 1) {
          ctx.fillStyle = RMS_FILL;
          ctx.fillRect(i, rmsTop, 1, rmsH);
        }
      }

      // Playhead: 1px blue at the write position
      const writePos = Math.min(cols.length, w - 1);
      ctx.fillStyle = PLAYHEAD;
      ctx.fillRect(writePos, 0, 1, h);

      rafRef.current = requestAnimationFrame(loop);
    }

    rafRef.current = requestAnimationFrame(loop);
    return () => {
      if (rafRef.current !== null) {
        cancelAnimationFrame(rafRef.current);
        rafRef.current = null;
      }
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []); // mount once — reads active/paused/analyser from refs

  return (
    <div ref={containerRef} className="win-viz-container">
      <canvas
        ref={canvasRef}
        className="win-viz-canvas"
        aria-label="Audio waveform"
        style={{
          width: "100%",
          height: `${height}px`,
          imageRendering: "pixelated",
        }}
      />
    </div>
  );
}
