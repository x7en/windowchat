// StatusBadge — compact enabled/disabled badge with icon.
// Extracted from PolarisDashboard.tsx (B-4: split by panel).

import { CheckIcon, TimesIcon } from "@/components/PolarisIcons";

export function StatusBadge({ enabled, label }: { enabled: boolean; label: string }) {
  return (
    <span className={`polaris-status-badge ${enabled ? "polaris-badge-on" : "polaris-badge-off"}`}>
      {enabled ? <CheckIcon size={10} /> : <TimesIcon size={10} />}
      {label}
    </span>
  );
}
