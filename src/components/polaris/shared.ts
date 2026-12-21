// Shared types and utilities for the POLARIS dashboard panels.
// Extracted from PolarisDashboard.tsx (B-4: split by panel).
// Pure data — no JSX — so it doesn't trigger react-refresh warnings.

import type { Measured } from "@/lib/adminMetrics";

export type TotpKind = "identity" | "password";

export interface TotpSetupState {
  kind: TotpKind;
  secretHex: string;
  base32: string;
  qrDataUrl: string;
  code: string;
  busy: boolean;
  error: string | null;
}

export interface RecoveryAlert {
  id: string;
  method: string;
  status: string;
  created_at: string;
  completes_at: string | null;
}

/** Format a Measured value, returning "—" if unavailable. */
export function formatMeasured(m: Measured, formatter?: (n: number) => string): string {
  if (m.status === "ok") return formatter ? formatter(m.value) : String(m.value);
  return "—";
}

/** Format a timestamp as a relative "X ago" string. */
export function formatWhen(iso: string | null): string {
  if (!iso) return "Never";
  const d = new Date(iso);
  const now = new Date();
  const diff = now.getTime() - d.getTime();
  if (diff < 60_000) return "Just now";
  if (diff < 3_600_000) return `${Math.floor(diff / 60_000)}m ago`;
  if (diff < 86_400_000) return `${Math.floor(diff / 3_600_000)}h ago`;
  return d.toLocaleDateString();
}
