import assert from "node:assert/strict";
import { test } from "node:test";
import { readFile } from "node:fs/promises";

// I7: H15 follow-ups — move msnImageUrl/msnEmoticon to a separate file,
// use sequential admin check (not Promise.all that can hide dashboard),
// skip getRoom for non-admin rooms.

test("I7: msnEmoticonLookup.ts exists with async lookup functions", async () => {
  const src = await readFile(new URL("../src/lib/msnEmoticonLookup.ts", import.meta.url), "utf8");
  assert.match(src, /export async function msnImageUrl/,
    "msnImageUrl must be async in the lookup file");
  assert.match(src, /export async function msnEmoticon/,
    "msnEmoticon must be async in the lookup file");
  assert.match(src, /import\(.*msnEmoticons.*\)/,
    "lookup must dynamically import the data (not static import)");
});

test("I7: EmoticonImg imports from msnEmoticonLookup (not msnEmoticons)", async () => {
  const src = await readFile(new URL("../src/components/EmoticonImg.tsx", import.meta.url), "utf8");
  assert.match(src, /from.*msnEmoticonLookup/,
    "EmoticonImg must import from msnEmoticonLookup");
  assert.doesNotMatch(src, /from.*msnEmoticons["]/,
    "EmoticonImg must NOT import from msnEmoticons (the 191KB data file)");
});

test("I7: MessageBody imports from msnEmoticonLookup (not msnEmoticons)", async () => {
  const src = await readFile(new URL("../src/components/chat/MessageBody.tsx", import.meta.url), "utf8");
  assert.doesNotMatch(src, /from.*@\/lib\/msnEmoticons["]/,
    "MessageBody must NOT import from msnEmoticons (the 191KB data file)");
});

test("I7: EmojiPicker still imports from msnEmoticons (needs full data)", async () => {
  const src = await readFile(new URL("../src/components/EmojiPicker.tsx", import.meta.url), "utf8");
  assert.match(src, /from.*msnEmoticons/,
    "EmojiPicker must still import from msnEmoticons (it needs the full category list)");
});

test("I7: index.tsx does not use Promise.all for admin check + getRoom", async () => {
  const src = await readFile(new URL("../src/routes/index.tsx", import.meta.url), "utf8");
  // Must NOT have Promise.all with isSiteAdminRoom and getRoom together.
  assert.doesNotMatch(src, /Promise\.all\(\[.*isSiteAdminRoom.*getRoom/s,
    "index.tsx must NOT use Promise.all with isSiteAdminRoom + getRoom (a failed getRoom hides the dashboard)");
  // Must check admin first, then only fetch room if admin.
  assert.match(src, /isSiteAdminRoom.*\n.*if \(isAdmin\)/s,
    "index.tsx must check admin first, then only fetch room if admin");
});

test("I7: vite.config comment says 'on demand' and is accurate", async () => {
  const src = await readFile(new URL("../vite.config.ts", import.meta.url), "utf8");
  assert.match(src, /on demand/,
    "vite.config comment must say 'on demand'");
  assert.match(src, /dynamic import in msnEmoticonLookup/,
    "vite.config comment must reference the dynamic import");
});
