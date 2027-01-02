import assert from "node:assert/strict";
import { test } from "node:test";
import { readFile } from "node:fs/promises";

// G8: Alert email function — webhook secret check, fail closed, sender fix.
// These are static checks on the Edge Function source.

async function readFunction() {
  return readFile(
    new URL("../supabase/functions/recovery-alert/index.ts", import.meta.url),
    "utf8",
  );
}

test("G8: checks x-webhook-secret header when RECOVERY_WEBHOOK_SECRET is set", async () => {
  const src = await readFunction();
  assert.match(src, /x-webhook-secret/i, "Must check x-webhook-secret header");
  assert.match(src, /RECOVERY_WEBHOOK_SECRET/, "Must read RECOVERY_WEBHOOK_SECRET env");
  assert.match(src, /401/, "Must return 401 on secret mismatch");
});

test("G8: fails CLOSED (500) when email secrets are missing", async () => {
  const src = await readFunction();
  // Must NOT have the old fail-open behavior.
  assert.doesNotMatch(src, /fail-open/,
    "Must not mention fail-open (old behavior)");
  // Must fail closed.
  assert.match(src, /FAIL CLOSED/i,
    "Must log FAIL CLOSED when secrets missing");
  assert.match(src, /missing secrets/i,
    "Must report which secrets are missing");
});

test("G8: does NOT return ok:true when secrets are missing", async () => {
  const src = await readFunction();
  // Find the block where secrets are missing.
  const blockStart = src.indexOf("!emailTo || !resendKey");
  assert.ok(blockStart > 0, "Must have the secrets-missing check");
  // Find the return statement after the check.
  const returnIdx = src.indexOf("return new Response", blockStart);
  assert.ok(returnIdx > 0, "Must have a return after the secrets check");
  const blockEnd = src.indexOf("});", returnIdx);
  const block = src.slice(blockStart, blockEnd);
  // Must return 500, not 200.
  assert.match(block, /500/,
    "Must return HTTP 500 when secrets are missing");
});

test("G8: sender address is configurable via RECOVERY_ALERT_FROM", async () => {
  const src = await readFunction();
  assert.match(src, /RECOVERY_ALERT_FROM/,
    "Must read RECOVERY_ALERT_FROM env for sender address");
  // I3: default changed from alerts@resend.dev (probably refused) to
  // onboarding@resend.dev (Resend's shared test domain).
  assert.match(src, /onboarding@resend\.dev/,
    "Must fall back to Resend shared test domain (onboarding@resend.dev)");
});

test("G8: old 'fail-open' logging is removed", async () => {
  const src = await readFunction();
  // The old code logged "No email secrets configured. Alert:" and returned ok.
  assert.doesNotMatch(src, /No email secrets configured/,
    "Must not have the old fail-open log message");
  assert.doesNotMatch(src, /alert logged \(no email secrets\)/,
    "Must not return the old 'alert logged' success message");
});
