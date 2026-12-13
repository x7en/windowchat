// Duration handling for voice messages.
//
// Chrome's MediaRecorder writes a webm container without a Duration element, so
// the browser estimates one from the bitrate. A 3 second recording routinely
// reports several minutes. The length measured while recording is the only
// trustworthy number, so it wins whenever we have it.

/** Anything longer than this is a misparse, not a real voice note. */
export const MAX_PLAUSIBLE_SECONDS = 60 * 60;

export function isPlausibleDuration(value: number | null | undefined): value is number {
  return (
    typeof value === "number" &&
    Number.isFinite(value) &&
    value > 0 &&
    value <= MAX_PLAUSIBLE_SECONDS
  );
}

/**
 * Picks the duration to display.
 *
 * @param recorded the length measured by the recorder, if known
 * @param fromMedia the value the audio element reported, if any
 */
export function resolveDuration(
  recorded: number | null | undefined,
  fromMedia: number | null | undefined,
): number {
  if (isPlausibleDuration(recorded)) return recorded;
  if (isPlausibleDuration(fromMedia)) return fromMedia;
  return 0;
}

/** Formats seconds as m:ss for the player. */
export function formatClock(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds < 0) return "0:00";
  const total = Math.floor(seconds);
  const mins = Math.floor(total / 60);
  const secs = total % 60;
  return `${mins}:${secs.toString().padStart(2, "0")}`;
}
