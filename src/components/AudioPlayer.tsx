import { useEffect, useRef, useState } from "react";

function clock(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds < 0) return "0:00";
  const total = Math.floor(seconds);
  const mins = Math.floor(total / 60);
  const secs = total % 60;
  return `${mins}:${secs.toString().padStart(2, "0")}`;
}

function usable(value: number): boolean {
  return Number.isFinite(value) && value > 0;
}

/** Win98-skinned voice message player. Decryption happens upstream. */
export function AudioPlayer({
  src,
  knownDuration,
}: {
  src: string;
  knownDuration?: number | null;
}) {
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const [playing, setPlaying] = useState(false);
  const [current, setCurrent] = useState(0);
  const [duration, setDuration] = useState(usable(knownDuration ?? 0) ? knownDuration! : 0);

  useEffect(() => {
    setPlaying(false);
    setCurrent(0);
    setDuration(usable(knownDuration ?? 0) ? knownDuration! : 0);
  }, [src, knownDuration]);


  function toggle() {
    const node = audioRef.current;
    if (!node) return;
    if (node.paused) {
      void node.play();
    } else {
      node.pause();
    }
  }

  function seek(value: number) {
    const node = audioRef.current;
    if (!node) return;
    node.currentTime = value;
    setCurrent(value);
  }

  return (
    <div className="win-audio">
      <audio
        ref={audioRef}
        src={src}
        preload="metadata"
        onPlay={() => setPlaying(true)}
        onPause={() => setPlaying(false)}
        onEnded={() => {
          setPlaying(false);
          setCurrent(0);
        }}
        onTimeUpdate={(event) => setCurrent(event.currentTarget.currentTime)}
        onLoadedMetadata={(event) => {
          // Chromium reports Infinity/0 for MediaRecorder webm; prefer the recorded length.
          const value = event.currentTarget.duration;
          if (usable(value)) setDuration(value);
          else if (usable(knownDuration ?? 0)) setDuration(knownDuration!);
        }}
        onDurationChange={(event) => {
          const value = event.currentTarget.duration;
          if (usable(value)) setDuration(value);
        }}
      />
      <button type="button" onClick={toggle} aria-label={playing ? "Pause" : "Play"}>
        {playing ? "❚❚" : "▶"}
      </button>
      <input
        type="range"
        className="win-audio-seek"
        min={0}
        max={duration || 0}
        step={0.1}
        value={Math.min(current, duration || 0)}
        aria-label="Seek"
        onChange={(event) => seek(Number(event.target.value))}
      />
      <span className="win-audio-time">
        {clock(current)} / {clock(duration)}
      </span>
    </div>
  );
}
