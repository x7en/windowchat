/**
 * Win95 CD Player reference visualizer — raw-sample min/max per pixel column.
 *
 * SINGLE TONE: navy #000080.  No second RMS tone, no edge caps, no rounded
 * bars, no LED meters, no demo UI.  Window chrome / buttons / timer / status
 * bar are untouched (owned by VoiceRecorderModal).
 *
 * WHY THIS WORKS (vs. previous smoothed-amplitude attempts that blob):
 *  - Taps raw PCM via ScriptProcessorNode into a ring buffer.
 *  - Aggregates TRUE max, min, and RMS from raw PCM per column.
 *  - No analyser smoothing, no blend/decay between columns, no floor boost.
 *  - Auto-normalize with decaying peak (instant attack, ~3s release).
 *  - After Stop, renders the WHOLE decoded buffer per-pixel min/max overview.
 *
 * AUDIO TAP
 *  - src = createMediaStreamSource(stream)
 *    → ScriptProcessorNode(1024,1,1) → gain(0) → destination (silent, keeps
 *      the node alive so onaudioprocess fires).
 *  - Copy inputBuffer channel 0 into a Float32 ring buffer (~2 seconds).
 *  - Fallback: analyser fftSize=2048, smoothingTimeConstant=0 ONLY if
 *    ScriptProcessor is unavailable.
 *  - NEVER connects mic directly to destination.  gain(0) = silent.
 *  - On cleanup: disconnect nodes + close ctx + cancel rAF.
 *    Does NOT stop stream tracks — MediaRecorder owns the stream.
 *
 * COLUMNS
 *  - samplesPerCol = round(sampleRate * msPerCol / 1000), msPerCol = 8
 *    (125 columns/sec).
 *  - Each rAF, consume exactly the samples written since last frame and
 *    aggregate each column's TRUE max, min and RMS from raw PCM.
 *
 * MAPPING
 *  - norm = max(norm * 0.5^(msPerCol/3000), colPeak)
 *  - scale = 0.8 / norm * gain
 *  - height = round(pow(min(1, dev*scale), 0.9) * (halfHeight-2)), min 1px.
 *  - Silence = 1px hairline.  Quiet speech 10-25%, loud 60-90%.
 *
 * RENDER
 *  - 1px columns (canvas backing = CSS size, image-rendering: pixelated).
 *  - Fill navy #000080 from -min to +max (asymmetric, organic).
 *  - Panel graphite #909090; vertical grid minor every 10px #878787 / major
 *    every 50px #787878; faint horizontal minor grid; center hairline #6e6e6e.
 *  - Played region same navy #000080.  Scroll left when full.
 *  - 1px #1084d0 playhead at write position.
 *  - After Stop: render whole decoded buffer per-pixel min/max (overview).
 *
 * BEHAVIOR
 *  - Pause freezes; Stop keeps waveform + overview; Cancel/new clears.
 *  - ResizeObserver keeps sizing.  Single rAF loop — no stacking on reopen.
 */

import { useEffect, useRef } from "react";

interface AudioVisualizerProps {
  stream: MediaStream | null;
  active: boolean;
  paused?: boolean;
  /** Increments on each new recording → clears columns. */
  resetKey?: number;
  /** When set (preview/stop state), render overview from this blob. */
  blob?: Blob | null;
  height?: number;
}

// ── Win95 CD Player palette ────────────────────────────────────────
const PANEL_BG = "#909090";
const GRID_MINOR = "#878787"; // vertical every 10px
const GRID_MAJOR = "#787878"; // vertical every 50px
const GRID_HORIZ = "#888888"; // faint horizontal minor
const CENTER_LINE = "#6e6e6e";
const PLAYED = "#000080"; // played region — same navy as live waveform
const WAVE = "#000080"; // navy single tone
const PLAYHEAD = "#1084d0";

const MS_PER_COL = 8; // 125 columns/sec
const GAIN = 1.0;
const RING_SECONDS = 2;

interface Column {
  max: number; // 0..1 (positive half)
  min: number; // 0..1 (negative half, stored positive)
  rms: number; // 0..1
}

