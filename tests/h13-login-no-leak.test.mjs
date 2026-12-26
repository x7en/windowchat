import assert from "node:assert/strict";
import { test } from "node:test";
import { readFile } from "node:fs/promises";

// H13: The login page must not reveal anything about a room.
// No server lookups while typing, one error text, TOTP field always visible,
// generic hint (no admin room name).

test("H13: LoginModal does not import roomHasTotp or roomHasIdentityTotp", async () => {
  const src = await readFile(
    new URL("../src/components/LoginModal.tsx", import.meta.url),
    "utf8",
  );
  assert.doesNotMatch(src, /roomHasTotp/,
    "LoginModal must not import or call roomHasTotp (server lookup while typing)");
  assert.doesNotMatch(src, /roomHasIdentityTotp/,
    "LoginModal must not import or call roomHasIdentityTotp");
});

test("H13: LoginModal has no checkTotp function", async () => {
  const src = await readFile(
    new URL("../src/components/LoginModal.tsx", import.meta.url),
    "utf8",
  );
  assert.doesNotMatch(src, /function checkTotp/,
    "LoginModal must not have a checkTotp function");
  assert.doesNotMatch(src, /checkTotp\(/,
    "LoginModal must not call checkTotp");
});

test("H13: TOTP code field is always visible (not conditional on hasTotp)", async () => {
  const src = await readFile(
    new URL("../src/components/LoginModal.tsx", import.meta.url),
    "utf8",
  );
  // The TOTP code field must NOT be inside a conditional.
  assert.doesNotMatch(src, /hasTotp \?/,
    "TOTP code field must not be conditional on hasTotp");
  // The field must always be rendered.
  assert.match(src, /id="totp-code"/,
    "TOTP code input must always be rendered");
});

test("H13: one generic error message for all join failures", async () => {
  const src = await readFile(
    new URL("../src/components/LoginModal.tsx", import.meta.url),
    "utf8",
  );
  // Must have the generic error message.
  assert.match(src, /Couldn't join\. Check the Room ID, password and code, then try again\./,
    "must use one generic error message for join failures");
  // Must NOT have the old specific error messages.
  assert.doesNotMatch(src, /This room uses a dynamic identity/,
    "must not reveal dynamic identity in error");
  assert.doesNotMatch(src, /This room requires an authenticator code/,
    "must not reveal TOTP requirement in error");
  assert.doesNotMatch(src, /Room not found, or the password is incorrect/,
    "must not use the old specific error message");
});

test("H13: hint does not name the admin room (polaris)", async () => {
  const src = await readFile(
    new URL("../src/components/LoginModal.tsx", import.meta.url),
    "utf8",
  );
  // Must NOT have the old hint that named the admin room.
  assert.doesNotMatch(src, /e\.g\. polaris-/,
    "must not use polaris as an example in the hint");
  // Must have the generic example.
  assert.match(src, /ABCD1234/,
    "must use the generic ABCD1234 example");
});
