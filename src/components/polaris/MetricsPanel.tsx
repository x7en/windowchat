// Infrastructure Metrics panel — database + storage metrics grid.
// Extracted from PolarisDashboard.tsx (B-4: split by panel).

import { AlertIcon, DatabaseIcon, HardDriveIcon } from "@/components/PolarisIcons";
import { formatBytes, type AdminMetrics } from "@/lib/adminMetrics";
import { formatMeasured } from "./shared";

interface MetricsPanelProps {
  metrics: AdminMetrics | null;
  metricsError: string | null;
}

export function MetricsPanel({ metrics, metricsError }: MetricsPanelProps) {
  if (metricsError) {
    return (
      <p role="alert" className="win-error" style={{ marginTop: 8, fontSize: 12 }}>
        <AlertIcon size={12} /> {metricsError}
      </p>
    );
  }
  if (!metrics) return null;

  return (
    <div style={{ marginTop: 12 }}>
      <div className="polaris-heading" style={{ marginBottom: 4 }}>
        <DatabaseIcon size={14} /> Infrastructure Metrics
      </div>
      <div className="sunken-panel" style={{ padding: 0 }}>
        <div className="polaris-metrics-grid">
          <div className="polaris-metric">
            <p className="polaris-metric-label">Database Size</p>
            <p className="polaris-metric-value">
              {formatMeasured(metrics.database.bytes, formatBytes)}
            </p>
          </div>
          <div className="polaris-metric">
            <p className="polaris-metric-label">Connections</p>
            <p className="polaris-metric-value">
              {formatMeasured(metrics.database.connections)} /{" "}
              {formatMeasured(metrics.database.maxConnections)}
            </p>
          </div>
          <div className="polaris-metric">
            <p className="polaris-metric-label">Cache Hit</p>
            <p className="polaris-metric-value">
              {formatMeasured(metrics.database.cacheHitPercent, (n) => `${n}%`)}
            </p>
          </div>
          <div className="polaris-metric">
            <p className="polaris-metric-label">
              <HardDriveIcon size={11} /> Storage
            </p>
            <p className="polaris-metric-value">
              {formatMeasured(metrics.storage.totalBytes, formatBytes)}
            </p>
          </div>
          <div className="polaris-metric">
            <p className="polaris-metric-label">Files</p>
            <p className="polaris-metric-value">{formatMeasured(metrics.storage.fileCount)}</p>
          </div>
          <div className="polaris-metric">
            <p className="polaris-metric-label">Objects</p>
            <p className="polaris-metric-value">{formatMeasured(metrics.storage.objectCount)}</p>
          </div>
        </div>
      </div>
    </div>
  );
}
