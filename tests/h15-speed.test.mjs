import assert from "node:assert/strict";
import { test } from "node:test";
import { readFile } from "node:fs/promises";

// H15: Speed items left from G12.
// (1) msnEmoticons.ts (191 KB) split into its own chunk via manualChunks.
// (5) Startup: admin check first, then getRoom only if admin (I7 revision:
//     Promise.all was replaced because a failed getRoom hid the dashboard).

test("H15: vite.config splits msnEmoticons into its own chunk", async () => {
  const src = await readFile(
    new URL("../vite.config.ts", import.meta.url),
    "utf8",
  );
  assert.match(src, /manualChunks/,
    "vite.config must use manualChunks to split bundles");
  assert.match(src, /msnEmoticons/,
    "manualChunks must split msnEmoticons into its own chunk");
});

test("H15/I7: index.tsx checks admin first, fetches room only if admin", async () => {
  const src = await readFile(
    new URL("../src/routes/index.tsx", import.meta.url),
    "utf8",
  );
  // I7: Check admin first, then only getRoom if admin (not Promise.all).
  assert.match(src, /isSiteAdminRoom.*\n.*if \(isAdmin\)/s,
    "finishRestore must check admin first, then fetch room only if admin");
  // Must NOT use Promise.all that bundles getRoom with the admin check.
  assert.doesNotMatch(src, /Promise\.all\(\[.*isSiteAdminRoom.*getRoom/s,
    "must NOT use Promise.all with isSiteAdminRoom + getRoom (I7: failed getRoom hides dashboard)");
});

test("H15/I7: handleRoomJoin checks admin first, fetches room only if admin", async () => {
  const src = await readFile(
    new URL("../src/routes/index.tsx", import.meta.url),
    "utf8",
  );
  const joinBlock = src.slice(
    src.indexOf("async function handleRoomJoin"),
    src.indexOf("if (!roomId)"),
  );
  assert.match(joinBlock, /isSiteAdminRoom.*\n.*if \(isAdmin\)/s,
    "handleRoomJoin must check admin first, then fetch room only if admin");
  assert.doesNotMatch(joinBlock, /Promise\.all\(\[.*isSiteAdminRoom.*getRoom/s,
    "handleRoomJoin must NOT use Promise.all with isSiteAdminRoom + getRoom");
});
