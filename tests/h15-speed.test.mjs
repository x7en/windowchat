import assert from "node:assert/strict";
import { test } from "node:test";
import { readFile } from "node:fs/promises";

// H15: Speed items left from G12.
// (1) msnEmoticons.ts (191 KB) split into its own chunk via manualChunks.
// (5) Startup checks (isSiteAdminRoom + getRoom) run in parallel.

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

test("H15: index.tsx runs admin check and room fetch in parallel (finishRestore)", async () => {
  const src = await readFile(
    new URL("../src/routes/index.tsx", import.meta.url),
    "utf8",
  );
  // Must use Promise.all for the admin check + room fetch.
  assert.match(src, /Promise\.all\(\[.*isSiteAdminRoom.*getRoom/s,
    "finishRestore must run isSiteAdminRoom and getRoom in parallel");
  // Must NOT have the old sequential pattern.
  const restoreBlock = src.slice(
    src.indexOf("if (validRoom)"),
    src.indexOf("} catch {", src.indexOf("if (validRoom)")),
  );
  assert.doesNotMatch(restoreBlock, /await isSiteAdminRoom.*\n.*if \(isAdmin\).*\n.*await getRoom/s,
    "must not have sequential isSiteAdminRoom then getRoom");
});

test("H15: handleRoomJoin runs admin check and room fetch in parallel", async () => {
  const src = await readFile(
    new URL("../src/routes/index.tsx", import.meta.url),
    "utf8",
  );
  const joinBlock = src.slice(
    src.indexOf("async function handleRoomJoin"),
    src.indexOf("if (!roomId)"),
  );
  assert.match(joinBlock, /Promise\.all\(\[.*isSiteAdminRoom.*getRoom/s,
    "handleRoomJoin must run isSiteAdminRoom and getRoom in parallel");
});
