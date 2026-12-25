// ─────────────────────────────────────────────────────────────────────────────
// Edge Function: recovery-alert
// Purpose:     Sends an email alert when a recovery attempt is made on a room.
//              Triggered by a Supabase database webhook (pg_net trigger) on
//              INSERT to polaris_recovery_alerts.
//
// Setup (owner, in the Supabase dashboard):
// 1. Deploy this function (already done via Supabase API).
//
// 2. Set the email secrets (Project Settings → Edge Functions → Secrets):
//    RECOVERY_ALERT_EMAIL=your-email@example.com
//    RESEND_API_KEY=re_xxxxxxxx  (get a free key at https://resend.com)
//    RECOVERY_WEBHOOK_SECRET=a-random-string-you-choose
//
// 3. The database trigger (trigger_recovery_alert_webhook) calls this
//    function on INSERT. The trigger uses pg_net (no auth header).
//    To require a webhook secret, set RECOVERY_WEBHOOK_SECRET and update
//    the trigger to send it as x-webhook-secret header.
//
// G8 changes:
//   - Checks x-webhook-secret header when RECOVERY_WEBHOOK_SECRET is set.
//   - Fails CLOSED (returns 500) when email secrets are missing — an alert
//     that fails silently is worse than one that errors loudly.
//   - Sender address uses the verified domain (or Resend shared domain).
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

Deno.serve(async (req: Request) => {
  // Only accept POST.
  if (req.method !== "POST") {
    return new Response("Method not allowed", { status: 405 });
  }

  // G8: Check the webhook secret if one is configured.
  const webhookSecret = Deno.env.get("RECOVERY_WEBHOOK_SECRET");
  if (webhookSecret) {
    const provided = req.headers.get("x-webhook-secret");
    if (provided !== webhookSecret) {
      console.error("[recovery-alert] Unauthorized: x-webhook-secret mismatch");
      return new Response(JSON.stringify({ ok: false, error: "unauthorized" }), {
        status: 401,
        headers: { "Content-Type": "application/json" },
      });
    }
  }

  let payload: WebhookPayload;
  try {
    payload = await req.json();
  } catch {
    // Not JSON — might be a direct invocation for testing.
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

  // G8: Fail CLOSED when secrets are missing. An alert that fails silently
  // is worse than one that errors — the error is visible in the function
  // logs and the pg_net request queue.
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

  // G8: Sender address — use RECOVERY_ALERT_FROM if set (your verified
  // domain), otherwise fall back to Resend's shared testing domain.
  const fromAddress =
    Deno.env.get("RECOVERY_ALERT_FROM") ?? "WindowChat Alerts <alerts@resend.dev>";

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
