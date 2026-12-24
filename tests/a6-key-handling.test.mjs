import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { test } from "node:test";

// A6: Source-level checks for key handling fixes in src/lib/userKeys.ts.
// These verify the code changes without requiring browser APIs (IndexedDB,
// crypto.subtle, Supabase client) that cannot run in a Node test environment.

const rawSource = await readFile(
  new URL("../src/lib/userKeys.ts", import.meta.url),
  "utf8",
);

// Strip comment-only lines so we test code, not comments that mention the
// old behavior.
const codeOnly = rawSource
  .split("\n")
  .filter((line) => !line.trim().startsWith("//"))
  .join("\n");

// Extract only the string literals passed to `throw new Error(...)`
// so we check the actual error messages, not comments.
const errorMessages = [...codeOnly.matchAll(/throw new Error\(\s*`?\s*([^`)]+)/g)].map(
  (m) => m[1],
);

test("A6: no thrown error message tells users to wipe browser storage", () => {
  // The reviewer flagged that "clear browser data" erases room encryption keys.
  for (const msg of errorMessages) {
    assert.ok(
      !/clear browser data|wipe browser|clear all data/i.test(msg),
      `Error message must not tell users to wipe browser data: "${msg.slice(0, 80)}"`,
    );
  }
});

test("A6: ensureUserSigningKey does not throw when public key is missing", () => {
  // When the private signing key exists but the public key was lost,
  // the code must regenerate a new signing pair instead of throwing.
  // Throwing blocks admin key distribution (keyDistribution.ts awaits this).
  const signingKeySection = codeOnly.slice(
    codeOnly.indexOf("export async function ensureUserSigningKey"),
    codeOnly.indexOf("export async function signMessage"),
  );
  // The "stored && !storedPub" block must NOT contain a throw statement.
  const missingPubBlock = signingKeySection.slice(
    signingKeySection.indexOf("if (stored && !storedPub)"),
    signingKeySection.indexOf("const { publicKey, privateKey }"),
  );
  assert.ok(
    !/throw new/.test(missingPubBlock),
    "ensureUserSigningKey must not throw when the public key is missing — regenerate instead",
  );
});

test("A6: dead count === 0 check is removed from signing key upload", () => {
  // No { count: 'exact' } is requested in the update call, so count is
  // always null and the check can never fire. It must be removed.
  const signingKeySection = codeOnly.slice(
    codeOnly.indexOf("export async function ensureUserSigningKey"),
    codeOnly.indexOf("export async function signMessage"),
  );
  assert.ok(
    !/count\s*===\s*0/.test(signingKeySection),
    "The dead count === 0 check must be removed from ensureUserSigningKey",
  );
  // The update call should not destructure count.
  assert.ok(
    !/\bcount\b/.test(signingKeySection),
    "ensureUserSigningKey should not reference count at all",
  );
});

test("A6: ensureUserKeyPair legacy migration error suggests reload, not data wipe", () => {
  const keyPairSection = codeOnly.slice(
    codeOnly.indexOf("export async function ensureUserKeyPair"),
    codeOnly.indexOf("export async function ensureUserSigningKey"),
  );
  // The catch block in the legacy migration must suggest reloading.
  const catchBlock = keyPairSection.slice(
    keyPairSection.lastIndexOf("} catch"),
  );
  assert.ok(
    /reload|retry|support/i.test(catchBlock),
    "Legacy ECDH migration error should suggest reloading or contacting support",
  );
  assert.ok(
    !/clear browser data|wipe browser/i.test(catchBlock),
    "Legacy ECDH migration error must not tell users to wipe browser data",
  );
});
