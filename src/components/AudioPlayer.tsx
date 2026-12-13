import { useEffect, useRef, useState } from "react";

import { formatClock, isPlausibleDuration, resolveDuration } from "@/lib/audioDuration";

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
  const [mediaDuration, setMediaDuration] = useState(0);
  const [duration, setDuration] = useState(resolveDuration(knownDuration, 0));

  useEffect(() => {
    setPlaying(false);
    setCurrent(0);
    setMediaDuration(0);
    setDuration(resolveDuration(knownDuration, 0));
  }, [src, knownDuration]);

  // The measured length always wins: webm from MediaRecorder carries no duration
  // header, so Chrome guesses from the bitrate and can claim minutes for seconds.
  useEffect(() => {
    setDuration(resolveDuration(knownDuration, mediaDuration));
  }, [knownDuration, mediaDuration]);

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

  const total = duration || mediaDuration || 0;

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
          const value = event.currentTarget.duration;
          setMediaDuration(isPlausibleDuration(value) ? value : 0);
        }}
        onDurationChange={(event) => {
          const value = event.currentTarget.duration;
          setMediaDuration(isPlausibleDuration(value) ? value : 0);
        }}
      />
      <button type="button" onClick={toggle} aria-label={playing ? "Pause" : "Play"}>
        {playing ? "❚❚" : "▶"}
      </button>
      <input
        type="range"
        className="win-audio-seek"
        min={0}
        max={total || 0}
        step={0.1}
        value={Math.min(current, total || 0)}
        aria-label="Seek"
        onChange={(event) => seek(Number(event.target.value))}
      />
      <span className="win-audio-time">
        {formatClock(current)} / {formatClock(total)}
      </span>
    </div>
  );
}
