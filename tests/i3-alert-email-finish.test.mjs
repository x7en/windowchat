import assert from "node:assert/strict";
import { test } from "node:test";
import { readFile } from "node:fs/promises";

// I3: Finish the alert email — verify_jwt off, mandatory secret,
// constant-time comparison, correct sender, docs in order.

test("I3: config.toml sets verify_jwt = false for recovery-alert", async () => {
  const src = await readFile(new URL("../supabase/config.toml", import.meta.url), "utf8");
  assert.match(src, /\[functions\.recovery-alert\]/,
    "config.toml must have a [functions.recovery-alert] section");
  assert.match(src, /verify_jwt\s*=\s*false/,
    "config.toml must set verify_jwt = false for recovery-alert");
});

test("I3: Edge Function secret is mandatory (not optional)", async () => {
  const src = await readFile(
    new URL("../supabase/functions/recovery-alert/index.ts", import.meta.url),
    "utf8",
  );
  // Must refuse when RECOVERY_WEBHOOK_SECRET is not set.
  assert.match(src, /if\s*\(\s*!webhookSecret\s*\)/,
    "function must check if webhookSecret is missing");
  assert.match(src, /misconfigured.*RECOVERY_WEBHOOK_SECRET not set/,
    "function must return 'misconfigured' when secret is not set");
  // Must NOT have the old optional pattern (if (webhookSecret) {...}).
  assert.doesNotMatch(src, /if\s*\(\s*webhookSecret\s*\)\s*\{/,
    "function must NOT use the old optional 'if (webhookSecret)' pattern");
});

test("I3: Edge Function compares secret in constant time", async () => {
  const src = await readFile(
    new URL("../supabase/functions/recovery-alert/index.ts", import.meta.url),
    "utf8",
  );
  assert.match(src, /constantTimeEqual/,
    "function must use constantTimeEqual for secret comparison");
  assert.match(src, /charCodeAt.*\^/,
    "constantTimeEqual must use XOR comparison (not ===)");
});

test("I3: Edge Function default sender is onboarding@resend.dev", async () => {
  const src = await readFile(
    new URL("../supabase/functions/recovery-alert/index.ts", import.meta.url),
    "utf8",
  );
  assert.match(src, /onboarding@resend\.dev/,
    "default sender must be onboarding@resend.dev (not alerts@resend.dev)");
  assert.doesNotMatch(src, /alerts@resend\.dev/,
    "must NOT use alerts@resend.dev as default sender");
});

test("I3: Edge Function stale header comment removed", async () => {
  const src = await readFile(
    new URL("../supabase/functions/recovery-alert/index.ts", import.meta.url),
    "utf8",
  );
  assert.doesNotMatch(src, /no auth header/,
    "stale 'no auth header' comment must be removed");
  assert.doesNotMatch(src, /update the trigger to send it/,
    "stale 'update the trigger to send it' comment must be removed");
});

test("I3: BREAK-GLASS.md has setup steps in the right order", async () => {
  const src = await readFile(new URL("../docs/BREAK-GLASS.md", import.meta.url), "utf8");
  // Step 1: pg_net
  const pgNetIdx = src.indexOf("Turn on pg_net");
  // Step 2: migrations
  const migIdx = src.indexOf("Run migrations");
  // Step 3: app_settings
  const settingsIdx = src.indexOf("Set two");
  // Step 4: Edge Function secrets
  const secretsIdx = src.indexOf("Set Edge Function secrets");
  // Step 5: Verify JWT off
  const jwtIdx = src.indexOf("Turn off Verify JWT");

  assert.ok(pgNetIdx > 0, "must document turning on pg_net");
  assert.ok(migIdx > pgNetIdx, "migrations must come after pg_net");
  assert.ok(settingsIdx > migIdx, "app_settings must come after migrations");
  assert.ok(secretsIdx > settingsIdx, "Edge secrets must come after app_settings");
  assert.ok(jwtIdx > secretsIdx, "Verify JWT off must come after Edge secrets");
});

test("I3: BREAK-GLASS.md documents mandatory webhook secret", async () => {
  const src = await readFile(new URL("../docs/BREAK-GLASS.md", import.meta.url), "utf8");
  assert.match(src, /mandatory/,
    "docs must say the webhook secret is mandatory");
});

test("I3: BREAK-GLASS.md documents onboarding@resend.dev for testing", async () => {
  const src = await readFile(new URL("../docs/BREAK-GLASS.md", import.meta.url), "utf8");
  assert.match(src, /onboarding@resend\.dev/,
    "docs must mention onboarding@resend.dev for testing");
});
