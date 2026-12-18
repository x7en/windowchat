import { useEffect, useState, type FormEvent } from "react";
import QRCode from "qrcode";

import { ConfirmDialog } from "@/components/ConfirmDialog";
import {
  siteAdminMetrics,
  siteAdminRemoveRoom,
  siteAdminRooms,
  type SiteAdminRoomRow,
} from "@/lib/roomAdmin.functions";
import {
  disableIdentityTotp,
  disableRoomTotp,
  enableIdentityTotp,
  enableRoomTotp,
  roomHasIdentityTotp,
  roomHasTotp,
} from "@/lib/rooms";
import { formatBytes, type AdminMetrics, type Measured } from "@/lib/adminMetrics";
import { formatSecretForDisplay, generateTotpSecret, totpUri } from "@/lib/totp";

interface PolarisDashboardProps {
  roomId: string;
  roomName: string;
  onSignOut: () => void;
}

type TotpKind = "identity" | "password";

interface TotpSetupState {
  kind: TotpKind;
  secretHex: string;
  base32: string;
  qrDataUrl: string;
  code: string;
  busy: boolean;
  error: string | null;
}

function formatMeasured(m: Measured, formatter?: (n: number) => string): string {
  if (m.status === "ok") return formatter ? formatter(m.value) : String(m.value);
  return "—";
}

function formatWhen(iso: string | null): string {
  if (!iso) return "never";
  const d = new Date(iso);
  const now = new Date();
  const diff = now.getTime() - d.getTime();
  if (diff < 60_000) return "just now";
  if (diff < 3_600_000) return `${Math.floor(diff / 60_000)}m ago`;
  if (diff < 86_400_000) return `${Math.floor(diff / 3_600_000)}h ago`;
  return d.toLocaleDateString();
}

