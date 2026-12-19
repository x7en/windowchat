/**
 * Pure helper functions for profiles — no Supabase dependency, so they can
 * be unit-tested in Node without a browser or network.
 */

/**
 * Formats a last_seen_at timestamp into a human-readable presence string.
 * Returns null if the timestamp is null or presence is hidden.
 */
export function formatPresence(
  lastSeenAt: string | null,
  hidePresence: boolean | null,
): string | null {
  if (!lastSeenAt || hidePresence) return null;
  const d = new Date(lastSeenAt);
  const now = new Date();
  const diff = now.getTime() - d.getTime();
  if (diff < 60_000) return "Online now";
  if (diff < 3_600_000) return `Last seen ${Math.floor(diff / 60_000)}m ago`;
  if (diff < 86_400_000) return `Last seen ${Math.floor(diff / 3_600_000)}h ago`;
  return `Last seen ${d.toLocaleDateString()}`;
}

/** Preset theme colors available to users. */
export const THEME_COLORS = [
  "#000080", // Navy
  "#008000", // Green
  "#800000", // Maroon
  "#800080", // Purple
  "#008080", // Teal
  "#808000", // Olive
  "#0000ff", // Blue
  "#ff00ff", // Magenta
  "#ff8c00", // Dark orange
  "#ff0000", // Red
] as const;

/** Preset status options shown in the dropdown. */
export const STATUS_PRESETS = [
  "",
  "Available",
  "Away",
  "Busy",
  "In a meeting",
  "BRB",
  "Do not disturb",
] as const;
