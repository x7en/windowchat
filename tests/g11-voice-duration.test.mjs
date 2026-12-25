import assert from "node:assert/strict";
import { test } from "node:test";
import { readFile } from "node:fs/promises";

// G11: Voice message duration fixes — paused stop uses accumulated time,
// AudioPlayer self-heals by listening for durationchange.

test("G11: VoiceRecorderModal onstop uses pausedAccumRef when paused", async () => {
  const src = await readFile(
    new URL("../src/components/VoiceRecorderModal.tsx", import.meta.url),
    "utf8",
  );

  // Find the onstop handler.
  const onstopIdx = src.indexOf("recorder.onstop");
  assert.ok(onstopIdx > 0, "onstop handler must exist");

  const onstopBlock = src.slice(onstopIdx, src.indexOf("};", onstopIdx) + 2);

  // Must use pausedAccumRef when startedAtRef is 0 (paused state).
  assert.match(onstopBlock, /pausedAccumRef\.current/,
    "onstop must check pausedAccumRef.current for the paused case");
});

test("G11: AudioPlayer listens for durationchange (self-heal)", async () => {
  const src = await readFile(
    new URL("../src/components/AudioPlayer.tsx", import.meta.url),
    "utf8",
  );

  // Must have a durationchange listener.
  assert.match(src, /durationchange/,
    "AudioPlayer must listen for durationchange events");

  // The listener must set confirmedRef and mediaDuration.
  const blockStart = src.indexOf("onDurationChange");
  assert.ok(blockStart > 0, "Must have an onDurationChange handler");

  const block = src.slice(blockStart, src.indexOf("}", src.indexOf("isPlausibleDuration", blockStart)) + 1);
  assert.match(block, /confirmedRef\.current = true/,
    "durationchange handler must set confirmedRef");
  assert.match(block, /setMediaDuration/,
    "durationchange handler must update mediaDuration");
});
