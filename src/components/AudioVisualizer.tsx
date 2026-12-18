/**
 * Sound-Recorder-style pixel waveform visualizer.
 *
 * Renders a scrolling column-based waveform on a low-resolution canvas
 * (backing store = cssSize/3) upscaled with image-rendering: pixelated.
 *
 * AUDIO
 *  - Creates its own AudioContext + AnalyserNode from the recording stream.
 *  - Calls ctx.resume() — mobile Chrome starts suspended.
 *  - fftSize=2048, smoothingTimeConstant=0.55.
 *  - Reads getByteTimeDomainData every frame.
 *  - NEVER connects the mic to ctx.destination.
 *  - On cleanup: disconnects nodes + closes ctx + cancels rAF.
 *    Does NOT stop stream tracks — MediaRecorder owns the stream.
 *
 * RENDERING
 *  - Panel background #9a9a9a with grid lines and center line.
 *  - White (#f4f4f4) vertical bars mirrored around center, 1 low-res px wide.
 *  - Every ~45ms pushes one column with mandatory boost + floor so quiet
 *    speech fills >=25% of panel height — never a flat line.
 *  - Fills left-to-right, scrolls left when full.
 *  - Blue (#1084d0) 1px playhead at the write position.
 *
 * BEHAVIOR
 *  - Pause freezes columns; Resume continues; Stop keeps the waveform;
 *    Cancel / new recording clears it (via resetKey prop).
 *  - ResizeObserver keeps the canvas sized.
 *  - Single rAF loop — no stacking on reopen.
 */

import { useEffect, useRef } from "react";

interface AudioVisualizerProps {
  stream: MediaStream | null;
  active: boolean;
  paused?: boolean;
  /** Increments on each new recording -> clears columns. */
  resetKey?: number;
  height?: number;
}

// ── Colors (per spec) ──────────────────────────────────────────────
const PANEL_BG = "#9a9a9a";
const GRID_MINOR = "#909090"; // every 4 low-res px
const GRID_MAJOR = "#7a7a7a"; // every 20 low-res px
const CENTER_LINE = "#707070";
const WAVE_COLOR = "#f4f4f4";
const PLAYHEAD = "#1084d0";

// Backing store = cssSize / PIXEL_SCALE.  3 -> each pixel is 3x3 screen px.
const PIXEL_SCALE = 3;
// Column push interval (ms).
const PUSH_INTERVAL = 45;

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

  // Scrolling waveform columns (0..1 amplitude each)
  const columnsRef = useRef<number[]>([]);
  const prevColumnRef = useRef(0);
  const lastPushRef = useRef(0);

  // Low-res canvas dimensions
  const gridWRef = useRef(0);
  const gridHRef = useRef(0);

  // Pre-allocated time-domain buffer (sized to fftSize = 2048).
  // Backed by a real ArrayBuffer so getByteTimeDomainData accepts it.
  const waveDataRef = useRef<Uint8Array<ArrayBuffer>>(
    new Uint8Array(new ArrayBuffer(2048)),
  );

  // Prop refs so the draw-loop effect (deps: []) always reads fresh values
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
    // in the user-gesture chain (Record click -> getUserMedia -> stream).
    if (ctx.state === "suspended") {
      void ctx.resume();
    }

    const src = ctx.createMediaStreamSource(stream);
    const analyser = ctx.createAnalyser();
    analyser.fftSize = 2048;
    analyser.smoothingTimeConstant = 0.55;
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
    prevColumnRef.current = 0;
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
      const w = Math.max(1, Math.floor(cssW / PIXEL_SCALE));
      const h = Math.max(1, Math.floor(height / PIXEL_SCALE));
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

      // Read time-domain data every frame (per spec).
      if (isActive && analyser) {
        analyser.getByteTimeDomainData(waveDataRef.current);

        // Push one column every ~45ms.
        if (now - lastPushRef.current >= PUSH_INTERVAL) {
          lastPushRef.current = now;
          const data = waveDataRef.current;

          // peak = max(abs(sample - 128)) / 128
          let peak = 0;
          for (let i = 0; i < data.length; i++) {
            const v = data[i] - 128;
            if (v < 0) {
              if (-v > peak) peak = -v;
            } else {
              if (v > peak) peak = v;
            }
          }
          peak /= 128;

          // amp = min(1, peak * 2.4)
          const amp = Math.min(1, peak * 2.4);
          // shaped = amp^0.65
          const shaped = Math.pow(amp, 0.65);
          // column = max(shaped, previousColumn * 0.5, 0.045)
          const column = Math.max(shaped, prevColumnRef.current * 0.5, 0.045);
          prevColumnRef.current = column;

          // Fill left-to-right; scroll left when full.
          const gridW = gridWRef.current;
          const cols = columnsRef.current;
          if (cols.length >= gridW) {
            cols.shift();
          }
          cols.push(column);
        }
      }

      // ── Render ──────────────────────────────────────────────────
      const w = gridWRef.current;
      const h = gridHRef.current;
      if (w < 1 || h < 1) {
        rafRef.current = requestAnimationFrame(loop);
        return;
      }

      const midY = Math.floor(h / 2);

      // Panel background
      ctx.fillStyle = PANEL_BG;
      ctx.fillRect(0, 0, w, h);

      // Vertical grid lines: minor every 4px, major every 20px
      for (let x = 0; x < w; x += 4) {
        ctx.fillStyle = x % 20 === 0 ? GRID_MAJOR : GRID_MINOR;
        ctx.fillRect(x, 0, 1, h);
      }

      // Center line
      ctx.fillStyle = CENTER_LINE;
      ctx.fillRect(0, midY, w, 1);

      // Waveform: white vertical bars mirrored around center, 1 low-res px wide
      const cols = columnsRef.current;
      ctx.fillStyle = WAVE_COLOR;
      for (let i = 0; i < cols.length; i++) {
        const barH = Math.max(1, Math.round(cols[i] * (midY - 1)));
        // Upper half
        ctx.fillRect(i, midY - barH, 1, barH);
        // Lower half (mirrored)
        ctx.fillRect(i, midY + 1, 1, barH);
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
