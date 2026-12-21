// L-13: Map raw database/Supabase error messages to user-friendly text.
//
// Raw messages like "permission denied for table profiles" or
// "violates row-level security policy" leak internal schema details.
// This helper maps known error patterns to safe messages and logs the
// original for server-side debugging.

/** Map a Supabase/Postgres error to a user-safe message. */
export function friendlyError(
  error: { message?: string } | null | undefined,
  fallback: string,
): Error {
  const raw = error?.message ?? "";
  const friendly = mapMessage(raw, fallback);
  if (friendly !== raw) {
    // Log the original for server-side debugging; the user sees only the friendly text.
    console.error(`[friendlyError] ${raw} → ${friendly}`);
  }
  return new Error(friendly);
}

function mapMessage(raw: string, fallback: string): string {
  if (!raw) return fallback;
  const lower = raw.toLowerCase();

  // RLS / permission errors — never reveal the table or policy name.
  if (lower.includes("row-level security") || lower.includes("rls")) return fallback;
  if (lower.includes("permission denied")) return fallback;
  if (lower.includes("insufficient_privilege")) return fallback;

  // Rate limiting / auth attempts
  if (lower.includes("rate limit") || lower.includes("too many")) {
    return "Too many attempts. Please wait a few minutes and try again.";
  }

  // Not found
  if (lower.includes("not found") || lower.includes("does not exist")) {
    return "That room or item could not be found.";
  }

  // Duplicate / conflict
  if (
    lower.includes("duplicate") ||
    lower.includes("already exists") ||
    lower.includes("unique constraint")
  ) {
    return "That name is already taken. Try a different one.";
  }

  // Network / connection
  if (
    lower.includes("network") ||
    lower.includes("fetch") ||
    lower.includes("timeout") ||
    lower.includes("econnrefused")
  ) {
    return "Could not reach the server. Check your connection and try again.";
  }

  // Auth / token
  if (
    lower.includes("jwt") ||
    lower.includes("token") ||
    lower.includes("unauthorized") ||
    lower.includes("session")
  ) {
    return "Your session has expired. Please sign in again.";
  }

  // CHECK constraint violations (e.g. media_path URL check)
  if (lower.includes("check constraint") || lower.includes("violated")) {
    return "That value is not allowed.";
  }

  // Storage errors
  if (lower.includes("storage") || lower.includes("bucket")) {
    return "Could not access storage. Please try again.";
  }

  // If nothing matched, return the fallback — never the raw message.
  return fallback;
}
