// ─────────────────────────────────────────────────────────────────────────────
// Edge Function: recovery-alert
// Purpose:     Sends an email alert when a recovery attempt is made on a room.
//              Triggered by a database webhook (pg_net trigger) on INSERT to
//              polaris_recovery_alerts.
//
// I3 changes:
//   - verify_jwt = false for this function (set in supabase/config.toml and
//     in the Supabase dashboard). The trigger cannot attach a JWT, so the
//     platform's default JWT check would reject the call before it arrives.
//   - The webhook secret is MANDATORY. The function refuses (HTTP 500,
//     "misconfigured") when RECOVERY_WEBHOOK_SECRET is not set. Without this,
//     anyone who finds the function URL could send forged alert emails.
//   - The secret is compared in constant time to prevent timing attacks.
//   - Sender: for testing set RECOVERY_ALERT_FROM to
//     "WindowChat Alerts <onboarding@resend.dev>" and RECOVERY_ALERT_EMAIL
//     to your Resend account address. For real use, verify a domain in
//     Resend and use that domain's address.
//
// Setup (owner, see docs/BREAK-GLASS.md section 3 for the full order):
//   1. Turn on pg_net (Database → Extensions).
//   2. Set app_settings: supabase_functions_url, recovery_webhook_secret.
//   3. Set Edge Function secrets: RECOVERY_ALERT_EMAIL, RESEND_API_KEY,
//      RECOVERY_ALERT_FROM, RECOVERY_WEBHOOK_SECRET.
//   4. Set verify_jwt = false for this function (dashboard or config.toml).
//   5. Run the alert email test file.
// ─────────────────────────────────────────────────────────────────────────────

interface WebhookPayload {
  type: "INSERT" | "UPDATE" | "DELETE";
  table: string;
  schema: string;
  record: {
    id: string;
    room_id: string;
    method: string;
    status: string;
    created_at: string;
    completes_at: string | null;
  };
  old_record: Record<string, unknown> | null;
}

/** Constant-time string comparison to prevent timing attacks. */
function constantTimeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) {
    diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  }
  return diff === 0;
}

Deno.serve(async (req: Request) => {
  // Only accept POST.
  if (req.method !== "POST") {
    return new Response("Method not allowed", { status: 405 });
  }

  // I3: The webhook secret is MANDATORY. If it is not configured the
  // function refuses (500 "misconfigured") — without this, anyone who
  // finds the function URL could send forged alert emails.
  const webhookSecret = Deno.env.get("RECOVERY_WEBHOOK_SECRET");
  if (!webhookSecret) {
    console.error(
      "[recovery-alert] REFUSED: RECOVERY_WEBHOOK_SECRET is not configured. Set it in the Edge Function secrets.",
    );
    return new Response(
      JSON.stringify({ ok: false, error: "misconfigured: RECOVERY_WEBHOOK_SECRET not set" }),
      {
        status: 500,
        headers: { "Content-Type": "application/json" },
      },
    );
  }

  // Compare the provided secret in constant time.
  const provided = req.headers.get("x-webhook-secret");
  if (!provided || !constantTimeEqual(provided, webhookSecret)) {
    console.error("[recovery-alert] Unauthorized: x-webhook-secret mismatch");
    return new Response(JSON.stringify({ ok: false, error: "unauthorized" }), {
      status: 401,
      headers: { "Content-Type": "application/json" },
    });
  }

  let payload: WebhookPayload;
  try {
    payload = await req.json();
  } catch {
    return new Response(JSON.stringify({ ok: true, message: "recovery-alert function is live" }), {
      headers: { "Content-Type": "application/json" },
    });
  }

  const alert = payload.record;
  if (!alert) {
    return new Response(JSON.stringify({ ok: true, message: "no record" }), {
      headers: { "Content-Type": "application/json" },
    });
  }

  const emailTo = Deno.env.get("RECOVERY_ALERT_EMAIL");
  const resendKey = Deno.env.get("RESEND_API_KEY");

  // Fail CLOSED when email secrets are missing.
  if (!emailTo || !resendKey) {
    const missing: string[] = [];
    if (!emailTo) missing.push("RECOVERY_ALERT_EMAIL");
    if (!resendKey) missing.push("RESEND_API_KEY");
    console.error(`[recovery-alert] FAIL CLOSED: missing secrets: ${missing.join(", ")}`);
    console.error(`  Room: ${alert.room_id}, Method: ${alert.method}, Status: ${alert.status}`);
    return new Response(
      JSON.stringify({ ok: false, error: `missing secrets: ${missing.join(", ")}` }),
      { status: 500, headers: { "Content-Type": "application/json" } },
    );
  }

  // Build the email content.
  const method = alert.method === "code" ? "Recovery code" : "Recovery phrase";
  const status = alert.status;
  const roomId = alert.room_id;
  const completesAt = alert.completes_at;
  const createdAt = alert.created_at;

  const subject = `[WindowChat] ${method} used on room ${roomId}`;
  let body = `A recovery attempt was made on room "${roomId}".\n\n`;
  body += `Method: ${method}\n`;
  body += `Status: ${status}\n`;
  body += `Time: ${createdAt}\n`;
  if (completesAt && status === "pending") {
    body += `\nThis is a delayed phrase recovery. It will complete at: ${completesAt}\n`;
    body += `If this was not you, cancel it from your logged-in admin session.\n`;
  } else if (status === "completed") {
    body += `\nThe recovery is COMPLETE — the caller has taken over as admin.\n`;
    body += `If this was not you, check your room immediately.\n`;
  }

  // I3: Sender address.
  // For testing: RECOVERY_ALERT_FROM = "WindowChat Alerts <onboarding@resend.dev>"
  //   and RECOVERY_ALERT_EMAIL = your Resend account address.
  //   Resend's shared domain only delivers to the account owner's address.
  // For real use: verify a domain in Resend and set RECOVERY_ALERT_FROM to
  //   an address on that domain.
  const fromAddress =
    Deno.env.get("RECOVERY_ALERT_FROM") ?? "WindowChat Alerts <onboarding@resend.dev>";

  // Send the email via Resend.
  try {
    const response = await fetch("https://api.resend.com/emails", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${resendKey}`,
      },
      body: JSON.stringify({
        from: fromAddress,
        to: [emailTo],
        subject,
        text: body,
      }),
    });

    if (!response.ok) {
      const errorText = await response.text();
      console.error("[recovery-alert] Resend API error:", errorText);
      return new Response(JSON.stringify({ ok: false, error: "email send failed" }), {
        status: 500,
        headers: { "Content-Type": "application/json" },
      });
    }

    return new Response(JSON.stringify({ ok: true, message: "alert email sent" }), {
      headers: { "Content-Type": "application/json" },
    });
  } catch (err) {
    console.error("[recovery-alert] Failed to send email:", err);
    return new Response(JSON.stringify({ ok: false, error: "email send failed" }), {
      status: 500,
      headers: { "Content-Type": "application/json" },
    });
  }
});
