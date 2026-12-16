import assert from "node:assert/strict";
import { test, before } from "node:test";

import {
  generateRoomKey,
  importRoomKey,
  encryptText,
  decryptText,
  encryptBlob,
  decryptBlob,
  storeRoomKey,
  readRoomKey,
  forgetRoomKey,
  loadRoomKey,
  ENCRYPTED_PLACEHOLDER,
} from "../src/lib/roomCrypto.ts";

// roomCrypto references localStorage inside its functions (not at import
// time), so we can stub it on globalThis before calling those functions.
before(() => {
  const store = new Map();
  globalThis.localStorage = {
    getItem: (k) => store.get(k) ?? null,
    setItem: (k, v) => { store.set(k, v); },
    removeItem: (k) => { store.delete(k); },
    clear: () => store.clear(),
    key: (i) => Array.from(store.keys())[i] ?? null,
    get length() {
      return store.size;
    },
  };
});

// ---- key generation & import ----

test("generateRoomKey returns a CryptoKey and a non-empty base64 export", async () => {
  const { key, exported } = await generateRoomKey();
  assert.ok(key instanceof CryptoKey);
  assert.ok(exported.length > 20);
  // base64 alphabet only
  assert.match(exported, /^[A-Za-z0-9+/=]+$/);
});

test("importRoomKey accepts the exported string and returns a usable CryptoKey", async () => {
  const { exported } = await generateRoomKey();
  const key = await importRoomKey(exported);
  assert.ok(key instanceof CryptoKey);
  // Usable: can encrypt and decrypt
  const ct = await encryptText(key, "round-trip");
  const pt = await decryptText(key, ct);
  assert.equal(pt, "round-trip");
});

// ---- text encryption ----

test("encryptText produces valid JSON with iv and ct fields", async () => {
  const { key } = await generateRoomKey();
  const ct = await encryptText(key, "hello world");
  const parsed = JSON.parse(ct);
  assert.ok(typeof parsed.iv === "string" && parsed.iv.length > 0);
  assert.ok(typeof parsed.ct === "string" && parsed.ct.length > 0);
});

test("decryptText round-trips encryptText exactly", async () => {
  const { key } = await generateRoomKey();
  const messages = ["hi", "", "🎉 party", "a".repeat(10000), "line\nbreaks\ttabs"];
  for (const msg of messages) {
    const ct = await encryptText(key, msg);
    const pt = await decryptText(key, ct);
    assert.equal(pt, msg);
  }
});

test("decryptText with the wrong key returns the placeholder, not garbage", async () => {
  const { key: keyA } = await generateRoomKey();
  const { key: keyB } = await generateRoomKey();
  const ct = await encryptText(keyA, "secret");
  const pt = await decryptText(keyB, ct);
  assert.equal(pt, ENCRYPTED_PLACEHOLDER);
});

test("decryptText with a null key returns the placeholder for ciphertext", async () => {
  const { key } = await generateRoomKey();
  const ct = await encryptText(key, "secret");
  const pt = await decryptText(null, ct);
  assert.equal(pt, ENCRYPTED_PLACEHOLDER);
});

test("decryptText passes plaintext through unchanged (not ciphertext)", async () => {
  const { key } = await generateRoomKey();
  const pt = await decryptText(key, "this is plaintext, not encrypted");
  assert.equal(pt, "this is plaintext, not encrypted");
});

test("two encryptions of the same text produce different ciphertext (random IV)", async () => {
  const { key } = await generateRoomKey();
  const ct1 = await encryptText(key, "same text");
  const ct2 = await encryptText(key, "same text");
  assert.notEqual(ct1, ct2);
  // but both decrypt to the same value
  assert.equal(await decryptText(key, ct1), "same text");
  assert.equal(await decryptText(key, ct2), "same text");
});

// ---- blob encryption ----

test("encryptBlob and decryptBlob round-trip preserves content", async () => {
  const { key } = await generateRoomKey();
  const data = new TextEncoder().encode("binary payload \x00\x01\x02");
  const blob = new Blob([data], { type: "application/octet-stream" });
  const enc = await encryptBlob(key, blob);
  const dec = await decryptBlob(key, enc);
  const text = await dec.text();
  assert.equal(text, "binary payload \x00\x01\x02");
});

test("encryptBlob output is larger than input (12-byte IV prepended)", async () => {
  const { key } = await generateRoomKey();
  const payload = new Uint8Array(100);
  const blob = new Blob([payload]);
  const enc = await encryptBlob(key, blob);
  // 100 bytes plaintext + 12 IV + 16 GCM tag = 128
  assert.equal(enc.size, 128);
});

// ---- localStorage key storage ----

test("storeRoomKey and readRoomKey round-trip through localStorage", () => {
  storeRoomKey("test-room", "  some-base64-key==  ");
  // storeRoomKey trims
  assert.equal(readRoomKey("test-room"), "some-base64-key==");
});

test("forgetRoomKey removes the key from localStorage", () => {
  storeRoomKey("temp-room", "abc123");
  assert.ok(readRoomKey("temp-room") !== null);
  forgetRoomKey("temp-room");
  assert.equal(readRoomKey("temp-room"), null);
});

test("loadRoomKey returns null when no key is stored", async () => {
  assert.equal(await loadRoomKey("nonexistent-room"), null);
});

test("loadRoomKey returns null for a corrupt key string", async () => {
  storeRoomKey("corrupt-room", "not-valid-base64-!@#$");
  assert.equal(await loadRoomKey("corrupt-room"), null);
});
