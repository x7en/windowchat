// TOTP (RFC 6238) helper functions for the authenticator-app 2FA flow.
//
// The secret is generated in the browser as 20 random bytes (160 bits — the
// standard TOTP key length). It's stored as hex in the database and converted
// to base32 for the otpauth:// URI that QR codes encode.
//
// Verification happens entirely in SQL (see verify_totp_code in the migration)
// using pgcrypto's hmac() — the secret never leaves the database after setup.

const BASE32_ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";

/**
 * Convert a hex string to RFC 4648 base32 (no padding — authenticator apps
 * don't require it for 20-byte secrets).
 */
export function hexToBase32(hex: string): string {
  const bytes = new Uint8Array(hex.length / 2);
  for (let i = 0; i < bytes.length; i++) {
    bytes[i] = parseInt(hex.slice(i * 2, i * 2 + 2), 16);
  }

  let bits = 0;
  let value = 0;
  let output = "";

  for (const byte of bytes) {
    value = (value << 8) | byte;
    bits += 8;
    while (bits >= 5) {
      output += BASE32_ALPHABET[(value >>> (bits - 5)) & 31];
      bits -= 5;
    }
  }

  if (bits > 0) {
    output += BASE32_ALPHABET[(value << (5 - bits)) & 31];
  }

  return output;
}

/**
 * Generate a 20-byte (160-bit) TOTP secret.
 * Returns both hex (for database storage) and base32 (for the QR code URI).
 */
export function generateTotpSecret(): { hex: string; base32: string } {
  const bytes = new Uint8Array(20);
  crypto.getRandomValues(bytes);
  const hex = Array.from(bytes)
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
  return { hex, base32: hexToBase32(hex) };
}

/**
 * Build the otpauth:// URI that QR codes encode and authenticator apps scan.
 *
 * Format: otpauth://totp/LABEL?secret=BASE32&issuer=ISSUER&digits=D&period=30
 *
 * The `digits` parameter controls the OTP length: 6 (standard, used for the
 * password TOTP) or 8 (used for the dynamic room identity suffix). Most
 * authenticator apps (Google Authenticator, Microsoft Authenticator, Authy,
 * 1Password) support both.
 */
export function totpUri(label: string, base32Secret: string, digits: number = 6): string {
  const issuer = "WindowChat";
  const encodedLabel = encodeURIComponent(`${issuer}:${label}`);
  const params = new URLSearchParams({
    secret: base32Secret,
    issuer,
    digits: String(digits),
    period: "30",
  });
  return `otpauth://totp/${encodedLabel}?${params}`;
}

/**
 * Format a base32 secret with spaces every 4 characters for manual entry.
 */
export function formatSecretForDisplay(base32: string): string {
  return base32.replace(/(.{4})/g, "$1 ").trim();
}
