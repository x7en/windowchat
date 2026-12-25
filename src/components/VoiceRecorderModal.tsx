import { useEffect, useRef, useState } from "react";

import { AudioPlayer } from "@/components/AudioPlayer";
import { AudioVisualizer } from "@/components/AudioVisualizer";
import { formatClock } from "@/lib/audioDuration";

interface VoiceRecorderModalProps {
  /** Called when the user sends a recording. Return false to signal failure
   *  (the modal stays open and reverts to preview state). */
  onSend: (blob: Blob, durationSeconds: number) => Promise<boolean>;
  onClose: () => void;
}

const MAX_SECONDS = 120;

type RecorderState =
  "idle" | "requesting" | "recording" | "paused" | "preview" | "sending" | "error";

export function VoiceRecorderModal({ onSend, onClose }: VoiceRecorderModalProps) {
  const [state, setState] = useState<RecorderState>("idle");
  const [seconds, setSeconds] = useState(0);
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const [recordedSeconds, setRecordedSeconds] = useState(0);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [stream, setStream] = useState<MediaStream | null>(null);
  // Increments on each new recording — passed to AudioVisualizer as resetKey
  // so it clears its waveform columns.
  const [recordId, setRecordId] = useState(0);

  const recorderRef = useRef<MediaRecorder | null>(null);
  const chunksRef = useRef<BlobPart[]>([]);
  const blobRef = useRef<Blob | null>(null);
  const timerRef = useRef<number | null>(null);
  // The live counter is the only reliable duration; webm metadata often lies.
  const secondsRef = useRef(0);
  // Measure from the wall clock: a 1 second interval starts late and drifts,
  // which is how a 3 second note ends up stored as 8.
  const startedAtRef = useRef(0);
  // Accumulated time when paused (so resume continues from where we left off).
  const pausedAccumRef = useRef(0);
  // Whether MediaRecorder supports pause()/resume().
  const canPauseRef = useRef(false);

  const paused = state === "paused";

  function elapsed(): number {
    if (!startedAtRef.current) return secondsRef.current;
    return pausedAccumRef.current + (performance.now() - startedAtRef.current) / 1000;
  }

  function stopTimer() {
    if (timerRef.current !== null) {
      window.clearInterval(timerRef.current);
      timerRef.current = null;
    }
  }

  function stopTracks() {
    recorderRef.current?.stream.getTracks().forEach((track) => track.stop());
    setStream(null);
  }

  useEffect(() => {
    return () => {
      stopTimer();
      stopTracks();
      if (previewUrl) URL.revokeObjectURL(previewUrl);
    };
  }, [previewUrl]);

  function resetPreview() {
    if (previewUrl) URL.revokeObjectURL(previewUrl);
    setPreviewUrl(null);
    blobRef.current = null;
    setRecordedSeconds(0);
    pausedAccumRef.current = 0;
  }

  function startTimer() {
    timerRef.current = window.setInterval(() => {
      const value = elapsed();
      setSeconds(value);
      if (value >= MAX_SECONDS) {
        stopRecording();
      }
    }, 250);
  }

  async function startRecording() {
    setErrorMsg(null);
    resetPreview();
    chunksRef.current = [];
    secondsRef.current = 0;
    pausedAccumRef.current = 0;
    startedAtRef.current = 0;
    setSeconds(0);
    // Clear the visualizer for the new recording.
    setRecordId((n) => n + 1);
    setState("requesting");

    try {
      const micStream = await navigator.mediaDevices.getUserMedia({ audio: true });
      setStream(micStream);
      const recorder = new MediaRecorder(micStream);
      recorderRef.current = recorder;
      canPauseRef.current =
        typeof recorder.pause === "function" && typeof recorder.resume === "function";

      recorder.ondataavailable = (event) => {
        if (event.data.size > 0) chunksRef.current.push(event.data);
      };
      recorder.onstop = () => {
        // G11: Freeze the measurement before anything else can overwrite it.
        // When paused, startedAtRef is 0, so elapsed() returns just
        // pausedAccumRef.current — the correct accumulated duration.
        // When recording, elapsed() returns pausedAccum + wall-clock delta.
        const measured = startedAtRef.current
          ? elapsed()
          : pausedAccumRef.current || secondsRef.current;
        stopTimer();
        stopTracks();
        startedAtRef.current = 0;
        secondsRef.current = Math.round(measured);
        // Use the recorder's actual MIME type — Chrome produces "video/webm"
        // even for audio-only recordings. Forcing "audio/webm" causes a
        // content-type mismatch error on upload.
        const actualMime = recorder.mimeType || "audio/webm";
        const blob = new Blob(chunksRef.current, { type: actualMime });
        blobRef.current = blob;
        setRecordedSeconds(secondsRef.current);
        setPreviewUrl(URL.createObjectURL(blob));
        setState("preview");
      };
      recorder.onpause = () => {
        // Accumulate elapsed time so resume continues correctly.
        if (startedAtRef.current) {
          pausedAccumRef.current += (performance.now() - startedAtRef.current) / 1000;
          startedAtRef.current = 0;
        }
        stopTimer();
        setState("paused");
      };
      recorder.onresume = () => {
        startedAtRef.current = performance.now();
        setState("recording");
        startTimer();
      };

      recorder.start();
      startedAtRef.current = performance.now();
      setState("recording");
      startTimer();
    } catch (err) {
      const msg =
        err instanceof Error && err.name === "NotAllowedError"
          ? "Microphone access was denied. Allow microphone permission in your browser and try again."
          : "Microphone unavailable. Check your browser settings and try again.";
      setErrorMsg(msg);
      setState("error");
    }
  }

  function stopRecording() {
    recorderRef.current?.stop();
  }

  function pauseRecording() {
    if (!canPauseRef.current) return;
    recorderRef.current?.pause();
  }

  function resumeRecording() {
    recorderRef.current?.resume();
  }

  async function handleSend() {
    if (!blobRef.current) return;
    setState("sending");
    try {
      const ok = await onSend(blobRef.current, Math.round(recordedSeconds));
      if (ok) {
        // Success — the parent will close the modal via onClose.
        return;
      }
      // Failure — revert to preview so the user can retry.
      setErrorMsg("Upload failed. Please try again.");
      setState("error");
    } catch {
      setErrorMsg("Upload failed. Please try again.");
      setState("error");
    }
  }

  // ── Derived display values ────────────────────────────────────────
  const statusText = (() => {
    switch (state) {
      case "idle":
        return "Ready to record (2 minute limit).";
      case "requesting":
        return "Requesting microphone permission…";
      case "recording":
        return `Recording — ${formatClock(seconds)}`;
      case "paused":
        return `Paused — ${formatClock(seconds)}`;
      case "preview":
        return "Review your voice message.";
      case "sending":
        return "Sending…";
      case "error":
        return errorMsg ?? "An error occurred.";
    }
  })();

  // Show the visualizer during recording, paused, and preview (Stop keeps
  // the waveform).  Cancel / new recording clears it via resetKey.
  const showVisualizer = state === "recording" || state === "paused" || state === "preview";
  const isBusy = state === "requesting" || state === "sending";

  return (
    <div className="win-overlay" role="dialog" aria-label="Voice message">
      <div className="window win-recorder">
        <div className="title-bar">
          <div className="title-bar-text">Sound Recorder</div>
          <div className="title-bar-controls">
            <button aria-label="Close" type="button" onClick={onClose} disabled={isBusy} />
          </div>
        </div>
        <div className="window-body">
          {/* Status / timer text */}
          <div className="win-rec-status">
            <span
              className={`win-rec-indicator ${
                state === "recording"
                  ? "rec"
                  : state === "paused"
                    ? "paused"
                    : state === "sending"
                      ? "sending"
                      : ""
              }`}
            >
              {state === "recording"
                ? "●"
                : state === "paused"
                  ? "❚❚"
                  : state === "sending"
                    ? "↑"
                    : state === "requesting"
                      ? "◌"
                      : ""}
            </span>
            <span className="win-rec-status-text">{statusText}</span>
          </div>

          {/* Live visualizer */}
          {showVisualizer ? (
            <AudioVisualizer
              stream={stream}
              active={state === "recording"}
              paused={paused}
              resetKey={recordId}
              blob={state === "preview" ? blobRef.current : null}
              height={72}
            />
          ) : null}

          {/* Sending overlay */}
          {state === "sending" ? (
            <div className="win-rec-sending">
              <div className="win-rec-spinner" />
              <span>Sending voice message…</span>
            </div>
          ) : null}

          {/* Error */}
          {state === "error" ? (
            <p role="alert" className="win-error">
              {errorMsg}
            </p>
          ) : null}

          {/* Playback preview */}
          {state === "preview" && previewUrl ? (
            <AudioPlayer src={previewUrl} knownDuration={recordedSeconds} />
          ) : null}

          {/* Action buttons */}
          <div className="win-dialog-actions">
            {state === "recording" ? (
              <>
                {canPauseRef.current ? (
                  <button type="button" onClick={pauseRecording}>
                    Pause
                  </button>
                ) : null}
                <button type="button" className="default" onClick={stopRecording}>
                  Stop
                </button>
              </>
            ) : state === "paused" ? (
              <>
                <button type="button" onClick={resumeRecording}>
                  Resume
                </button>
                <button type="button" className="default" onClick={stopRecording}>
                  Stop
                </button>
              </>
            ) : state === "preview" ? (
              <>
                <button type="button" onClick={startRecording}>
                  Re-record
                </button>
                <button type="button" className="default" onClick={handleSend}>
                  Send
                </button>
              </>
            ) : state === "error" ? (
              <button type="button" className="default" onClick={startRecording}>
                Try Again
              </button>
            ) : state === "idle" ? (
              <button type="button" className="default" onClick={startRecording}>
                Record
              </button>
            ) : null}
            {/* Cancel is always available except during sending */}
            {state !== "sending" ? (
              <button type="button" onClick={onClose}>
                Cancel
              </button>
            ) : null}
          </div>
        </div>
        <div className="status-bar">
          <p className="status-bar-field">
            {state === "recording" || state === "paused"
              ? formatClock(seconds)
              : state === "preview"
                ? formatClock(recordedSeconds)
                : "00:00"}
          </p>
          <p className="status-bar-field">
            {state === "sending" ? "Uploading…" : "Encrypted before upload"}
          </p>
        </div>
      </div>
    </div>
  );
}
