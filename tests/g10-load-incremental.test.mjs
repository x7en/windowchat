import assert from "node:assert/strict";
import { test } from "node:test";
import { readFile } from "node:fs/promises";

// G10: loadIncremental in ChatRoom.tsx used [0] (oldest) instead of the
// last element (newest) as the cursor for fetchMessagesAfter. This caused
// it to re-fetch nearly all messages every time instead of just new ones.

test("G10: loadIncremental uses last element (newest), not [0] (oldest)", async () => {
  const src = await readFile(
    new URL("../src/components/ChatRoom.tsx", import.meta.url),
    "utf8",
  );

  // Find the loadIncremental function.
  const fnStart = src.indexOf("const loadIncremental");
  assert.ok(fnStart > 0, "loadIncremental must exist");

  const fnEnd = src.indexOf("}, [", fnStart);
  const fnBlock = src.slice(fnStart, fnEnd);

  // Must use length - 1 (last element), not [0].
  assert.match(fnBlock, /length\s*-\s*1/,
    "loadIncremental must use the last element (length - 1) as the cursor");

  // Must NOT use [0] for the newest cursor.
  assert.doesNotMatch(fnBlock, /\[0\]\?\.created_at/,
    "loadIncremental must not use [0] as the newest cursor");
});

test("G10: fresh messages are appended (not prepended)", async () => {
  const src = await readFile(
    new URL("../src/components/ChatRoom.tsx", import.meta.url),
    "utf8",
  );

  const fnStart = src.indexOf("const loadIncremental");
  const fnEnd = src.indexOf("}, [", fnStart);
  const fnBlock = src.slice(fnStart, fnEnd);

  // The merge must put existing messages FIRST, fresh SECOND (append).
  // Old (buggy): [...fresh, ...messagesRef.current]  (prepend)
  // New (fixed): [...messagesRef.current, ...fresh]  (append)
  assert.match(fnBlock, /\[\.\.\.messagesRef\.current,\s*\.\.\.fresh/,
    "Fresh messages must be appended to the end (not prepended)");
});
