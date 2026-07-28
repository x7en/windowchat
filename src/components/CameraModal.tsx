import { useCallback, useEffect, useRef, useState } from "react";

interface CameraModalProps {
  onCapture: (blob: Blob) => void;
  onClose: () => void;
}

const MAX_DIMENSION = 1280;

export function CameraModal({ onCapture, onClose }: CameraModalProps) {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const [facingMode, setFacingMode] = useState<"user" | "environment">("user");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const stopStream = useCallback(() => {
    streamRef.current?.getTracks().forEach((track) => track.stop());
    streamRef.current = null;
    if (videoRef.current) videoRef.current.srcObject = null;
  }, []);

  useEffect(() => {
    let cancelled = false;

    async function start() {
      setError(null);
      try {
        const stream = await navigator.mediaDevices.getUserMedia({
          video: { facingMode },
          audio: false,
        });
        if (cancelled) {
          stream.getTracks().forEach((track) => track.stop());
          return;
        }
        streamRef.current = stream;
        if (videoRef.current) {
          videoRef.current.srcObject = stream;
          await videoRef.current.play().catch(() => undefined);
        }
      } catch {
        if (!cancelled) setError("Camera unavailable. Check browser permissions and try again.");
      }
    }

    start();

    return () => {
      cancelled = true;
      stopStream();
    };
  }, [facingMode, stopStream]);

  async function handleSnap() {
    const video = videoRef.current;
    if (!video || !video.videoWidth) return;
    setBusy(true);

    const scale = Math.min(1, MAX_DIMENSION / Math.max(video.videoWidth, video.videoHeight));
    const canvas = document.createElement("canvas");
    canvas.width = Math.round(video.videoWidth * scale);
    canvas.height = Math.round(video.videoHeight * scale);

    const context = canvas.getContext("2d");
    if (!context) {
      setBusy(false);
      return;
    }
    context.drawImage(video, 0, 0, canvas.width, canvas.height);

    const blob = await new Promise<Blob | null>((resolve) =>
      canvas.toBlob(resolve, "image/jpeg", 0.8),
    );

    stopStream();
    setBusy(false);

    if (blob) {
      onCapture(blob);
    } else {
      setError("Could not capture the photo. Try again.");
    }
  }

  return (
    <div className="win-overlay" role="dialog" aria-label="Take snapshot">
      <div className="window win-camera">
        <div className="title-bar">
          <div className="title-bar-text">Camera - Snapshot</div>
          <div className="title-bar-controls">
            <button
              aria-label="Close"
              type="button"
              onClick={() => {
                stopStream();
                onClose();
              }}
            />
          </div>
        </div>
        <div className="window-body">
          {error ? (
            <p role="alert" className="win-error">
              {error}
            </p>
          ) : null}
          <div className="win-camera-stage">
            <video ref={videoRef} playsInline autoPlay muted />
          </div>
          <div className="win-dialog-actions">
            <button type="button" onClick={handleSnap} disabled={busy || !!error}>
              {busy ? "Working..." : "Snap Photo"}
            </button>
            <button
              type="button"
              onClick={() => setFacingMode((mode) => (mode === "user" ? "environment" : "user"))}
            >
              Switch Camera
            </button>
            <button
              type="button"
              onClick={() => {
                stopStream();
                onClose();
              }}
            >
              Cancel
            </button>
          </div>
          <p className="win-hint">Photos stay in memory and are never saved to your device.</p>
        </div>
      </div>
    </div>
  );
}
