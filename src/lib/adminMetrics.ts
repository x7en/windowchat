// Shapes for the site-admin dashboard's infrastructure panel.
//
// What can honestly be shown from a web app: database size, live connections,
// cache hit rate and commit count come from PostgreSQL itself; storage comes
// from the storage schema; and the function's own heap/CPU comes from the
// runtime handling the request.
//
// What cannot: the CPU or RAM of the host, and Supabase's plan quota. Neither is
// visible to application code. Those are reported as "unavailable" with the
// reason, never invented.

export type Measured = { status: "ok"; value: number } | { status: "unavailable"; reason: string };

/** Parses a numeric column that arrives as TEXT from PostgREST, never as a number. */
export function parseNumeric(raw: unknown): number | null {
  if (raw === null || raw === undefined) return null;
  const text = String(raw).trim();
  if (text === "") return null;
  const value = Number(text);
  return Number.isFinite(value) ? value : null;
}

export function measured(raw: unknown): Measured {
  const value = parseNumeric(raw);
  return value === null
    ? { status: "unavailable", reason: "PostgreSQL did not return a value" }
    : { status: "ok", value };
}

export type DatabaseMetrics = {
  bytes: Measured;
  connections: Measured;
  maxConnections: Measured;
  cacheHitPercent: Measured;
  commits: Measured;
  uptimeHours: Measured;
};

export type StorageMetrics = {
  totalBytes: Measured;
  fileCount: Measured;
  objectCount: Measured;
  perRoom: Array<{ roomId: string; fileCount: number; bytes: number }>;
};

export type RuntimeMetrics = {
  heapUsedBytes: Measured;
  heapTotalBytes: Measured;
  rssBytes: Measured;
  cpuUserMs: Measured;
  cpuSystemMs: Measured;
  uptimeSeconds: Measured;
  nodeVersion: string;
};

export type AdminMetrics = {
  database: DatabaseMetrics;
  storage: StorageMetrics;
  runtime: RuntimeMetrics;
  /** Everything the panel deliberately cannot show, with the reason. */
  unavailable: Array<{ label: string; reason: string }>;
  generatedAt: string;
};

/** Connections as a share of the server's limit, clamped to 0..100. */
export function connectionUtilisation(used: Measured, max: Measured): number | null {
  if (used.status !== "ok" || max.status !== "ok" || max.value <= 0) return null;
  return Math.max(0, Math.min(100, (used.value / max.value) * 100));
}

export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes < 0) return "—";
  if (bytes < 1024) return `${Math.round(bytes)} B`;
  const units = ["KB", "MB", "GB", "TB"];
  let value = bytes / 1024;
  let unit = 0;
  while (value >= 1024 && unit < units.length - 1) {
    value /= 1024;
    unit += 1;
  }
  return `${value >= 10 ? Math.round(value) : value.toFixed(1)} ${units[unit]}`;
}

export function formatMillis(ms: number): string {
  if (!Number.isFinite(ms) || ms < 0) return "—";
  if (ms < 1000) return `${Math.round(ms)} ms`;
  return `${(ms / 1000).toFixed(1)} s`;
}

export function formatDuration(hours: number): string {
  if (!Number.isFinite(hours) || hours < 0) return "—";
  if (hours < 1) return `${Math.round(hours * 60)} min`;
  if (hours < 48) return `${hours.toFixed(1)} h`;
  return `${Math.round(hours / 24)} days`;
}
