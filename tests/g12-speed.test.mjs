import assert from "node:assert/strict";
import { test } from "node:test";
import { readFile } from "node:fs/promises";

// G12: Speed optimizations — reduce updatePresence frequency, reduce select("*").

test("G12: updatePresence interval is 60s (not 30s)", async () => {
  const src = await readFile(
    new URL("../src/components/ChatRoom.tsx", import.meta.url),
    "utf8",
  );
  // Must have 60_000, not 30_000.
  assert.match(src, /60_000/, "Presence interval must be 60s");
  // Must NOT have the old 30_000 interval.
  const presenceBlock = src.slice(
    src.indexOf("Presence ping"),
    src.indexOf("}, [userId]);", src.indexOf("Presence ping")),
  );
  assert.doesNotMatch(presenceBlock, /30_000/,
    "Presence interval must not be 30s anymore");
});

test("G12: fetchMessagesAfter does not use select('*')", async () => {
  const src = await readFile(
    new URL("../src/lib/chat.ts", import.meta.url),
    "utf8",
  );
  const fnStart = src.indexOf("export async function fetchMessagesAfter");
  const fnEnd = src.indexOf("}", src.indexOf("return", fnStart));
  const fnBlock = src.slice(fnStart, fnEnd);
  assert.doesNotMatch(fnBlock, /\.select\("\*"\)/,
    "fetchMessagesAfter must not use select('*')");
  assert.match(fnBlock, /\.select\(/,
    "fetchMessagesAfter must use an explicit column list");
});

test("G12: fetchMessages does not use select('*')", async () => {
  const src = await readFile(
    new URL("../src/lib/chat.ts", import.meta.url),
    "utf8",
  );
  const fnStart = src.indexOf("export async function fetchMessages(");
  const fnEnd = src.indexOf("if (before)", fnStart);
  const fnBlock = src.slice(fnStart, fnEnd);
  assert.doesNotMatch(fnBlock, /\.select\("\*"\)/,
    "fetchMessages must not use select('*')");
  assert.match(fnBlock, /\.select\(/,
    "fetchMessages must use an explicit column list");
});
