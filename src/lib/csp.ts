// CSP builder — extracted from __root.tsx so tests can call it directly (B-3).

/**
 * Build the Content-Security-Policy header value with a per-request nonce.
 *
 * The nonce replaces 'unsafe-inline' for scripts — only inline scripts that
 * carry the matching nonce attribute execute.
 *
 * Styles still need 'unsafe-inline' because the Windows 98 UI components
 * inject inline styles. This is the one remaining relaxation.
 */
export function buildCsp(nonce: string | undefined, supabaseUrl?: string): string {
  // No 'unsafe-inline' fallback — if there's no nonce, scripts are blocked.
  const scriptSrc = nonce
    ? `script-src 'self' 'nonce-${nonce}' 'strict-dynamic'`
    : "script-src 'self'";

  // M-9: Use the exact Supabase host instead of the wildcard *.supabase.co.
  const url = supabaseUrl ?? "";
  let supabaseHost = "*.supabase.co";
  let supabaseWsHost = "*.supabase.co";
  try {
    const parsed = new URL(url);
    if (parsed.hostname) {
      supabaseHost = parsed.hostname;
      const parts = parsed.hostname.split(".");
      supabaseWsHost = parts.length > 2 ? `*.${parts.slice(1).join(".")}` : parsed.hostname;
    }
  } catch {
    // Invalid or empty URL — keep the wildcard fallback.
  }

  return [
    "default-src 'self'",
    scriptSrc,
    "style-src 'self' 'unsafe-inline'",
    `img-src 'self' data: blob: https://${supabaseHost}`,
    `media-src 'self' blob: https://${supabaseHost}`,
    `connect-src 'self' https://${supabaseHost} wss://${supabaseWsHost}`,
    "font-src 'self'",
    "object-src 'none'",
    "base-uri 'self'",
    "form-action 'self'",
    "frame-ancestors 'none'",
  ].join("; ");
}