export function AudioVisualizer({
  stream,
  active,
  paused = false,
  resetKey = 0,
  blob = null,
  height = 72,
}: AudioVisualizerProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const containerRef = useRef<HTMLDivElement | null>(null);

  // Audio nodes
  const audioCtxRef = useRef<AudioContext | null>(null);
  const sourceRef = useRef<MediaStreamAudioSourceNode | null>(null);
  const scriptRef = useRef<ScriptProcessorNode | null>(null);
  const gainRef = useRef<GainNode | null>(null);
  const analyserRef = useRef<AnalyserNode | null>(null);
  const useAnalyserRef = useRef(false);

  // rAF handle
  const rafRef = useRef<number | null>(null);

  // Ring buffer for raw PCM
  const ringRef = useRef<Float32Array | null>(null);
  const ringWriteRef = useRef(0); // write index
  const ringReadRef = useRef(0); // read index (samples consumed)
  const sampleRateRef = useRef(44100);
  const samplesPerColRef = useRef(1);

  // Scrolling waveform columns
  const columnsRef = useRef<Column[]>([]);
  const normRef = useRef(0); // auto-normalize decaying peak
  const lastConsumeRef = useRef(0);

  // Analyser fallback buffer
  const waveDataRef = useRef<Uint8Array<ArrayBuffer>>(
    new Uint8Array(new ArrayBuffer(2048)),
  );

  // Overview data (decoded after stop)
  const overviewRef = useRef<Column[] | null>(null);
  const blobRef = useRef<Blob | null>(null);
  blobRef.current = blob;

  // Canvas dimensions
  const gridWRef = useRef(0);
  const gridHRef = useRef(0);

  // Prop refs so the draw-loop effect (deps: []) always reads fresh values.
  const activeRef = useRef(active);
  activeRef.current = active;
  const pausedRef = useRef(paused);
  pausedRef.current = paused;
  const blobUrlRef = useRef<string | null>(null);

  // ── Audio setup — runs when stream arrives ────────────────────────
  useEffect(() => {
    if (!stream) return;

    const AudioCtx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext: typeof AudioContext })
        .webkitAudioContext;
    const ctx = new AudioCtx();

    if (ctx.state === "suspended") {
      void ctx.resume();
    }

    const src = ctx.createMediaStreamSource(stream);
    sampleRateRef.current = ctx.sampleRate || 44100;
    const ringLen = Math.floor(sampleRateRef.current * RING_SECONDS);
    ringRef.current = new Float32Array(ringLen);
    ringWriteRef.current = 0;
    ringReadRef.current = 0;
    samplesPerColRef.current = Math.max(
      1,
      Math.round((sampleRateRef.current * MS_PER_COL) / 1000),
    );

    // Primary tap: ScriptProcessorNode(1024, 1, 1) → gain(0) → destination.
    // gain(0) = silent.  Connecting to destination keeps the node alive
    // so onaudioprocess fires.  Mic audio is never actually heard.
    let scriptNode: ScriptProcessorNode | null = null;
    let gainNode: GainNode | null = null;
    let analyser: AnalyserNode | null = null;

    try {
      scriptNode = ctx.createScriptProcessor(1024, 1, 1);
      gainNode = ctx.createGain();
      gainNode.gain.value = 0; // silent

      scriptNode.onaudioprocess = (e) => {
        const input = e.inputBuffer.getChannelData(0);
        const ring = ringRef.current;
        if (!ring) return;
        const len = input.length;
        let w = ringWriteRef.current;
        for (let i = 0; i < len; i++) {
          ring[w] = input[i];
          w++;
          if (w >= ring.length) w = 0;
        }
        ringWriteRef.current = w;
      };

      src.connect(scriptNode);
      scriptNode.connect(gainNode);
      gainNode.connect(ctx.destination);
      useAnalyserRef.current = false;
    } catch {
      // Fallback: analyser only if ScriptProcessor is unavailable.
      analyser = ctx.createAnalyser();
      analyser.fftSize = 2048;
      analyser.smoothingTimeConstant = 0; // raw
      src.connect(analyser);
      useAnalyserRef.current = true;
    }

    audioCtxRef.current = ctx;
    sourceRef.current = src;
    scriptRef.current = scriptNode;
    gainRef.current = gainNode;
    analyserRef.current = analyser;
    overviewRef.current = null; // clear overview when new stream

    return () => {
      try {
        src.disconnect();
        if (scriptNode) scriptNode.disconnect();
        if (gainNode) gainNode.disconnect();
        if (analyser) analyser.disconnect();
      } catch {
        /* already disconnected */
      }
      void ctx.close();
      sourceRef.current = null;
      scriptRef.current = null;
      gainRef.current = null;
      analyserRef.current = null;
      audioCtxRef.current = null;
    };
  }, [stream]);

  // ── Clear columns on new recording ────────────────────────────────
  useEffect(() => {
    columnsRef.current = [];
    normRef.current = 0;
    lastConsumeRef.current = 0;
    ringWriteRef.current = 0;
    ringReadRef.current = 0;
    overviewRef.current = null;
  }, [resetKey]);

  // ── Decode blob → overview columns (after Stop) ───────────────────
  useEffect(() => {
    if (!blob) {
      overviewRef.current = null;
      return;
    }
    let cancelled = false;

    const AudioCtx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext: typeof AudioContext })
        .webkitAudioContext;

    (async () => {
      try {
        const arrayBuf = await blob.arrayBuffer();
        const ctx = new AudioCtx();
        const decoded = await ctx.decodeAudioData(arrayBuf);
        void ctx.close();
        if (cancelled) return;

        const channelData = decoded.getChannelData(0);
        const totalSamples = channelData.length;
        const w = gridWRef.current || 1;
        // One overview column per canvas pixel.
        const samplesPerPixel = Math.max(1, Math.floor(totalSamples / w));
        const cols: Column[] = [];
        let globalPeak = 0.0001;

        for (let px = 0; px < w; px++) {
          const start = px * samplesPerPixel;
          const end = Math.min(start + samplesPerPixel, totalSamples);
          let max = 0;
          let min = 0;
          let sumSq = 0;
          const count = end - start;
          if (count <= 0) {
            cols.push({ max: 0, min: 0, rms: 0 });
            continue;
          }
          for (let i = start; i < end; i++) {
            const s = channelData[i];
            if (s > max) max = s;
            if (s < min) min = s;
            sumSq += s * s;
          }
          const rms = Math.sqrt(sumSq / count);
          if (max > globalPeak) globalPeak = max;
          if (-min > globalPeak) globalPeak = -min;
          cols.push({ max, min: -min, rms });
        }

        // Normalize overview.
        const scale = 0.8 / globalPeak;
        for (let i = 0; i < cols.length; i++) {
          cols[i].max = Math.min(1, cols[i].max * scale);
          cols[i].min = Math.min(1, cols[i].min * scale);
          cols[i].rms = Math.min(1, cols[i].rms * scale);
        }

        if (!cancelled) overviewRef.current = cols;
      } catch {
        // decodeAudioData can fail for some webm codecs; overview is
        // optional — the live columns remain.
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [blob]);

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
    const ctx: CanvasRenderingContext2D = rawCtx;

    function loop() {
      const w = gridWRef.current;
      const h = gridHRef.current;
      if (w < 1 || h < 1) {
        rafRef.current = requestAnimationFrame(loop);
        return;
      }

      const midY = h / 2;
      const halfH = h / 2;
      const halfMinus = Math.max(1, halfH - 2);

      // ── Consume ring buffer → columns (when active) ─────────────
      const isActive = activeRef.current && !pausedRef.current;
      const ring = ringRef.current;

      if (isActive) {
        const ringLen = ring ? ring.length : 0;
        const samplesPerCol = samplesPerColRef.current;
        const writeIdx = ringWriteRef.current;
        let readIdx = ringReadRef.current;

        // Count available samples.
        let available = writeIdx - readIdx;
        if (available < 0) available += ringLen;

        if (ring && available >= samplesPerCol) {
          const numCols = Math.floor(available / samplesPerCol);
          const gridW = gridWRef.current;
          const cols = columnsRef.current;
          const decayFactor = Math.pow(0.5, MS_PER_COL / 3000);

          for (let c = 0; c < numCols; c++) {
            let max = 0;
            let min = 0;
            let sumSq = 0;
            for (let s = 0; s < samplesPerCol; s++) {
              const v = ring[readIdx];
              if (v > max) max = v;
              if (v < min) min = v;
              sumSq += v * v;
              readIdx++;
              if (readIdx >= ringLen) readIdx = 0;
            }
            const rms = Math.sqrt(sumSq / samplesPerCol);
            const colPeak = Math.max(max, -min);

            // Auto-normalize: decaying peak with instant attack.
            normRef.current = Math.max(
              normRef.current * decayFactor,
              colPeak,
            );
            const scale = 0.8 / Math.max(0.0001, normRef.current) * GAIN;

            const sMax = Math.min(1, max * scale);
            const sMin = Math.min(1, -min * scale);
            const sRms = Math.min(1, rms * scale);

            if (cols.length >= gridW) cols.shift();
            cols.push({ max: sMax, min: sMin, rms: sRms });
          }
          ringReadRef.current = readIdx;
        } else if (useAnalyserRef.current) {
          // Analyser fallback.
          const analyser = analyserRef.current;
          if (analyser) {
            analyser.getByteTimeDomainData(waveDataRef.current);
            const data = waveDataRef.current;
            const len = data.length;
            let max = 0;
            let min = 0;
            let sumSq = 0;
            for (let i = 0; i < len; i++) {
              const v = (data[i] - 128) / 128;
              if (v > max) max = v;
              if (v < min) min = v;
              sumSq += v * v;
            }
            const rms = Math.sqrt(sumSq / len);
            const colPeak = Math.max(max, -min);
            const decayFactor = Math.pow(0.5, MS_PER_COL / 3000);
            normRef.current = Math.max(
              normRef.current * decayFactor,
              colPeak,
            );
            const scale = 0.8 / Math.max(0.0001, normRef.current) * GAIN;
            const sMax = Math.min(1, max * scale);
            const sMin = Math.min(1, -min * scale);
            const sRms = Math.min(1, rms * scale);
            const gridW = gridWRef.current;
            const cols = columnsRef.current;
            if (cols.length >= gridW) cols.shift();
            cols.push({ max: sMax, min: sMin, rms: sRms });
          }
        }
      }

      // ── Render panel ────────────────────────────────────────────
      ctx.fillStyle = PANEL_BG;
      ctx.fillRect(0, 0, w, h);

      // Faint horizontal minor grid (every 8px).
      ctx.fillStyle = GRID_HORIZ;
      for (let y = 8; y < h; y += 8) {
        if (Math.abs(y - midY) < 1) continue; // skip center
        ctx.fillRect(0, y, w, 1);
      }

      // Vertical grid: minor every 10px, major every 50px.
      for (let x = 0; x < w; x += 10) {
        ctx.fillStyle = x % 50 === 0 ? GRID_MAJOR : GRID_MINOR;
        ctx.fillRect(x, 0, 1, h);
      }

      // Center hairline.
      ctx.fillStyle = CENTER_LINE;
      ctx.fillRect(0, Math.floor(midY), w, 1);

      // ── Render waveform ─────────────────────────────────────────
      // Decide what to render: overview (after stop) or live columns.
      const overview = overviewRef.current;
      const renderOverview = overview !== null && !isActive;
      const cols = renderOverview && overview ? overview : columnsRef.current;
      const colCount = Math.min(cols.length, w);
      const writePos = Math.min(cols.length, w - 1);

      for (let i = 0; i < colCount; i++) {
        const col = cols[i];

        // Curve: pow(dev, 0.9) — near-linear, preserves spikes.
        const shapedMax = Math.pow(col.max, 0.9);
        const shapedMin = Math.pow(col.min, 0.9);

        const barH = Math.round(shapedMax * halfMinus);
        const barHNeg = Math.round(shapedMin * halfMinus);
        const peakTop = Math.round(midY) - Math.max(1, barH);
        const peakBottom = Math.round(midY) + Math.max(1, barHNeg);
        const peakH = peakBottom - peakTop;

        if (peakH >= 1) {
          // Played region (left of playhead) vs. live region.
          if (!renderOverview && i < writePos) {
            ctx.fillStyle = PLAYED;
          } else {
            ctx.fillStyle = WAVE;
          }
          ctx.fillRect(i, peakTop, 1, peakH);
        } else {
          // Silence: 1px hairline at center.
          ctx.fillStyle = WAVE;
          ctx.fillRect(i, Math.floor(midY), 1, 1);
        }
      }

      // Playhead (only during live recording, not overview).
      if (!renderOverview) {
        ctx.fillStyle = PLAYHEAD;
        ctx.fillRect(writePos, 0, 1, h);
      }

      rafRef.current = requestAnimationFrame(loop);
    }

    rafRef.current = requestAnimationFrame(loop);
    return () => {
      if (rafRef.current !== null) {
        cancelAnimationFrame(rafRef.current);
        rafRef.current = null;
      }
      if (blobUrlRef.current) {
        URL.revokeObjectURL(blobUrlRef.current);
        blobUrlRef.current = null;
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
