import assert from "node:assert/strict";
import { test, before } from "node:test";

import {
  generateRoomKey,
  importRoomKey,
  encryptText,
  decryptText,
  encryptBlob,
  decryptBlob,
  loadRoomKey,
  storeRoomKey,
  readRoomKey,
  forgetRoomKey,
  ENCRYPTED_PLACEHOLDER,
} from "../src/lib/roomCrypto.ts";

// Security-focused crypto tests: these guard the properties that matter for
// confidentiality, not just correctness. A failure here means a message could
// be readable by the wrong party, or a key could leak.

before(() => {
  const store = new Map();
  globalThis.localStorage = {
    getItem: (k) => store.get(k) ?? null,
    setItem: (k, v) => { store.set(k, v); },
    removeItem: (k) => { store.delete(k); },
    clear: () => store.clear(),
    key: (i) => Array.from(store.keys())[i] ?? null,
    get length() { return store.size; },
  };
});

// ---- Key separation: one room's key must not decrypt another's messages ----

test("two independently generated keys are different", async () => {
  const a = await generateRoomKey();
  const b = await generateRoomKey();
  assert.notEqual(a.exported, b.exported);
});

test("a key generated for room A cannot decrypt room B's ciphertext", async () => {
  const { key: keyA } = await generateRoomKey();
  const { key: keyB } = await generateRoomKey();
  const ct = await encryptText(keyA, "private message for room A");
  const pt = await decryptText(keyB, ct);
  assert.equal(pt, ENCRYPTED_PLACEHOLDER);
  assert.notEqual(pt, "private message for room A");
});

// ---- IV randomness: identical plaintext must produce different ciphertext ----

test("encrypting the same text twice with the same key yields different iv and ct", async () => {
  const { key } = await generateRoomKey();
  const ct1 = await encryptText(key, "hello");
  const ct2 = await encryptText(key, "hello");
  const p1 = JSON.parse(ct1);
  const p2 = JSON.parse(ct2);
  assert.notEqual(p1.iv, p2.iv);
  assert.notEqual(p1.ct, p2.ct);
});

test("the IV is 12 bytes (96 bits) as required by AES-GCM", async () => {
  const { key } = await generateRoomKey();
  const ct = await encryptText(key, "test");
  const { iv } = JSON.parse(ct);
  const raw = atob(iv);
  assert.equal(raw.length, 12);
});

// ---- Tamper detection: modified ciphertext must fail to decrypt ----

test("a flipped bit in the ciphertext makes decryption fail", async () => {
  const { key } = await generateRoomKey();
  const ct = await encryptText(key, "integrity check");
  const parsed = JSON.parse(ct);
  // Flip the last character of the ciphertext
  const ctBytes = atob(parsed.ct);
  const tampered = String.fromCharCode(ctBytes.charCodeAt(0) ^ 1) + ctBytes.slice(1);
  parsed.ct = btoa(tampered);
  const pt = await decryptText(key, JSON.stringify(parsed));
  assert.equal(pt, ENCRYPTED_PLACEHOLDER);
});

test("a modified IV makes decryption fail", async () => {
  const { key } = await generateRoomKey();
  const ct = await encryptText(key, "integrity check");
  const parsed = JSON.parse(ct);
  const ivBytes = atob(parsed.iv);
  const tamperedIv = String.fromCharCode(ivBytes.charCodeAt(0) ^ 1) + ivBytes.slice(1);
  parsed.iv = btoa(tamperedIv);
  const pt = await decryptText(key, JSON.stringify(parsed));
  assert.equal(pt, ENCRYPTED_PLACEHOLDER);
});

// ---- Key import validation: garbage must not produce a usable key ----

test("importRoomKey rejects a too-short string", async () => {
  await assert.rejects(() => importRoomKey("short"), Error);
});

test("importRoomKey rejects non-base64 input", async () => {
  await assert.rejects(() => importRoomKey("!!!not-base64!!!"), Error);
});

test("importRoomKey rejects an empty string", async () => {
  await assert.rejects(() => importRoomKey(""), Error);
});

// ---- Plaintext detection: decryptText must not accidentally decrypt plain text ----

test("decryptText with a key returns plaintext input unchanged (no double-decode)", async () => {
  const { key } = await generateRoomKey();
  const plain = "just a regular message, not encrypted";
  const result = await decryptText(key, plain);
  assert.equal(result, plain);
});

test("decryptText with no key returns plaintext input unchanged", async () => {
  const plain = "visible message";
  const result = await decryptText(null, plain);
  assert.equal(result, plain);
});

test("decryptText with no key returns placeholder for actual ciphertext", async () => {
  const { key } = await generateRoomKey();
  const ct = await encryptText(key, "hidden");
  const result = await decryptText(null, ct);
  assert.equal(result, ENCRYPTED_PLACEHOLDER);
});

// ---- Key storage isolation: keys are namespaced per room ----

test("keys stored for different rooms do not collide", () => {
  storeRoomKey("room-a", "keyAbase64==");
  storeRoomKey("room-b", "keyBbase64==");
  assert.equal(readRoomKey("room-a"), "keyAbase64==");
  assert.equal(readRoomKey("room-b"), "keyBbase64==");
});

test("forgetting one room's key does not affect another", () => {
  storeRoomKey("room-a", "keyA==");
  storeRoomKey("room-b", "keyB==");
  forgetRoomKey("room-a");
  assert.equal(readRoomKey("room-a"), null);
  assert.equal(readRoomKey("room-b"), "keyB==");
});

test("storeRoomKey trims whitespace so keys are not stored with padding", () => {
  storeRoomKey("trim-test", "  abc123==  ");
  assert.equal(readRoomKey("trim-test"), "abc123==");
});

// ---- Blob encryption: tampered media must not decrypt ----

test("a truncated encrypted blob fails to decrypt", async () => {
  const { key } = await generateRoomKey();
  const blob = new Blob([new TextEncoder().encode("media content")]);
  const enc = await encryptBlob(key, blob);
  const buf = new Uint8Array(await enc.arrayBuffer());
  // Remove last 5 bytes (corrupt the GCM tag)
  const truncated = new Blob([buf.slice(0, buf.length - 5)]);
  await assert.rejects(() => decryptBlob(key, truncated), Error);
});

test("decryptBlob with a correct key restores the original MIME type", async () => {
  const { key } = await generateRoomKey();
  const blob = new Blob([new TextEncoder().encode("image data")], { type: "image/jpeg" });
  const enc = await encryptBlob(key, blob);
  const dec = await decryptBlob(key, enc, "image/jpeg");
  assert.equal(dec.type, "image/jpeg");
  assert.equal(await dec.text(), "image data");
});
