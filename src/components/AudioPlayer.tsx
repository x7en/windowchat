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
  // Chrome's estimate for a duration-less webm is not a measurement. Only trust
  // one that has been confirmed by the audio element itself (it returns exactly
  // what it estimated) or by reaching the end of playback.
  const confirmedRef = useRef(false);

  useEffect(() => {
    setPlaying(false);
    setCurrent(0);
    setMediaDuration(0);
    confirmedRef.current = false;
    setDuration(resolveDuration(knownDuration, 0));
  }, [src, knownDuration]);

  // The measured length always wins: webm from MediaRecorder carries no duration
  // header, so Chrome guesses from the bitrate and can claim minutes for seconds.
  useEffect(() => {
    if (confirmedRef.current) {
      setDuration(resolveDuration(knownDuration, mediaDuration));
    }
  }, [knownDuration, mediaDuration]);

  // G11: Self-heal — if we have no duration and the user starts playing,
  // Chrome updates `duration` during playback (it corrects the estimate as
  // it decodes). Listen for durationchange events to catch this.
  useEffect(() => {
    const node = audioRef.current;
    if (!node) return;
    const audio = node;
    function onDurationChange() {
      const value = audio.duration;
      if (isPlausibleDuration(value)) {
        setMediaDuration(value);
        confirmedRef.current = true;
      }
    }
    audio.addEventListener("durationchange", onDurationChange);
    return () => audio.removeEventListener("durationchange", onDurationChange);
  }, [src]);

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

  const total = duration || 0;

  return (
    <div className="win-audio">
      <audio
        ref={audioRef}
        src={src}
        preload="metadata"
        onPlay={() => setPlaying(true)}
        onPause={() => setPlaying(false)}
        onEnded={(event) => {
          setPlaying(false);
          setCurrent(0);
          // Reaching the end proves the real length, estimate or not.
          const real = event.currentTarget.duration;
          confirmedRef.current = true;
          if (isPlausibleDuration(real)) setMediaDuration(real);
        }}
        onTimeUpdate={(event) => setCurrent(event.currentTarget.currentTime)}
        onLoadedMetadata={(event) => {
          const value = event.currentTarget.duration;
          // Infinity: no duration header at all. A finite value here is Chrome's
          // bitrate estimate, so it is recorded but never displayed on its own.
          if (isPlausibleDuration(value)) setMediaDuration(value);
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
        {formatClock(current)} / {total ? formatClock(total) : "--:--"}
      </span>
    </div>
  );
}
