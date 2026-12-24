// ─────────────────────────────────────────────────────────────────────────────
// Edge Function: recovery-alert
// Purpose:     Sends an email alert when a recovery attempt is made on a room.
//              Triggered by a Supabase database webhook on INSERT to
//              polaris_recovery_alerts, or called directly.
//
// Setup (owner, in the Supabase dashboard):
// 1. Deploy this function:
//    supabase functions deploy recovery-alert
//
// 2. Set the email secrets (Project Settings → Edge Functions → Secrets):
//    RECOVERY_ALERT_EMAIL=your-email@example.com
//    RESEND_API_KEY=re_xxxxxxxx  (get a free key at https://resend.com)
//
// 3. Create a database webhook (Database → Webhooks):
//    - Table: public.polaris_recovery_alerts
//    - Event: INSERT
//    - URL: https://<your-project>.supabase.co/functions/v1/recovery-alert
//    - Or use the function's own URL.
//
// The function reads the inserted row from the webhook payload and sends
// an email via Resend. If RESEND_API_KEY is not set, it logs the alert
// instead (fail-open — the alert row is still in the database).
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

  let payload: WebhookPayload;
  try {
    payload = await req.json();
  } catch {
    // Not JSON — might be a direct invocation for testing.
    return new Response(
      JSON.stringify({ ok: true, message: "recovery-alert function is live" }),
      { headers: { "Content-Type": "application/json" } },
    );
  }

  const alert = payload.record;
  if (!alert) {
    return new Response(JSON.stringify({ ok: true, message: "no record" }), {
      headers: { "Content-Type": "application/json" },
    });
  }

  const emailTo = Deno.env.get("RECOVERY_ALERT_EMAIL");
  const resendKey = Deno.env.get("RESEND_API_KEY");

  // Build the email content.
  const method = alert.method === "code" ? "Recovery code" : "Recovery phrase";
  const status = alert.status;
  const roomId = alert.room_id;
  const completesAt = alert.completes_at;
  const createdAt = alert.created_at;

  let subject = `[WindowChat] ${method} used on room ${roomId}`;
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

  // If no email secrets are configured, log the alert (fail-open).
  if (!emailTo || !resendKey) {
    console.log("[recovery-alert] No email secrets configured. Alert:");
    console.log(`  Room: ${roomId}`);
    console.log(`  Method: ${method}`);
    console.log(`  Status: ${status}`);
    console.log(`  Time: ${createdAt}`);
    console.log(`  Completes at: ${completesAt ?? "N/A"}`);
    return new Response(
      JSON.stringify({ ok: true, message: "alert logged (no email secrets)" }),
      { headers: { "Content-Type": "application/json" } },
    );
  }

  // Send the email via Resend.
  try {
    const response = await fetch("https://api.resend.com/emails", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${resendKey}`,
      },
      body: JSON.stringify({
        from: "WindowChat Alerts <alerts@resend.dev>",
        to: [emailTo],
        subject,
        text: body,
      }),
    });

    if (!response.ok) {
      const errorText = await response.text();
      console.error("[recovery-alert] Resend API error:", errorText);
      return new Response(
        JSON.stringify({ ok: false, error: "email send failed" }),
        { status: 500, headers: { "Content-Type": "application/json" } },
      );
    }

    return new Response(
      JSON.stringify({ ok: true, message: "alert email sent" }),
      { headers: { "Content-Type": "application/json" } },
    );
  } catch (err) {
    console.error("[recovery-alert] Failed to send email:", err);
    return new Response(
      JSON.stringify({ ok: false, error: "email send failed" }),
      { status: 500, headers: { "Content-Type": "application/json" } },
    );
  }
});
