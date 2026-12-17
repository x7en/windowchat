import { useEffect, useRef, useState } from "react";

import { AudioPlayer } from "@/components/AudioPlayer";
import { AudioVisualizer } from "@/components/AudioVisualizer";
import { formatClock } from "@/lib/audioDuration";

interface VoiceRecorderModalProps {
  onSend: (blob: Blob, durationSeconds: number) => void;
  onClose: () => void;
}

const MAX_SECONDS = 120;

export function VoiceRecorderModal({ onSend, onClose }: VoiceRecorderModalProps) {
  const [error, setError] = useState<string | null>(null);
  const [recording, setRecording] = useState(false);
  const [seconds, setSeconds] = useState(0);
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const [recordedSeconds, setRecordedSeconds] = useState(0);
  const [stream, setStream] = useState<MediaStream | null>(null);

  const recorderRef = useRef<MediaRecorder | null>(null);
  const chunksRef = useRef<BlobPart[]>([]);
  const blobRef = useRef<Blob | null>(null);
  const timerRef = useRef<number | null>(null);
  // The live counter is the only reliable duration; webm metadata often lies.
  const secondsRef = useRef(0);
  // Measure from the wall clock: a 1 second interval starts late and drifts,
  // which is how a 3 second note ends up stored as 8.
  const startedAtRef = useRef(0);

  function elapsed(): number {
    if (!startedAtRef.current) return secondsRef.current;
    return (performance.now() - startedAtRef.current) / 1000;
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
  }

  async function startRecording() {
    setError(null);
    resetPreview();
    chunksRef.current = [];
    secondsRef.current = 0;
    startedAtRef.current = 0;
    setSeconds(0);

    try {
      const micStream = await navigator.mediaDevices.getUserMedia({ audio: true });
      setStream(micStream);
      const recorder = new MediaRecorder(micStream);
      recorderRef.current = recorder;

      recorder.ondataavailable = (event) => {
        if (event.data.size > 0) chunksRef.current.push(event.data);
      };
      recorder.onstop = () => {
        // Freeze the measurement before anything else can overwrite it.
        const measured = startedAtRef.current ? elapsed() : secondsRef.current;
        stopTimer();
        stopTracks();
        startedAtRef.current = 0;
        secondsRef.current = Math.round(measured);
        const blob = new Blob(chunksRef.current, { type: "audio/webm" });
        blobRef.current = blob;
        setRecordedSeconds(secondsRef.current);
        setPreviewUrl(URL.createObjectURL(blob));
        setRecording(false);
      };

      recorder.start();
      startedAtRef.current = performance.now();
      setRecording(true);
      timerRef.current = window.setInterval(() => {
        const value = elapsed();
        setSeconds(value);
        if (value >= MAX_SECONDS) recorderRef.current?.stop();
      }, 250);
    } catch {
      setError("Microphone unavailable. Check browser permissions and try again.");
    }
  }

  function stopRecording() {
    recorderRef.current?.stop();
  }

  function handleSend() {
    if (!blobRef.current) return;
    onSend(blobRef.current, Math.round(recordedSeconds));
  }

  return (
    <div className="win-overlay" role="dialog" aria-label="Voice message">
      <div className="window win-preview">
        <div className="title-bar">
          <div className="title-bar-text">Sound Recorder</div>
          <div className="title-bar-controls">
            <button aria-label="Close" type="button" onClick={onClose} />
          </div>
        </div>
        <div className="window-body">
          {error ? (
            <p role="alert" className="win-error">
              {error}
            </p>
          ) : null}

          <p style={{ marginTop: 0 }}>
            {recording
              ? `● Recording… ${formatClock(seconds)}`
              : previewUrl
                ? "Review your voice message."
                : "Ready to record (2 minute limit)."}
          </p>

          {recording ? (
            <div className="win-visualizer-row">
              <AudioVisualizer stream={stream} active={recording} segments={20} />
            </div>
          ) : null}

          {previewUrl ? <AudioPlayer src={previewUrl} knownDuration={recordedSeconds} /> : null}

          <div className="win-dialog-actions">
            {recording ? (
              <button type="button" onClick={stopRecording}>
                Stop
              </button>
            ) : (
              <button type="button" onClick={startRecording}>
                {previewUrl ? "Re-record" : "Record"}
              </button>
            )}
            <button type="button" disabled={!previewUrl || recording} onClick={handleSend}>
              Send
            </button>
            <button type="button" onClick={onClose}>
              Cancel
            </button>
          </div>
        </div>
        <div className="status-bar">
          <p className="status-bar-field">{recording ? formatClock(seconds) : "Stopped"}</p>
          <p className="status-bar-field">Encrypted before upload</p>
        </div>
      </div>
    </div>
  );
}
