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
  type AdminMetrics,
  type Measured,
} from "@/lib/adminMetrics";
import { enableRoomTotp, roomHasTotp } from "@/lib/rooms";
import { generateTotpSecret, totpUri, formatSecretForDisplay } from "@/lib/totp";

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
  const { database, storage, unavailable } = metrics;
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

  // TOTP (2FA) — dashboard only, irrevocable once enabled.
  const [totpEnabled, setTotpEnabled] = useState(false);
  const [totpSetup, setTotpSetup] = useState<{
    secretHex: string;
    secretBase32: string;
    qrDataUrl: string;
  } | null>(null);
  const [totpCode, setTotpCode] = useState("");
  const [totpBusy, setTotpBusy] = useState(false);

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
      // Check whether 2FA is already enabled on the dashboard room.
      setTotpEnabled(await roomHasTotp(roomName));
    } catch (err) {
      console.error("[SiteAdminDashboard] load failed:", err);
      setWarning(err instanceof Error ? err.message : "The room list could not be loaded.");
    } finally {
      setBusy(false);
    }
  }, [loadMetrics, roomName]);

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

  // ── TOTP (authenticator 2FA) — dashboard only, irrevocable ────────
  async function handleStartTotpSetup() {
    setTotpCode("");
    const { hex, base32 } = generateTotpSecret();
    const uri = totpUri(roomName, base32);
    try {
      const QRCode = (await import("qrcode")).default;
      const qrDataUrl = await QRCode.toDataURL(uri, { width: 200, margin: 1 });
      setTotpSetup({ secretHex: hex, secretBase32: base32, qrDataUrl });
    } catch {
      setWarning("Could not generate the QR code. You can enter the secret manually.");
      setTotpSetup({ secretHex: hex, secretBase32: base32, qrDataUrl: "" });
    }
  }

  async function handleConfirmTotp() {
    if (!totpSetup || totpCode.length !== 6) return;
    setTotpBusy(true);
    try {
      const ok = await enableRoomTotp(roomName, totpSetup.secretHex, totpCode);
      if (ok) {
        setTotpSetup(null);
        setTotpCode("");
        setTotpEnabled(true);
      } else {
        setWarning("The code didn't match. Make sure your device's clock is correct and try again.");
      }
    } catch (err) {
      setWarning(
        err instanceof Error
          ? `Could not enable 2FA: ${err.message}`
          : "Could not enable 2FA. Try again.",
      );
    } finally {
      setTotpBusy(false);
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
        {/* 2FA (authenticator) — dashboard only, irrevocable once enabled.
            Shown at the top so it's immediately visible. */}
        <div className="sunken-panel" style={{ padding: 8, marginTop: 4, marginBottom: 8 }}>
          <strong>Dashboard security</strong>
          <p style={{ margin: "4px 0" }}>
            {totpEnabled
              ? "Authenticator (2FA): Enabled ✓ — a 6-digit code is required every time you log in. This cannot be turned off."
              : "Authenticator (2FA): Not enabled. Once enabled, a 6-digit code from your authenticator app will be required every time you log in. This cannot be turned off."}
          </p>
          {totpEnabled ? null : (
            <button type="button" className="default" onClick={handleStartTotpSetup}>
              Enable authenticator (2FA)
            </button>
          )}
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
        <p className="status-bar-field">{totpEnabled ? "2FA on" : "Metadata only"}</p>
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

      {/* TOTP setup dialog — shown once when enabling 2FA */}
      {totpSetup ? (
        <div className="win-overlay" role="dialog" aria-label="Enable authenticator">
          <div className="window win-dialog">
            <div className="title-bar">
              <div className="title-bar-text">Set Up Authenticator</div>
              <div className="title-bar-controls">
                <button
                  aria-label="Close"
                  type="button"
                  onClick={() => {
                    setTotpSetup(null);
                    setTotpCode("");
                  }}
                />
              </div>
            </div>
            <div className="window-body">
              <p style={{ marginTop: 0 }}>
                Scan this QR code with your authenticator app (Google Authenticator, Authy,
                1Password, etc.).
              </p>
              {totpSetup.qrDataUrl ? (
                <div style={{ textAlign: "center", margin: "8px 0" }}>
                  <img
                    src={totpSetup.qrDataUrl}
                    alt="QR code for authenticator app"
                    width={200}
                    height={200}
                  />
                </div>
              ) : null}
              <p className="win-hint" style={{ marginTop: 0 }}>
                Or enter this secret manually:
              </p>
              <div
                className="sunken-panel"
                style={{ padding: 8, wordBreak: "break-all", textAlign: "center" }}
              >
                <code style={{ fontSize: 14, letterSpacing: 1 }}>
                  {formatSecretForDisplay(totpSetup.secretBase32)}
                </code>
              </div>
              <div className="field-row-stacked" style={{ width: "100%", marginTop: 8 }}>
                <label htmlFor="totp-confirm">Enter the 6-digit code from your app:</label>
                <input
                  id="totp-confirm"
                  type="text"
                  inputMode="numeric"
                  autoComplete="one-time-code"
                  maxLength={6}
                  placeholder="000000"
                  value={totpCode}
                  onChange={(event) =>
                    setTotpCode(event.target.value.replace(/[^0-9]/g, "").slice(0, 6))
                  }
                />
              </div>
              <p className="win-hint" style={{ marginTop: 0 }}>
                Once enabled, you will need a 6-digit code every time you log in. This cannot be
                turned off.
              </p>
              <div className="win-dialog-actions">
                <button
                  type="button"
                  onClick={handleConfirmTotp}
                  disabled={totpBusy || totpCode.length !== 6}
                >
                  {totpBusy ? "Enabling…" : "Enable"}
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setTotpSetup(null);
                    setTotpCode("");
                  }}
                >
                  Cancel
                </button>
              </div>
            </div>
          </div>
        </div>
      ) : null}
    </div>
  );
}
