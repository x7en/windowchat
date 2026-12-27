import assert from "node:assert/strict";
import { test } from "node:test";
import { readFile } from "node:fs/promises";

// H7: Alert email trigger migration exists.
// H8: Dashboard shows alert-load errors with Retry.
// H9: Wording fixes (no "automatically deleted").

test("H7: migration creates the recovery alert webhook trigger", async () => {
  const src = await readFile(
    new URL("../supabase/migrations/20270203000000_h7_alert_trigger.sql", import.meta.url),
    "utf8",
  );
  assert.match(src, /trigger_recovery_alert_webhook/,
    "migration must create the trigger_recovery_alert_webhook trigger");
  assert.match(src, /send_recovery_alert_webhook/,
    "migration must define the send_recovery_alert_webhook function");
  assert.match(src, /pg_net/,
    "migration must use pg_net to call the Edge Function");
  assert.match(src, /x-webhook-secret/,
    "trigger must send the x-webhook-secret header");
  // Must be wrapped so PGlite skips it (pg_net not available).
  assert.match(src, /pg_extension.*pg_net/,
    "trigger creation must check for pg_net extension (PGlite-safe)");
});

test("H8: PolarisDashboard shows alert-load error with Retry", async () => {
  const src = await readFile(
    new URL("../src/components/PolarisDashboard.tsx", import.meta.url),
    "utf8",
  );
  assert.match(src, /alertError/,
    "PolarisDashboard must have an alertError state");
  assert.match(src, /Could not load recovery alerts/,
    "PolarisDashboard must set 'Could not load recovery alerts' on error");
});

test("H8: RecoveryCodesPanel renders alert error with Retry button", async () => {
  const src = await readFile(
    new URL("../src/components/polaris/RecoveryCodesPanel.tsx", import.meta.url),
    "utf8",
  );
  assert.match(src, /alertError/,
    "RecoveryCodesPanel must accept an alertError prop");
  assert.match(src, /onRetryAlerts/,
    "RecoveryCodesPanel must accept an onRetryAlerts callback");
  assert.match(src, /Retry/,
    "RecoveryCodesPanel must render a Retry button");
});

test("H9: CleanupPanel does not say 'automatically deleted'", async () => {
  const src = await readFile(
    new URL("../src/components/polaris/CleanupPanel.tsx", import.meta.url),
    "utf8",
  );
  assert.doesNotMatch(src, /automatically deleted/,
    "CleanupPanel must not say 'automatically deleted'");
  assert.match(src, /may be removed by the site admin/,
    "CleanupPanel must say 'may be removed by the site admin'");
});

test("H9: ScreenNameDialog does not say 'automatically deleted'", async () => {
  const src = await readFile(
    new URL("../src/components/ScreenNameDialog.tsx", import.meta.url),
    "utf8",
  );
  assert.doesNotMatch(src, /are automatically deleted/,
    "ScreenNameDialog must not say 'are automatically deleted'");
  assert.match(src, /may be removed by the site admin/,
    "ScreenNameDialog must say 'may be removed by the site admin'");
});

test("H9: BREAK-GLASS.md documents the alert email setup (H7)", async () => {
  const src = await readFile(
    new URL("../docs/BREAK-GLASS.md", import.meta.url),
    "utf8",
  );
  assert.match(src, /trigger_recovery_alert_webhook/,
    "BREAK-GLASS.md must mention the trigger");
  assert.match(src, /supabase_functions_url/,
    "BREAK-GLASS.md must document the supabase_functions_url setting");
  assert.match(src, /recovery_webhook_secret/,
    "BREAK-GLASS.md must document the recovery_webhook_secret setting");
});
