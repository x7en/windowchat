import { useCallback, useEffect, useState } from "react";

import { ConfirmDialog } from "@/components/ConfirmDialog";
import { WarningDialog } from "@/components/WarningDialog";
import {
  siteAdminMetrics,
  siteAdminRemoveRoom,
  siteAdminRooms,
  type SiteAdminRoomRow,
} from "@/lib/roomAdmin.functions";
import {
  connectionUtilisation,
  formatBytes,
  formatDuration,
  formatMillis,
  type AdminMetrics,
  type Measured,
} from "@/lib/adminMetrics";

interface SiteAdminDashboardProps {
  roomName: string;
  onSignOut: () => void;
}

function formatWhen(value: string | null): string {
  if (!value) return "never";
  return new Date(value).toLocaleString(undefined, {
    year: "2-digit",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
  });
}


function show(value: Measured, render: (n: number) => string): string {
  return value.status === "ok" ? render(value.value) : "—";
}

function MetricPanel({ metrics }: { metrics: AdminMetrics }) {
  const { database, storage, runtime, unavailable } = metrics;
  const utilisation = connectionUtilisation(database.connections, database.maxConnections);

  return (
    <div style={{ marginTop: 12 }}>
      <div className="sunken-panel" style={{ padding: 8, marginBottom: 8 }}>
        <strong>Database</strong>
        <table style={{ width: "100%" }}>
          <tbody>
            <tr>
              <td>Size</td>
              <td>{show(database.bytes, formatBytes)}</td>
            </tr>
            <tr>
              <td>Connections</td>
              <td>
                {show(database.connections, String)} / {show(database.maxConnections, String)}
                {utilisation === null ? "" : ` (${utilisation.toFixed(0)}%)`}
              </td>
            </tr>
            <tr>
              <td>Cache hit rate</td>
              <td>{show(database.cacheHitPercent, (n) => `${n.toFixed(2)}%`)}</td>
            </tr>
            <tr>
              <td>Committed transactions</td>
              <td>{show(database.commits, (n) => n.toLocaleString())}</td>
            </tr>
            <tr>
              <td>Server uptime</td>
              <td>{show(database.uptimeHours, formatDuration)}</td>
            </tr>
          </tbody>
        </table>
      </div>

      <div className="sunken-panel" style={{ padding: 8, marginBottom: 8 }}>
        <strong>Chat storage</strong>
        <table style={{ width: "100%" }}>
          <tbody>
            <tr>
              <td>Total used</td>
              <td>{show(storage.totalBytes, formatBytes)}</td>
            </tr>
            <tr>
              <td>Files</td>
              <td>{show(storage.fileCount, String)}</td>
            </tr>
            <tr>
              <td>Objects in bucket</td>
              <td>{show(storage.objectCount, String)}</td>
            </tr>
          </tbody>
        </table>
        {storage.perRoom.length > 0 ? (
          <table className="interactive" style={{ width: "100%", marginTop: 6 }}>
            <thead>
              <tr>
                <th>Room</th>
                <th>Files</th>
                <th>Bytes</th>
              </tr>
            </thead>
            <tbody>
              {storage.perRoom.map((row) => (
                <tr key={row.roomId}>
                  <td>{row.roomId}</td>
                  <td>{row.fileCount}</td>
                  <td>{formatBytes(row.bytes)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        ) : (
          <p className="win-hint" style={{ marginBottom: 0 }}>
            No attachments stored yet.
          </p>
        )}
      </div>

      <div className="sunken-panel" style={{ padding: 8, marginBottom: 8 }}>
        <strong>This server function</strong>
        <p className="win-hint" style={{ marginTop: 2 }}>
          Per-request figures for the instance answering this page — not the host machine.
        </p>
        <table style={{ width: "100%" }}>
          <tbody>
            <tr>
              <td>Heap used</td>
              <td>{show(runtime.heapUsedBytes, formatBytes)}</td>
            </tr>
            <tr>
              <td>Heap reserved</td>
              <td>{show(runtime.heapTotalBytes, formatBytes)}</td>
            </tr>
            <tr>
              <td>RSS</td>
              <td>{show(runtime.rssBytes, formatBytes)}</td>
            </tr>
            <tr>
              <td>CPU (user)</td>
              <td>{show(runtime.cpuUserMs, formatMillis)}</td>
            </tr>
            <tr>
              <td>CPU (system)</td>
              <td>{show(runtime.cpuSystemMs, formatMillis)}</td>
            </tr>
            <tr>
              <td>Process uptime</td>
              <td>{show(runtime.uptimeSeconds, (n) => formatDuration(n / 3600))}</td>
            </tr>
            <tr>
              <td>Node</td>
              <td>{runtime.nodeVersion}</td>
            </tr>
          </tbody>
        </table>
      </div>

      <div className="sunken-panel" style={{ padding: 8 }}>
        <strong>Not measurable from here</strong>
        <ul style={{ margin: "4px 0 0 16px", padding: 0 }}>
          {unavailable.map((item) => (
            <li key={item.label} style={{ marginBottom: 4 }}>
              <strong>{item.label}</strong> — {item.reason}
            </li>
          ))}
        </ul>
      </div>
    </div>
  );
}

export function SiteAdminDashboard({ roomName, onSignOut }: SiteAdminDashboardProps) {
  const [rows, setRows] = useState<SiteAdminRoomRow[]>([]);
  const [busy, setBusy] = useState(true);
  const [pending, setPending] = useState<SiteAdminRoomRow | null>(null);
  const [warning, setWarning] = useState<string | null>(null);
  const [metrics, setMetrics] = useState<AdminMetrics | null>(null);
  const [metricsError, setMetricsError] = useState<string | null>(null);

  const loadMetrics = useCallback(async () => {
    setMetricsError(null);
    try {
      setMetrics(await siteAdminMetrics());
    } catch (err) {
      console.error("[SiteAdminDashboard] metrics failed:", err);
      setMetricsError(err instanceof Error ? err.message : "Infrastructure metrics failed.");
    }
  }, []);

  const load = useCallback(async () => {
    setBusy(true);
    try {
      setRows(await siteAdminRooms());
      await loadMetrics();
    } catch (err) {
      console.error("[SiteAdminDashboard] load failed:", err);
      setWarning(err instanceof Error ? err.message : "The room list could not be loaded.");
    } finally {
      setBusy(false);
    }
  }, [loadMetrics]);

  useEffect(() => {
    load();
  }, [load]);

  async function handleDelete(room: SiteAdminRoomRow) {
    setPending(null);
    try {
      await siteAdminRemoveRoom({ data: { roomId: room.roomId } });
      await load();
    } catch (err) {
      console.error("[SiteAdminDashboard] delete failed:", err);
      setWarning(err instanceof Error ? err.message : "That room could not be deleted.");
    }
  }

  return (
    <div className="window win-chat">
      <div className="title-bar">
        <div className="title-bar-text">Site Administration — {roomName}</div>
        <div className="title-bar-controls">
          <button aria-label="Close" type="button" onClick={onSignOut} />
        </div>
      </div>
      <div className="window-body">
        <div className="field-row" style={{ justifyContent: "space-between" }}>
          <p style={{ margin: 0 }}>
            {busy ? "Loading rooms..." : `${rows.length} room(s) — stalest first`}
          </p>
          <div>
            <button type="button" onClick={load} disabled={busy}>
              Refresh
            </button>{" "}
            <button type="button" onClick={onSignOut}>
              Log Off
            </button>
          </div>
        </div>

        <div className="sunken-panel" style={{ maxHeight: 360, overflow: "auto" }}>
          <table className="interactive" style={{ width: "100%" }}>
            <thead>
              <tr>
                <th>Room</th>
                <th>Members</th>
                <th>Messages</th>
                <th>Last activity</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {rows.map((row) => (
                <tr key={row.roomId}>
                  <td>{row.roomName}</td>
                  <td>{row.members}</td>
                  <td>{row.messages}</td>
                  <td>{formatWhen(row.lastActivity)}</td>
                  <td>
                    <button type="button" onClick={() => setPending(row)}>
                      Delete
                    </button>
                  </td>
                </tr>
              ))}
              {!busy && rows.length === 0 ? (
                <tr>
                  <td colSpan={5}>No rooms yet.</td>
                </tr>
              ) : null}
            </tbody>
          </table>
        </div>
        {metricsError ? (
          <p role="alert" className="win-error">
            {metricsError}
          </p>
        ) : null}
        {metrics ? <MetricPanel metrics={metrics} /> : null}

        <p className="win-hint">
          Message contents are end-to-end encrypted and never shown here — counts and timestamps
          only.
        </p>
      </div>
      <div className="status-bar">
        <p className="status-bar-field">Owner console</p>
        <p className="status-bar-field">Metadata only</p>
        <p className="status-bar-field">
          {metrics ? `Sampled ${new Date(metrics.generatedAt).toLocaleTimeString()}` : "—"}
        </p>
      </div>

      {pending ? (
        <ConfirmDialog
          title="Delete Room"
          message={`Delete "${pending.roomName}" and all of its messages and files?`}
          confirmLabel="Delete"
          onConfirm={() => handleDelete(pending)}
          onCancel={() => setPending(null)}
        />
      ) : null}
      {warning ? <WarningDialog message={warning} onClose={() => setWarning(null)} /> : null}
    </div>
  );
}
