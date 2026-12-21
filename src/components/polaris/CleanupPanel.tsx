// Auto-Delete Inactive Users panel — dry-run preview + confirm deletion.
// Extracted from PolarisDashboard.tsx (B-4: split by panel).

import { AlertIcon, CheckIcon, RefreshIcon, TrashIcon } from "@/components/PolarisIcons";

interface CleanupPanelProps {
  inactiveCount: {
    inactiveProfiles: number;
    recycledTagsAvailable: number;
  } | null;
  cleanupBusy: boolean;
  cleanupResult: string | null;
  onCleanup: () => void;
  onCleanupConfirm: () => void;
  onRefreshCount: () => void;
}

export function CleanupPanel({
  inactiveCount,
  cleanupBusy,
  cleanupResult,
  onCleanup,
  onCleanupConfirm,
  onRefreshCount,
}: CleanupPanelProps) {
  return (
    <div className="sunken-panel polaris-security-panel" style={{ marginTop: 12 }}>
      <div className="polaris-heading">
        <TrashIcon size={15} />
        Auto-Delete Inactive Users
      </div>
      <p className="win-hint">
        Users inactive for 90+ days are automatically deleted and their #tags recycled — unless they
        checked &ldquo;Keep my account&rdquo; in their profile. Room admins and site admins are
        never auto-deleted.
      </p>
      {inactiveCount ? (
        <div className="polaris-metrics-grid" style={{ marginTop: 6 }}>
          <div className="polaris-metric">
            <p className="polaris-metric-label">Inactive Profiles</p>
            <p className="polaris-metric-value">{inactiveCount.inactiveProfiles}</p>
          </div>
          <div className="polaris-metric">
            <p className="polaris-metric-label">Tags to Recycle</p>
            <p className="polaris-metric-value">{inactiveCount.recycledTagsAvailable}</p>
          </div>
        </div>
      ) : null}
      {cleanupResult ? (
        <p className="win-hint" style={{ marginTop: 6 }}>
          <CheckIcon size={12} /> {cleanupResult}
        </p>
      ) : null}
      <div className="field-row" style={{ marginTop: 8, gap: 6 }}>
        <button
          type="button"
          className="polaris-btn polaris-delete-action"
          onClick={onCleanup}
          disabled={cleanupBusy}
        >
          <TrashIcon size={12} /> {cleanupBusy ? "Checking…" : "Preview Cleanup (Dry Run)"}
        </button>
        <button
          type="button"
          className="polaris-btn"
          onClick={onCleanupConfirm}
          disabled={cleanupBusy}
        >
          <TrashIcon size={12} /> Confirm Deletion
        </button>
        <button
          type="button"
          className="polaris-btn"
          onClick={onRefreshCount}
          disabled={cleanupBusy}
        >
          <RefreshIcon size={12} /> Refresh Count
        </button>
      </div>
      <p
        className="win-hint"
        style={{ marginTop: 4, display: "flex", alignItems: "flex-start", gap: 4 }}
      >
        <AlertIcon size={12} /> Manual only. Click "Preview Cleanup" first — it marks inactive users
        without deleting. "Confirm Deletion" deletes users marked for 14+ days. Each action is
        recorded in the audit log.
      </p>
    </div>
  );
}
