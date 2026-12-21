// Edge Function: verify-captcha
//
// M-4: Verifies a Cloudflare Turnstile token server-side before allowing
// anonymous session creation. This prevents automated abuse of the anonymous
// sign-in endpoint.
//
// Flow:
//   1. Client renders Turnstile widget, obtains a token.
//   2. Client POSTs { token } to this Edge Function.
//   3. This function verifies the token with Cloudflare's siteverify API.
//   4. On success, inserts a row into captcha_verifications (hashed token)
//      and returns { verified: true }.
//   5. Client proceeds to call can_create_anon_session() RPC, then
//      signInAnonymously().
//
// Environment variables required:
//   TURNSTILE_SECRET_KEY — Cloudflare Turnstile secret key
//   SUPABASE_URL         — Supabase project URL
//   SUPABASE_SERVICE_ROLE_KEY — Service role key for DB insert

const VERIFY_URL = "https://challenges.cloudflare.com/turnstile/v0/siteverify";

function hashToken(token: string): string {
  // Simple hash for dedup — not cryptographic, just prevents replay by
  // storing a derived key instead of the raw token.
  let hash = 0;
  for (let i = 0; i < token.length; i++) {
    hash = ((hash << 5) - hash + token.charCodeAt(i)) | 0;
  }
  return `h_${Math.abs(hash).toString(36)}`;
}

Deno.serve(async (req: Request) => {
  if (req.method !== "POST") {
    return new Response(JSON.stringify({ error: "Method not allowed" }), {
      status: 405,
      headers: { "Content-Type": "application/json" },
    });
  }

  let body: { token?: string };
  try {
    body = await req.json();
  } catch {
    return new Response(JSON.stringify({ error: "Invalid JSON" }), {
      status: 400,
      headers: { "Content-Type": "application/json" },
    });
  }

  const token = body.token;
  if (!token || typeof token !== "string") {
    return new Response(JSON.stringify({ error: "Missing token" }), {
      status: 400,
      headers: { "Content-Type": "application/json" },
    });
  }

  const secretKey = Deno.env.get("TURNSTILE_SECRET_KEY");
  if (!secretKey) {
    return new Response(JSON.stringify({ error: "CAPTCHA not configured" }), {
      status: 503,
      headers: { "Content-Type": "application/json" },
    });
  }

  // Verify the token with Cloudflare.
  const formData = new FormData();
  formData.append("secret", secretKey);
  formData.append("response", token);

  // Forward the client IP for Cloudflare's analytics.
  const forwardedFor = req.headers.get("x-forwarded-for");
  if (forwardedFor) {
    formData.append("remoteip", forwardedFor.split(",")[0].trim());
  }

  let verifyResult: { success: boolean; "error-codes"?: string[] };
  try {
    const resp = await fetch(VERIFY_URL, { method: "POST", body: formData });
    verifyResult = await resp.json();
  } catch {
    return new Response(JSON.stringify({ error: "CAPTCHA verification failed" }), {
      status: 502,
      headers: { "Content-Type": "application/json" },
    });
  }

  if (!verifyResult.success) {
    return new Response(
      JSON.stringify({ verified: false, errors: verifyResult["error-codes"] ?? [] }),
      { status: 403, headers: { "Content-Type": "application/json" } },
    );
  }

  // Record the verification so the token can't be replayed.
  const supabaseUrl = Deno.env.get("SUPABASE_URL");
  const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  const tokenHash = hashToken(token);
  const clientIp = forwardedFor?.split(",")[0].trim() ?? null;

  if (supabaseUrl && serviceKey) {
    try {
      await fetch(`${supabaseUrl}/rest/v1/captcha_verifications`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          apikey: serviceKey,
          Authorization: `Bearer ${serviceKey}`,
          Prefer: "return=minimal",
        },
        body: JSON.stringify({
          token_hash: tokenHash,
          ip_address: clientIp,
          used: false,
        }),
      });
    } catch {
      // Non-fatal — verification succeeded, tracking is best-effort.
    }
  }

  return new Response(JSON.stringify({ verified: true }), {
    headers: { "Content-Type": "application/json" },
  });
});
