import { useEffect, useRef, useState } from "react";

import { AudioPlayer } from "@/components/AudioPlayer";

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

  const recorderRef = useRef<MediaRecorder | null>(null);
  const chunksRef = useRef<BlobPart[]>([]);
  const blobRef = useRef<Blob | null>(null);
  const timerRef = useRef<number | null>(null);
  // The live counter is the only reliable duration; webm metadata often lies.
  const secondsRef = useRef(0);

  function stopTimer() {
    if (timerRef.current !== null) {
      window.clearInterval(timerRef.current);
      timerRef.current = null;
    }
  }

  function stopTracks() {
    recorderRef.current?.stream.getTracks().forEach((track) => track.stop());
  }

  useEffect(() => {
    return () => {
      stopTimer();
      stopTracks();
      if (previewUrl) URL.revokeObjectURL(previewUrl);
    };
  }, [previewUrl]);

  async function startRecording() {
    setError(null);
    if (previewUrl) URL.revokeObjectURL(previewUrl);
    setPreviewUrl(null);
    blobRef.current = null;
    chunksRef.current = [];
    secondsRef.current = 0;
    setRecordedSeconds(0);
    setSeconds(0);

    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const recorder = new MediaRecorder(stream);
      recorderRef.current = recorder;

      recorder.ondataavailable = (event) => {
        if (event.data.size > 0) chunksRef.current.push(event.data);
      };
      recorder.onstop = () => {
        stopTimer();
        stopTracks();
        const blob = new Blob(chunksRef.current, { type: "audio/webm" });
        blobRef.current = blob;
        setRecordedSeconds(secondsRef.current);
        setPreviewUrl(URL.createObjectURL(blob));
        setRecording(false);
      };

      recorder.start();
      setRecording(true);
      timerRef.current = window.setInterval(() => {
        setSeconds((value) => {
          const next = value + 1;
          secondsRef.current = next;
          if (next >= MAX_SECONDS) recorderRef.current?.stop();
          return next;
        });
      }, 1000);
    } catch {
      setError("Microphone unavailable. Check browser permissions and try again.");
    }
  }

  function stopRecording() {
    recorderRef.current?.stop();
  }

  function handleSend() {
    if (!blobRef.current) return;
    onSend(blobRef.current, recordedSeconds || secondsRef.current);
  }

  const clock = `${String(Math.floor(seconds / 60)).padStart(2, "0")}:${String(seconds % 60).padStart(2, "0")}`;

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
              ? `● Recording… ${clock}`
              : previewUrl
                ? "Review your voice message."
                : "Ready to record (2 minute limit)."}
          </p>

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
          <p className="status-bar-field">{recording ? clock : "Stopped"}</p>
          <p className="status-bar-field">Encrypted before upload</p>
        </div>
      </div>
    </div>
  );
}
