import assert from "node:assert/strict";
import { test } from "node:test";

import { assertSendable, SendError } from "../src/lib/sendGuard.ts";

// Regression: an attachment in an encrypted room was rejected with
// "There is nothing to send." because the guard only looked at caption text.
test("an attachment with no caption can be sent to an encrypted room", () => {
  assert.doesNotThrow(() =>
    assertSendable({ encrypted: true, hasKey: true, content: null, mediaPath: "rooms/x/a.enc" }),
  );
});

test("a caption alone can still be sent", () => {
  assert.doesNotThrow(() =>
    assertSendable({ encrypted: true, hasKey: true, content: "hello", mediaPath: null }),
  );
});

test("an empty message is still refused", () => {
  assert.throws(
    () => assertSendable({ encrypted: true, hasKey: true, content: null, mediaPath: null }),
    (error) => error instanceof SendError && /nothing to send/i.test(error.message),
  );
});

test("a blank caption with no media is refused", () => {
  assert.throws(
    () => assertSendable({ encrypted: true, hasKey: true, content: "", mediaPath: null }),
    SendError,
  );
});

// The key check must survive the fix: without it, media would be uploaded as
// unencrypted plaintext into a room that claims to be encrypted.
test("a missing key still blocks an encrypted room, even with media", () => {
  assert.throws(
    () => assertSendable({ encrypted: true, hasKey: false, content: null, mediaPath: "a.enc" }),
    (error) => error instanceof SendError && /encryption key/i.test(error.message),
  );
});

test("a missing key still blocks an encrypted room with a caption", () => {
  assert.throws(
    () => assertSendable({ encrypted: true, hasKey: false, content: "hello", mediaPath: null }),
    SendError,
  );
});

test("an unencrypted room accepts media without a key", () => {
  assert.doesNotThrow(() =>
    assertSendable({ encrypted: false, hasKey: false, content: null, mediaPath: "a.png" }),
  );
});

test("an unencrypted room still refuses an empty message", () => {
  assert.throws(
    () => assertSendable({ encrypted: false, hasKey: false, content: null, mediaPath: null }),
    SendError,
  );
});

test("encrypted defaults to true when the caller omits it", () => {
  assert.throws(
    () => assertSendable({ hasKey: false, content: "hello", mediaPath: null }),
    (error) => error instanceof SendError && /encryption key/i.test(error.message),
  );
});