export function PolarisDashboard({ roomId, roomName, onSignOut }: PolarisDashboardProps) {
  const [rows, setRows] = useState<SiteAdminRoomRow[]>([]);
  const [busy, setBusy] = useState(false);
  const [pending, setPending] = useState<SiteAdminRoomRow | null>(null);
  const [metrics, setMetrics] = useState<AdminMetrics | null>(null);
  const [metricsError, setMetricsError] = useState<string | null>(null);

  // Dual TOTP status
  const [passwordTotpEnabled, setPasswordTotpEnabled] = useState(false);
  const [identityTotpEnabled, setIdentityTotpEnabled] = useState(false);
  const [totpLoading, setTotpLoading] = useState(true);

  // TOTP setup dialog
  const [totpSetup, setTotpSetup] = useState<TotpSetupState | null>(null);

  // TOTP reset dialog
  const [resetKind, setResetKind] = useState<TotpKind | null>(null);
  const [resetCode, setResetCode] = useState("");
  const [resetBusy, setResetBusy] = useState(false);
  const [resetError, setResetError] = useState<string | null>(null);

  useEffect(() => {
    void load();
    void loadTotpStatus();
  }, []);

  async function load() {
    setBusy(true);
    try {
      setRows(await siteAdminRooms());
    } catch {
      // ignore — the table just stays empty
    } finally {
      setBusy(false);
    }
    try {
      setMetrics(await siteAdminMetrics());
      setMetricsError(null);
    } catch (e) {
      setMetricsError(e instanceof Error ? e.message : "Metrics unavailable");
    }
  }

  async function loadTotpStatus() {
    setTotpLoading(true);
    try {
      const [hasPw, hasId] = await Promise.all([
        roomHasTotp(roomId),
        roomHasIdentityTotp(roomId),
      ]);
      setPasswordTotpEnabled(hasPw);
      setIdentityTotpEnabled(hasId);
    } catch {
      // ignore
    } finally {
      setTotpLoading(false);
    }
  }

  // ── TOTP setup: generate secret, build QR, open dialog ───────────
  async function handleStartTotpSetup(kind: TotpKind) {
    const { hex, base32 } = generateTotpSecret();
    const digits = kind === "identity" ? 5 : 8;
    const label = `${roomName} (${kind})`;
    const uri = totpUri(label, base32, digits);
    try {
      const qrDataUrl = await QRCode.toDataURL(uri, { width: 200, margin: 1 });
      setTotpSetup({ kind, secretHex: hex, base32, qrDataUrl, code: "", busy: false, error: null });
    } catch {
      setTotpSetup({ kind, secretHex: hex, base32, qrDataUrl: "", code: "", busy: false, error: "QR code generation failed. Use the manual entry below." });
    }
  }

  // ── TOTP setup: verify code, enable on backend ───────────────────
  async function handleConfirmTotp(event: FormEvent) {
    event.preventDefault();
    if (!totpSetup) return;
    setTotpSetup({ ...totpSetup, busy: true, error: null });
    try {
      const code = totpSetup.code.trim();
      const ok =
        totpSetup.kind === "identity"
          ? await enableIdentityTotp(roomId, totpSetup.secretHex, code)
          : await enableRoomTotp(roomId, totpSetup.secretHex, code);
      if (ok) {
        if (totpSetup.kind === "identity") setIdentityTotpEnabled(true);
        else setPasswordTotpEnabled(true);
        setTotpSetup(null);
      } else {
        setTotpSetup({
          ...totpSetup,
          busy: false,
          error:
            "The code didn't verify. Make sure your authenticator app shows the right entry (check the digit count and account name) and try again.",
        });
      }
    } catch {
      setTotpSetup({ ...totpSetup, busy: false, error: "Something went wrong. Please try again." });
    }
  }

  // ── TOTP reset: verify code, disable on backend ──────────────────
  async function handleResetTotp(event: FormEvent) {
    event.preventDefault();
    if (!resetKind) return;
    setResetBusy(true);
    setResetError(null);
    try {
      const code = resetCode.trim();
      const ok =
        resetKind === "identity"
          ? await disableIdentityTotp(roomId, code)
          : await disableRoomTotp(roomId, code);
      if (ok) {
        if (resetKind === "identity") setIdentityTotpEnabled(false);
        else setPasswordTotpEnabled(false);
        setResetKind(null);
        setResetCode("");
      } else {
        setResetError("The code didn't verify. Try again.");
      }
    } catch {
      setResetError("Something went wrong. Please try again.");
    } finally {
      setResetBusy(false);
    }
  }

  async function handleDeleteRoom() {
    if (!pending) return;
    try {
      await siteAdminRemoveRoom({ data: { roomId: pending.roomId } });
      setPending(null);
      void load();
    } catch {
      // keep the dialog open so the error is visible
    }
  }

  return (
    <div style={{ marginTop: 12 }}>
      <div className="window">
        <div className="title-bar">
          <div className="title-bar-text">POLARIS — Site Administration — {roomName}</div>
        </div>
        <div className="window-body">
          {/* ── Refresh / Log Off ─────────────────────────────────── */}
          <div className="field-row" style={{ justifyContent: "space-between" }}>
            <p style={{ margin: 0 }}>
              {busy ? "Loading…" : `${rows.length} room(s) — stalest first`}
            </p>
            <div>
              <button type="button" onClick={() => void load()} disabled={busy}>
                Refresh
              </button>{" "}
              <button type="button" onClick={onSignOut}>
                Log Off
              </button>
            </div>
          </div>

          {/* ════════════════════════════════════════════════════════════
              POLARIS SECURITY SETTINGS
              At the very top, before any scrollable content, so the setup
              buttons are always visible without scrolling. This fixes the
              original issue where the authenticator button was hidden below
              the rooms table.
              ════════════════════════════════════════════════════════════ */}
          <div className="sunken-panel" style={{ padding: 12, marginTop: 8, marginBottom: 8 }}>
            <strong style={{ fontSize: 14 }}>🔒 POLARIS SECURITY SETTINGS</strong>
            <p className="win-hint" style={{ margin: "4px 0 8px" }}>
              Two independently configurable dynamic authentication mechanisms.
              Each has its own secret and enrollment. Enroll both for maximum
              security, or either one independently.
            </p>

            {/* ① Dynamic Room Identity (5-digit TOTP) */}
            <div style={{ marginBottom: 8, paddingBottom: 8, borderBottom: "1px solid #dfdfdf" }}>
              <strong>① Dynamic Room Identity</strong>
              <p className="win-hint" style={{ margin: "2px 0" }}>
                {identityTotpEnabled
                  ? "✓ Enabled — The room ID includes a rotating 5-digit suffix. Enter it from your authenticator at login (e.g. polaris-72943)."
                  : "Not enabled — When enabled, the room ID includes a rotating 5-digit code from a separate authenticator entry. The room can't even be named without the authenticator."}
              </p>
              {!totpLoading ? (
                <div className="field-row" style={{ gap: 4 }}>
                  {identityTotpEnabled ? (
                    <button
                      type="button"
                      onClick={() => {
                        setResetKind("identity");
                        setResetCode("");
                        setResetError(null);
                      }}
                    >
                      Reset Identity Authenticator
                    </button>
                  ) : (
                    <button
                      type="button"
                      className="default"
                      onClick={() => void handleStartTotpSetup("identity")}
                    >
                      Set up Identity Authenticator
                    </button>
                  )}
                </div>
              ) : null}
            </div>

            {/* ② Dynamic Password (8-digit TOTP) */}
            <div style={{ marginBottom: 8, paddingBottom: 8, borderBottom: "1px solid #dfdfdf" }}>
              <strong>② Dynamic Password</strong>
              <p className="win-hint" style={{ margin: "2px 0" }}>
                {passwordTotpEnabled
                  ? "✓ Enabled — An 8-digit code from your authenticator is required alongside the static password at every login."
                  : "Not enabled — When enabled, an 8-digit TOTP code is required in addition to the static password."}
              </p>
              {!totpLoading ? (
                <div className="field-row" style={{ gap: 4 }}>
                  {passwordTotpEnabled ? (
                    <button
                      type="button"
                      onClick={() => {
                        setResetKind("password");
                        setResetCode("");
                        setResetError(null);
                      }}
                    >
                      Reset Password Authenticator
                    </button>
                  ) : (
                    <button
                      type="button"
                      className="default"
                      onClick={() => void handleStartTotpSetup("password")}
                    >
                      Set up Password Authenticator
                    </button>
                  )}
                </div>
              ) : null}
            </div>

            {/* Enrollment status */}
            <div>
              <strong>Enrollment Status</strong>
              <div style={{ marginTop: 4, display: "flex", gap: 24 }}>
                <span>
                  Identity (5-digit):{" "}
                  {totpLoading
                    ? "…"
                    : identityTotpEnabled
                      ? "✓ Enabled"
                      : "✗ Not enrolled"}
                </span>
                <span>
                  Password (8-digit):{" "}
                  {totpLoading
                    ? "…"
                    : passwordTotpEnabled
                      ? "✓ Enabled"
                      : "✗ Not enrolled"}
                </span>
              </div>
            </div>
          </div>

          {/* ── Rooms table (scrollable) ──────────────────────────── */}
          <div className="sunken-panel" style={{ maxHeight: 300, overflow: "auto" }}>
            <table className="interactive" style={{ width: "100%" }}>
              <thead>
                <tr>
                  <th>Room</th>
                  <th>Room ID</th>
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
                    <td>
                      <code style={{ fontSize: 12 }}>{row.roomCode}</code>
                    </td>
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
                    <td colSpan={6}>No rooms yet.</td>
                  </tr>
                ) : null}
              </tbody>
            </table>
          </div>

          {/* ── Metrics ────────────────────────────────────────────── */}
          {metricsError ? (
            <p role="alert" className="win-error" style={{ marginTop: 8 }}>
              {metricsError}
            </p>
          ) : metrics ? (
            <div style={{ marginTop: 8 }}>
              <strong>Infrastructure Metrics</strong>
              <div className="sunken-panel" style={{ padding: 8, marginTop: 4 }}>
                <p style={{ margin: 0 }}>
                  Database: {formatMeasured(metrics.database.bytes, formatBytes)} ·{" "}
                  {formatMeasured(metrics.database.connections)} /{" "}
                  {formatMeasured(metrics.database.maxConnections)} connections ·{" "}
                  Cache: {formatMeasured(metrics.database.cacheHitPercent, (n) => `${n}%`)}
                </p>
                <p style={{ margin: "4px 0 0" }}>
                  Storage: {formatMeasured(metrics.storage.totalBytes, formatBytes)} ·{" "}
                  {formatMeasured(metrics.storage.fileCount)} files ·{" "}
                  {formatMeasured(metrics.storage.objectCount)} objects
                </p>
              </div>
            </div>
          ) : null}

          {/* Version */}
          <p className="win-hint" title={`Built ${__BUILD_TIME__} UTC`} style={{ marginTop: 8 }}>
            v{__APP_VERSION__} · Build {__BUILD_LABEL__} · Room: {roomId}
          </p>
        </div>
        <div className="status-bar">
          <p className="status-bar-field">POLARIS</p>
          <p className="status-bar-field">
            Identity: {identityTotpEnabled ? "on" : "off"} · Password TOTP:{" "}
            {passwordTotpEnabled ? "on" : "off"}
          </p>
        </div>
      </div>

      {/* ══ TOTP Setup Dialog ═════════════════════════════════════════ */}
      {totpSetup ? (
        <div
          className="win-overlay"
          role="dialog"
          aria-label={`Set up ${totpSetup.kind} authenticator`}
        >
          <div className="window win-dialog">
            <div className="title-bar">
              <div className="title-bar-text">
                {totpSetup.kind === "identity"
                  ? "Set up Dynamic Room Identity (5-digit TOTP)"
                  : "Set up Dynamic Password (8-digit TOTP)"}
              </div>
              <div className="title-bar-controls">
                <button aria-label="Close" type="button" onClick={() => setTotpSetup(null)} />
              </div>
            </div>
            <div className="window-body">
              <p style={{ marginTop: 0 }}>
                {totpSetup.kind === "identity"
                  ? "Scan this QR code with your authenticator app. It creates a 5-digit code that you append to the room name at login (e.g. polaris-72943)."
                  : "Scan this QR code with your authenticator app. It creates an 8-digit code that you enter alongside your password at login."}
              </p>
              <p className="win-hint" style={{ marginTop: 0 }}>
                Both entries appear separately in your app — look for{" "}
                <strong>WindowChat: {roomName} (identity)</strong> and{" "}
                <strong>WindowChat: {roomName} (password)</strong>. Most authenticator apps
                (Google Authenticator, Microsoft Authenticator, Authy, 1Password, Bitwarden)
                support multiple entries with different digit counts.
              </p>
              {totpSetup.qrDataUrl ? (
                <div style={{ textAlign: "center", margin: "8px 0" }}>
                  <img
                    src={totpSetup.qrDataUrl}
                    alt="QR code for authenticator enrollment"
                    width={200}
                    height={200}
                  />
                </div>
              ) : null}
              <div className="sunken-panel" style={{ padding: 8 }}>
                <p style={{ margin: 0 }}>
                  <strong>Manual entry (if you can't scan):</strong>
                </p>
                <p
                  style={{
                    margin: "4px 0 0",
                    fontFamily: "monospace",
                    wordBreak: "break-all",
                  }}
                >
                  {formatSecretForDisplay(totpSetup.base32)}
                </p>
                <p className="win-hint" style={{ margin: "4px 0 0" }}>
                  Issuer: WindowChat · Account: {roomName} ({totpSetup.kind}) · Digits:{" "}
                  {totpSetup.kind === "identity" ? 5 : 8} · Period: 30s · Algorithm: SHA-1
                </p>
              </div>
              <form onSubmit={handleConfirmTotp}>
                <div className="field-row-stacked" style={{ width: "100%", marginTop: 8 }}>
                  <label htmlFor="totp-verify">
                    Enter the {totpSetup.kind === "identity" ? 5 : 8}-digit code from your
                    authenticator to verify and enable:
                  </label>
                  <input
                    id="totp-verify"
                    type="text"
                    inputMode="numeric"
                    autoComplete="one-time-code"
                    placeholder={totpSetup.kind === "identity" ? "00000" : "00000000"}
                    value={totpSetup.code}
                    onChange={(e) =>
                      setTotpSetup({ ...totpSetup, code: e.target.value })
                    }
                    style={{ fontFamily: "monospace", fontSize: 16, letterSpacing: 2 }}
                    autoFocus
                  />
                </div>
                {totpSetup.error ? (
                  <p className="win-error" style={{ marginTop: 4 }}>
                    {totpSetup.error}
                  </p>
                ) : null}
                <div className="win-dialog-actions">
                  <button type="button" onClick={() => setTotpSetup(null)}>
                    Cancel
                  </button>
                  <button
                    type="submit"
                    className="default"
                    disabled={totpSetup.busy || totpSetup.code.trim().length === 0}
                  >
                    {totpSetup.busy ? "Verifying…" : "Verify & Enable"}
                  </button>
                </div>
              </form>
              <p className="win-hint" style={{ marginTop: 8 }}>
                ⚠ The secret is shown only during setup. After you click Verify &amp; Enable,
                it can never be viewed again. If you lose access to your authenticator, use the
                recovery phrase to reclaim admin access.
              </p>
            </div>
          </div>
        </div>
      ) : null}

      {/* ══ TOTP Reset Dialog ════════════════════════════════════════ */}
      {resetKind ? (
        <div
          className="win-overlay"
          role="dialog"
          aria-label={`Reset ${resetKind} authenticator`}
        >
          <div className="window win-dialog">
            <div className="title-bar">
              <div className="title-bar-text">
                Reset {resetKind === "identity" ? "Dynamic Room Identity" : "Dynamic Password"}{" "}
                TOTP
              </div>
              <div className="title-bar-controls">
                <button aria-label="Close" type="button" onClick={() => setResetKind(null)} />
              </div>
            </div>
            <div className="window-body">
              <p style={{ marginTop: 0 }}>
                Enter the current {resetKind === "identity" ? "5-digit" : "8-digit"} code from
                your authenticator to reset this mechanism. After resetting, you can set it up
                again with a new secret.
              </p>
              <form onSubmit={handleResetTotp}>
                <div className="field-row-stacked" style={{ width: "100%" }}>
                  <label htmlFor="reset-code">Current code:</label>
                  <input
                    id="reset-code"
                    type="text"
                    inputMode="numeric"
                    autoComplete="one-time-code"
                    value={resetCode}
                    onChange={(e) => setResetCode(e.target.value)}
                    style={{ fontFamily: "monospace", fontSize: 16, letterSpacing: 2 }}
                    autoFocus
                  />
                </div>
                {resetError ? (
                  <p className="win-error" style={{ marginTop: 4 }}>
                    {resetError}
                  </p>
                ) : null}
                <div className="win-dialog-actions">
                  <button type="button" onClick={() => setResetKind(null)}>
                    Cancel
                  </button>
                  <button
                    type="submit"
                    disabled={resetBusy || resetCode.trim().length === 0}
                  >
                    {resetBusy ? "Verifying…" : "Reset"}
                  </button>
                </div>
              </form>
            </div>
          </div>
        </div>
      ) : null}

      {/* ══ Delete Room Confirmation ════════════════════════════════ */}
      {pending ? (
        <ConfirmDialog
          title="Delete Room"
          message={`Delete "${pending.roomName}"? This removes all messages, members, and media. This cannot be undone.`}
          confirmLabel="Delete"
          onConfirm={handleDeleteRoom}
          onCancel={() => setPending(null)}
        />
      ) : null}
    </div>
  );
}
