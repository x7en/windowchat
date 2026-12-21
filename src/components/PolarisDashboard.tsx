import { useEffect, useState, type FormEvent } from "react";
import QRCode from "qrcode";

import { ConfirmDialog } from "@/components/ConfirmDialog";
import {
  AlertIcon,
  CheckIcon,
  DatabaseIcon,
  FingerprintIcon,
  HardDriveIcon,
  KeyIcon,
  LogoutIcon,
  RefreshIcon,
  ShieldIcon,
  TimesIcon,
  TrashIcon,
} from "@/components/PolarisIcons";
import {
  siteAdminMetrics,
  siteAdminRemoveRoom,
  siteAdminRooms,
  siteAdminInactiveCount,
  siteAdminCleanupInactive,
  adminGenerateRecoveryCodes,
  adminConfirmRecoveryCodes,
  adminListRecoveryAlerts,
  adminCancelRecovery,
  adminStartSession,
  adminTouchSession,
  adminEndSession,
  adminVerifyStepUp,
  adminCheckStepUp,
  type SiteAdminRoomRow,
} from "@/lib/roomAdmin.functions";
import {
  changeRoomPassword,
  disableIdentityTotp,
  disableRoomTotp,
  enableIdentityTotp,
  enableRoomTotp,
  roomHasIdentityTotp,
  roomHasTotp,
  setRoomRecoveryPhrase,
} from "@/lib/rooms";
import { readRoomKey } from "@/lib/roomCrypto";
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
  if (!iso) return "Never";
  const d = new Date(iso);
  const now = new Date();
  const diff = now.getTime() - d.getTime();
  if (diff < 60_000) return "Just now";
  if (diff < 3_600_000) return `${Math.floor(diff / 60_000)}m ago`;
  if (diff < 86_400_000) return `${Math.floor(diff / 3_600_000)}h ago`;
  return d.toLocaleDateString();
}

/** A compact enabled/disabled status badge with icon. */
function StatusBadge({ enabled, label }: { enabled: boolean; label: string }) {
  return (
    <span className={`polaris-status-badge ${enabled ? "polaris-badge-on" : "polaris-badge-off"}`}>
      {enabled ? <CheckIcon size={10} /> : <TimesIcon size={10} />}
      {label}
    </span>
  );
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
  const [totpError, setTotpError] = useState<string | null>(null);

  // TOTP setup dialog
  const [totpSetup, setTotpSetup] = useState<TotpSetupState | null>(null);

  // TOTP reset dialog
  const [resetKind, setResetKind] = useState<TotpKind | null>(null);
  const [resetCode, setResetCode] = useState("");
  const [resetBusy, setResetBusy] = useState(false);
  const [resetError, setResetError] = useState<string | null>(null);

  // H-4: Recovery codes
  const [recoveryCodes, setRecoveryCodes] = useState<string[] | null>(null);
  const [recoveryConfirmCode, setRecoveryConfirmCode] = useState("");
  const [recoveryCodeBusy, setRecoveryCodeBusy] = useState(false);
  const [recoveryCodesConfirmed, setRecoveryCodesConfirmed] = useState(false);
  const [recoveryAlerts, setRecoveryAlerts] = useState<
    Array<{
      id: string;
      method: string;
      status: string;
      created_at: string;
      completes_at: string | null;
    }>
  >([]);

  // O-2: Admin session
  const [adminSessionId, setAdminSessionId] = useState<string | null>(null);
  const [sessionStatus, setSessionStatus] = useState<string>("active");

  // O-3: Step-up auth
  const [stepUpCode, setStepUpCode] = useState("");
  const [stepUpBusy, setStepUpBusy] = useState(false);
  const [stepUpTier, setStepUpTier] = useState<"sensitive" | "critical" | null>(null);
  const [stepUpError, setStepUpError] = useState<string | null>(null);

  // Credential management
  const [showKeyDialog, setShowKeyDialog] = useState(false);
  const [encryptionKey, setEncryptionKey] = useState<string | null>(null);
  const [showChangePassword, setShowChangePassword] = useState(false);
  const [newPassword, setNewPassword] = useState("");
  const [passwordBusy, setPasswordBusy] = useState(false);
  const [passwordError, setPasswordError] = useState<string | null>(null);
  const [passwordSuccess, setPasswordSuccess] = useState(false);
  const [showRecoverySetup, setShowRecoverySetup] = useState(false);
  const [newRecoveryPhrase, setNewRecoveryPhrase] = useState("");
  const [recoveryBusy, setRecoveryBusy] = useState(false);
  const [recoveryError, setRecoveryError] = useState<string | null>(null);
  const [recoverySuccess, setRecoverySuccess] = useState(false);

  // Inactive user cleanup
  const [inactiveCount, setInactiveCount] = useState<{
    inactiveProfiles: number;
    recycledTagsAvailable: number;
  } | null>(null);
  const [cleanupBusy, setCleanupBusy] = useState(false);
  const [cleanupResult, setCleanupResult] = useState<string | null>(null);

  useEffect(() => {
    void load();
    void loadTotpStatus();
    void loadInactiveCount();
    void handleStartSession();
    void loadRecoveryAlerts();
  }, []);

  // O-2: Touch the admin session every 60 seconds to keep it alive
  // and detect idle/absolute expiry.
  useEffect(() => {
    if (!adminSessionId) return;
    const timer = window.setInterval(async () => {
      try {
        const { status } = await adminTouchSession({ data: { sessionId: adminSessionId } });
        setSessionStatus(status);
        if (status !== "active") {
          setAdminSessionId(null);
        }
      } catch {
        // ignore — the session will expire on its own
      }
    }, 60_000);
    return () => window.clearInterval(timer);
  }, [adminSessionId]);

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

  async function loadInactiveCount() {
    try {
      setInactiveCount(await siteAdminInactiveCount({ data: { days: 90 } }));
    } catch {
      // ignore
    }
  }

  async function handleCleanup() {
    setCleanupBusy(true);
    setCleanupResult(null);
    try {
      // H-1: Always dry-run first. Shows how many would be marked/deleted
      // without actually deleting anything.
      const dryResult = await siteAdminCleanupInactive({
        data: { days: 90, dryRun: true },
      });
      if (dryResult.markedCount === 0) {
        setCleanupResult("No inactive users to clean up.");
        setCleanupBusy(false);
        return;
      }
      setCleanupResult(
        `Dry run: ${dryResult.markedCount} user${dryResult.markedCount === 1 ? "" : "s"} would be marked for deletion (14-day quarantine, then deletion). No users were deleted.`,
      );
      // The admin must click again to confirm. This two-step flow prevents
      // accidental deletion. The actual deletion is triggered by the
      // "Confirm Deletion" button which calls handleCleanupConfirm().
    } catch (e) {
      setCleanupResult(e instanceof Error ? e.message : "Cleanup failed.");
    } finally {
      setCleanupBusy(false);
    }
  }

  async function handleCleanupConfirm() {
    // SECURITY: O-3 — cleanup is a critical action requiring step-up.
    const ok = await requireStepUp("critical");
    if (!ok) {
      setCleanupResult("Enter your Key B code in the Admin Session panel first.");
      return;
    }
    setCleanupBusy(true);
    setCleanupResult(null);
    try {
      const result = await siteAdminCleanupInactive({
        data: { days: 90, dryRun: false },
      });
      setCleanupResult(
        `Deleted ${result.deletedCount} user${result.deletedCount === 1 ? "" : "s"}, recycled ${result.recycledTags} tag${result.recycledTags === 1 ? "" : "s"}. ${result.markedCount} additional user${result.markedCount === 1 ? "" : "s"} marked for quarantine.`,
      );
      void loadInactiveCount();
    } catch (e) {
      setCleanupResult(e instanceof Error ? e.message : "Cleanup failed.");
    } finally {
      setCleanupBusy(false);
    }
  }

  async function loadTotpStatus() {
    setTotpLoading(true);
    setTotpError(null);
    try {
      const [hasPw, hasId] = await Promise.all([roomHasTotp(roomId), roomHasIdentityTotp(roomId)]);
      setPasswordTotpEnabled(hasPw);
      setIdentityTotpEnabled(hasId);
    } catch {
      // B-3: Don't silently show OFF — the lookup may have failed.
      setTotpError("Could not load TOTP status. Refresh to try again.");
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
      setTotpSetup({
        kind,
        secretHex: hex,
        base32,
        qrDataUrl: "",
        code: "",
        busy: false,
        error: "QR code generation failed. Use the manual entry below.",
      });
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

  // ── Show encryption key (reads from localStorage, never from server) ──
  function handleShowKey() {
    const stored = readRoomKey(roomId);
    setEncryptionKey(stored);
    setShowKeyDialog(true);
  }

  // ── Change room password (admin only, no TOTP needed) ────────────
  async function handleChangePassword(event: FormEvent) {
    event.preventDefault();
    if (newPassword.length < 12) return;
    setPasswordBusy(true);
    setPasswordError(null);
    setPasswordSuccess(false);
    try {
      const ok = await changeRoomPassword(roomId, newPassword);
      if (ok) {
        setPasswordSuccess(true);
        setNewPassword("");
        setTimeout(() => {
          setShowChangePassword(false);
          setPasswordSuccess(false);
        }, 2000);
      } else {
        setPasswordError("Could not change the password. Make sure you are the room admin.");
      }
    } catch {
      setPasswordError("Something went wrong. Please try again.");
    } finally {
      setPasswordBusy(false);
    }
  }

  // ── Set recovery phrase (admin only) ─────────────────────────────
  async function handleSetRecovery(event: FormEvent) {
    event.preventDefault();
    if (newRecoveryPhrase.trim().length < 12) {
      setRecoveryError("Recovery phrase must be at least 8 characters.");
      return;
    }
    setRecoveryBusy(true);
    setRecoveryError(null);
    setRecoverySuccess(false);
    try {
      const ok = await setRoomRecoveryPhrase(roomId, newRecoveryPhrase.trim());
      if (ok) {
        setRecoverySuccess(true);
        setNewRecoveryPhrase("");
        setTimeout(() => {
          setShowRecoverySetup(false);
          setRecoverySuccess(false);
        }, 2000);
      } else {
        setRecoveryError("Could not set the recovery phrase. Make sure you are the room admin.");
      }
    } catch {
      setRecoveryError("Something went wrong. Please try again.");
    } finally {
      setRecoveryBusy(false);
    }
  }

  // ── H-4: Recovery codes ─────────────────────────────────────────
  // SECURITY: H-4 — generates 10 one-time codes, shown once. The user
  // must type one back to confirm they saved them.
  async function handleGenerateRecoveryCodes() {
    setRecoveryCodeBusy(true);
    try {
      const { codes } = await adminGenerateRecoveryCodes({ data: { roomId } });
      setRecoveryCodes(codes);
      setRecoveryCodesConfirmed(false);
    } catch {
      setRecoveryError("Could not generate recovery codes. Try again.");
    } finally {
      setRecoveryCodeBusy(false);
    }
  }

  async function handleConfirmRecoveryCodes() {
    setRecoveryCodeBusy(true);
    setRecoveryError(null);
    try {
      const { confirmed } = await adminConfirmRecoveryCodes({
        data: { roomId, code: recoveryConfirmCode.trim() },
      });
      if (confirmed) {
        setRecoveryCodesConfirmed(true);
        setRecoveryCodes(null);
        setRecoveryConfirmCode("");
      } else {
        setRecoveryError("That code does not match. Check your saved codes and try again.");
      }
    } catch {
      setRecoveryError("Could not verify the code. Try again.");
    } finally {
      setRecoveryCodeBusy(false);
    }
  }

  async function loadRecoveryAlerts() {
    try {
      const { alerts } = await adminListRecoveryAlerts({ data: { roomId } });
      setRecoveryAlerts(alerts);
    } catch {
      // ignore
    }
  }

  async function handleCancelRecovery(alertId: string) {
    try {
      await adminCancelRecovery({ data: { alertId } });
      void loadRecoveryAlerts();
    } catch {
      // ignore
    }
  }

  // ── O-2: Admin session ──────────────────────────────────────────
  async function handleStartSession() {
    try {
      const { sessionId } = await adminStartSession({ data: { roomId } });
      setAdminSessionId(sessionId);
    } catch {
      // ignore
    }
  }

  async function handleEndSession() {
    if (!adminSessionId) return;
    try {
      await adminEndSession({ data: { sessionId: adminSessionId } });
      setAdminSessionId(null);
      setSessionStatus("ended");
    } catch {
      // ignore
    }
  }

  // ── O-3: Step-up auth ───────────────────────────────────────────
  // SECURITY: O-3 — verifies Key B code and records step-up for the
  // given tier. Sensitive = 5 min validity. Critical = separate,
  // also 5 min, requires fresh code.
  // Call requireStepUp('critical') before destructive actions.
  async function requireStepUp(tier: "sensitive" | "critical"): Promise<boolean> {
    if (!adminSessionId) return false;
    try {
      const { hasStepUp } = await adminCheckStepUp({ data: { sessionId: adminSessionId, tier } });
      if (hasStepUp) return true;
      // Prompt for step-up.
      setStepUpTier(tier);
      setStepUpError(null);
      return false;
    } catch {
      return false;
    }
  }

  async function handleVerifyStepUp() {
    if (!adminSessionId || !stepUpTier) return;
    setStepUpBusy(true);
    setStepUpError(null);
    try {
      await adminVerifyStepUp({
        data: { roomId, sessionId: adminSessionId, code: stepUpCode.trim(), tier: stepUpTier },
      });
      setStepUpCode("");
      setStepUpTier(null);
    } catch (error) {
      setStepUpError(error instanceof Error ? error.message : "Could not verify the code.");
    } finally {
      setStepUpBusy(false);
    }
  }

  return (
    <div className="polaris-window">
      <div className="window">
        <div className="title-bar">
          <div className="title-bar-text">POLARIS — Site Administration — {roomName}</div>
        </div>
        <div className="window-body">
          {/* ── Refresh / Log Off ─────────────────────────────────── */}
          <div
            className="field-row"
            style={{ justifyContent: "space-between", alignItems: "center" }}
          >
            <p style={{ margin: 0, fontSize: 12 }}>
              {busy ? "Loading…" : `${rows.length} room${rows.length === 1 ? "" : "s"}`}
            </p>
            <div className="field-row" style={{ gap: 4 }}>
              <button
                type="button"
                className="polaris-btn"
                onClick={() => void load()}
                disabled={busy}
              >
                <RefreshIcon size={13} /> Refresh
              </button>
              <button type="button" className="polaris-btn" onClick={onSignOut}>
                <LogoutIcon size={13} /> Log Off
              </button>
            </div>
          </div>

          {/* ════════════════════════════════════════════════════════════
              POLARIS SECURITY SETTINGS
              ════════════════════════════════════════════════════════════ */}
          <div className="sunken-panel polaris-security-panel">
            <div className="polaris-heading">
              <ShieldIcon size={15} />
              POLARIS SECURITY SETTINGS
            </div>
            <p className="win-hint">
              Two independently configurable dynamic authentication mechanisms. Each has its own
              secret and enrollment. Enroll both for maximum security, or either one independently.
            </p>

            {totpError ? (
              <p className="win-hint" style={{ color: "var(--win-clr-hot)" }}>
                <AlertIcon size={12} /> {totpError}
              </p>
            ) : null}

            {/* ① Dynamic Room Identity (5-digit TOTP) */}
            <div className="polaris-mechanism">
              <div className="polaris-mechanism-header">
                <FingerprintIcon size={14} />
                <strong>Dynamic Room Identity</strong>
                {!totpLoading ? (
                  <StatusBadge
                    enabled={identityTotpEnabled}
                    label={identityTotpEnabled ? "ON" : "OFF"}
                  />
                ) : null}
              </div>
              <p
                className={`win-hint polaris-mechanism-status ${identityTotpEnabled ? "polaris-status-on" : "polaris-status-off"}`}
              >
                {identityTotpEnabled ? (
                  <>
                    <CheckIcon size={12} /> The room ID includes a rotating 5-digit suffix. Enter it
                    from your authenticator at login (e.g. {roomName}-72943).
                  </>
                ) : (
                  <>
                    <TimesIcon size={12} /> When enabled, the room ID includes a rotating 5-digit
                    code from a separate authenticator entry. The room can't even be named without
                    the authenticator.
                  </>
                )}
              </p>
              {!totpLoading ? (
                identityTotpEnabled ? (
                  <button
                    type="button"
                    className="polaris-btn"
                    onClick={() => {
                      setResetKind("identity");
                      setResetCode("");
                      setResetError(null);
                    }}
                  >
                    <RefreshIcon size={12} /> Reset Identity Authenticator
                  </button>
                ) : (
                  <button
                    type="button"
                    className="default polaris-btn"
                    onClick={() => void handleStartTotpSetup("identity")}
                  >
                    <FingerprintIcon size={12} /> Set up Identity Authenticator
                  </button>
                )
              ) : null}
            </div>

            {/* ② Dynamic Password (8-digit TOTP) */}
            <div className="polaris-mechanism">
              <div className="polaris-mechanism-header">
                <KeyIcon size={14} />
                <strong>Dynamic Password</strong>
                {!totpLoading ? (
                  <StatusBadge
                    enabled={passwordTotpEnabled}
                    label={passwordTotpEnabled ? "ON" : "OFF"}
                  />
                ) : null}
              </div>
              <p
                className={`win-hint polaris-mechanism-status ${passwordTotpEnabled ? "polaris-status-on" : "polaris-status-off"}`}
              >
                {passwordTotpEnabled ? (
                  <>
                    <CheckIcon size={12} /> An 8-digit code from your authenticator is required
                    alongside the static password at every login.
                  </>
                ) : (
                  <>
                    <TimesIcon size={12} /> When enabled, an 8-digit TOTP code is required in
                    addition to the static password.
                  </>
                )}
              </p>
              {!totpLoading ? (
                passwordTotpEnabled ? (
                  <button
                    type="button"
                    className="polaris-btn"
                    onClick={() => {
                      setResetKind("password");
                      setResetCode("");
                      setResetError(null);
                    }}
                  >
                    <RefreshIcon size={12} /> Reset Password Authenticator
                  </button>
                ) : (
                  <button
                    type="button"
                    className="default polaris-btn"
                    onClick={() => void handleStartTotpSetup("password")}
                  >
                    <KeyIcon size={12} /> Set up Password Authenticator
                  </button>
                )
              ) : null}
            </div>

            {/* Enrollment status */}
            <div style={{ marginTop: 10 }}>
              <div className="polaris-subheading">Enrollment Status</div>
              <div className="polaris-enrollment">
                <span className="polaris-enrollment-item">
                  Identity (5-digit):{" "}
                  {totpLoading ? (
                    "Loading…"
                  ) : identityTotpEnabled ? (
                    <span
                      className="polaris-status-on"
                      style={{ display: "inline-flex", alignItems: "center", gap: 3 }}
                    >
                      <CheckIcon size={11} /> Enabled
                    </span>
                  ) : (
                    <span
                      className="polaris-status-off"
                      style={{ display: "inline-flex", alignItems: "center", gap: 3 }}
                    >
                      <TimesIcon size={11} /> Not enrolled
                    </span>
                  )}
                </span>
                <span className="polaris-enrollment-item">
                  Password (8-digit):{" "}
                  {totpLoading ? (
                    "Loading…"
                  ) : passwordTotpEnabled ? (
                    <span
                      className="polaris-status-on"
                      style={{ display: "inline-flex", alignItems: "center", gap: 3 }}
                    >
                      <CheckIcon size={11} /> Enabled
                    </span>
                  ) : (
                    <span
                      className="polaris-status-off"
                      style={{ display: "inline-flex", alignItems: "center", gap: 3 }}
                    >
                      <TimesIcon size={11} /> Not enrolled
                    </span>
                  )}
                </span>
              </div>
            </div>
          </div>

          {/* ── Room Credentials ───────────────────────────────────── */}
          <div className="sunken-panel polaris-security-panel">
            <div className="polaris-heading">
              <KeyIcon size={15} />
              Room Credentials
            </div>
            <p className="win-hint">
              Recover or update your room's encryption key, password, and recovery phrase. Save
              these somewhere safe — the server only stores hashes and cannot recover them.
            </p>
            <div className="field-row" style={{ gap: 6, flexWrap: "wrap" }}>
              <button type="button" className="polaris-btn" onClick={handleShowKey}>
                <KeyIcon size={12} /> Show Encryption Key
              </button>
              <button
                type="button"
                className="polaris-btn"
                onClick={() => {
                  setShowChangePassword(true);
                  setNewPassword("");
                  setPasswordError(null);
                  setPasswordSuccess(false);
                }}
              >
                <RefreshIcon size={12} /> Change Password
              </button>
              <button
                type="button"
                className="polaris-btn"
                onClick={() => {
                  setShowRecoverySetup(true);
                  setNewRecoveryPhrase("");
                  setRecoveryError(null);
                  setRecoverySuccess(false);
                }}
              >
                <ShieldIcon size={12} /> Set Recovery Phrase
              </button>
            </div>
          </div>

          {/* ── H-4: Recovery codes ──────────────────────────────── */}
          <div className="sunken-panel polaris-security-panel" style={{ marginTop: 12 }}>
            <div className="polaris-heading">
              <KeyIcon size={15} />
              Recovery Codes
            </div>
            <p className="win-hint">
              One-time codes that work immediately if you lose your authenticator. Generate them,
              save them somewhere safe, and confirm by typing one back. The recovery phrase stays as
              a fallback until codes are confirmed.
            </p>
            {recoveryCodes ? (
              <div style={{ marginTop: 8 }}>
                <p className="win-hint" style={{ fontWeight: "bold" }}>
                  Save these 10 codes now. They are shown only once.
                </p>
                <div
                  style={{
                    fontFamily: "monospace",
                    fontSize: 14,
                    background: "var(--win-clr-bg)",
                    padding: 8,
                    marginTop: 4,
                    display: "grid",
                    gridTemplateColumns: "1fr 1fr",
                    gap: 2,
                  }}
                >
                  {recoveryCodes.map((code, i) => (
                    <span key={i}>
                      {i + 1}. {code}
                    </span>
                  ))}
                </div>
                <div className="field-row-stacked" style={{ marginTop: 8, gap: 4 }}>
                  <label htmlFor="recovery-confirm">Type one code to confirm you saved them:</label>
                  <input
                    id="recovery-confirm"
                    type="text"
                    value={recoveryConfirmCode}
                    onChange={(e) => setRecoveryConfirmCode(e.target.value.toUpperCase())}
                    placeholder="e.g. AB3KX7YM"
                    maxLength={8}
                    style={{ fontFamily: "monospace" }}
                  />
                  {recoveryError ? (
                    <p className="win-hint" style={{ color: "var(--win-clr-hot)" }}>
                      {recoveryError}
                    </p>
                  ) : null}
                  <div className="field-row" style={{ gap: 6 }}>
                    <button
                      type="button"
                      className="polaris-btn"
                      onClick={() => void handleConfirmRecoveryCodes()}
                      disabled={recoveryCodeBusy || recoveryConfirmCode.length < 4}
                    >
                      <CheckIcon size={12} /> Confirm Saved
                    </button>
                    <button
                      type="button"
                      className="polaris-btn"
                      onClick={() => {
                        setRecoveryCodes(null);
                        setRecoveryConfirmCode("");
                      }}
                    >
                      Cancel
                    </button>
                  </div>
                </div>
              </div>
            ) : (
              <div className="field-row" style={{ marginTop: 8, gap: 6 }}>
                <button
                  type="button"
                  className="polaris-btn"
                  onClick={() => void handleGenerateRecoveryCodes()}
                  disabled={recoveryCodeBusy}
                >
                  <KeyIcon size={12} />{" "}
                  {recoveryCodeBusy ? "Generating…" : "Generate Recovery Codes"}
                </button>
                {recoveryCodesConfirmed ? (
                  <span className="win-hint" style={{ color: "var(--win-clr-ok)" }}>
                    <CheckIcon size={12} /> Codes confirmed and active
                  </span>
                ) : (
                  <span className="win-hint">Not yet confirmed</span>
                )}
              </div>
            )}

            {/* Pending recovery alerts */}
            {recoveryAlerts.filter((a) => a.status === "pending").length > 0 ? (
              <div style={{ marginTop: 8 }}>
                <p className="win-hint" style={{ color: "var(--win-clr-hot)" }}>
                  <AlertIcon size={12} /> Pending recovery attempts:
                </p>
                {recoveryAlerts
                  .filter((a) => a.status === "pending")
                  .map((alert) => (
                    <div key={alert.id} className="field-row" style={{ gap: 6, marginTop: 4 }}>
                      <span className="win-hint">
                        {alert.method === "phrase"
                          ? `Recovery phrase — completes at ${new Date(alert.completes_at ?? "").toLocaleString()}`
                          : "Recovery code — completed"}
                      </span>
                      <button
                        type="button"
                        className="polaris-btn polaris-delete-action"
                        onClick={() => void handleCancelRecovery(alert.id)}
                      >
                        Cancel Recovery
                      </button>
                    </div>
                  ))}
              </div>
            ) : null}
          </div>

          {/* ── O-2/O-3: Admin session + step-up ─────────────────── */}
          <div className="sunken-panel polaris-security-panel" style={{ marginTop: 12 }}>
            <div className="polaris-heading">
              <ShieldIcon size={15} />
              Admin Session
            </div>
            <p className="win-hint">
              {adminSessionId
                ? `Session active${sessionStatus !== "active" ? ` (${sessionStatus})` : ""}. `
                : "No active session. "}
              Idle timeout is 20 minutes (after recovery codes are confirmed). Absolute limit is 8
              hours. Log Off ends the session on the server.
            </p>
            {stepUpTier ? (
              <div className="field-row-stacked" style={{ marginTop: 8, gap: 4 }}>
                <label htmlFor="stepup-code">
                  Enter your 8-digit Key B code ({stepUpTier} action):
                </label>
                <input
                  id="stepup-code"
                  type="text"
                  value={stepUpCode}
                  onChange={(e) => setStepUpCode(e.target.value.replace(/\D/g, ""))}
                  placeholder="12345678"
                  maxLength={8}
                  style={{ fontFamily: "monospace" }}
                />
                {stepUpError ? (
                  <p className="win-hint" style={{ color: "var(--win-clr-hot)" }}>
                    {stepUpError}
                  </p>
                ) : null}
                <div className="field-row" style={{ gap: 6 }}>
                  <button
                    type="button"
                    className="polaris-btn"
                    onClick={() => void handleVerifyStepUp()}
                    disabled={stepUpBusy || stepUpCode.length < 6}
                  >
                    {stepUpBusy ? "Verifying…" : "Verify"}
                  </button>
                  <button
                    type="button"
                    className="polaris-btn"
                    onClick={() => {
                      setStepUpTier(null);
                      setStepUpCode("");
                      setStepUpError(null);
                    }}
                  >
                    Cancel
                  </button>
                </div>
              </div>
            ) : null}
            <div className="field-row" style={{ marginTop: 8, gap: 6 }}>
              {adminSessionId ? (
                <button
                  type="button"
                  className="polaris-btn polaris-delete-action"
                  onClick={() => void handleEndSession()}
                >
                  <LogoutIcon size={12} /> Log Off (End Session)
                </button>
              ) : (
                <button
                  type="button"
                  className="polaris-btn"
                  onClick={() => void handleStartSession()}
                >
                  Start Session
                </button>
              )}
            </div>
          </div>

          {/* ── Rooms table ────────────────────────────────────────── */}
          <div className="polaris-subheading" style={{ marginBottom: 4 }}>
            Room Management
          </div>
          <div className="sunken-panel polaris-rooms-panel">
            <table>
              <thead>
                <tr>
                  <th>Room</th>
                  <th>Room ID</th>
                  <th>Members</th>
                  <th>Messages</th>
                  <th>Last Activity</th>
                  <th style={{ width: 1 }} />
                </tr>
              </thead>
              <tbody>
                {rows.map((row) => (
                  <tr key={row.roomId}>
                    <td>{row.roomName}</td>
                    <td>
                      <span className="polaris-room-code">{row.roomCode}</span>
                    </td>
                    <td style={{ textAlign: "center" }}>{row.members}</td>
                    <td style={{ textAlign: "center" }}>{row.messages}</td>
                    <td style={{ whiteSpace: "nowrap" }}>{formatWhen(row.lastActivity)}</td>
                    <td className="polaris-delete-btn">
                      <button
                        type="button"
                        className="polaris-btn polaris-delete-action"
                        onClick={() => setPending(row)}
                      >
                        <TrashIcon size={12} /> Delete
                      </button>
                    </td>
                  </tr>
                ))}
                {!busy && rows.length === 0 ? (
                  <tr className="polaris-empty-row">
                    <td colSpan={6}>No rooms yet.</td>
                  </tr>
                ) : null}
              </tbody>
            </table>
          </div>

          {/* ── Metrics ────────────────────────────────────────────── */}
          {metricsError ? (
            <p role="alert" className="win-error" style={{ marginTop: 8, fontSize: 12 }}>
              <AlertIcon size={12} /> {metricsError}
            </p>
          ) : metrics ? (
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
                    <p className="polaris-metric-value">
                      {formatMeasured(metrics.storage.fileCount)}
                    </p>
                  </div>
                  <div className="polaris-metric">
                    <p className="polaris-metric-label">Objects</p>
                    <p className="polaris-metric-value">
                      {formatMeasured(metrics.storage.objectCount)}
                    </p>
                  </div>
                </div>
              </div>
            </div>
          ) : null}

          {/* ── Inactive user cleanup ──────────────────────────────── */}
          <div className="sunken-panel polaris-security-panel" style={{ marginTop: 12 }}>
            <div className="polaris-heading">
              <TrashIcon size={15} />
              Auto-Delete Inactive Users
            </div>
            <p className="win-hint">
              Users inactive for 90+ days are automatically deleted and their #tags recycled —
              unless they checked &ldquo;Keep my account&rdquo; in their profile. Room admins and
              site admins are never auto-deleted.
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
                onClick={() => void handleCleanup()}
                disabled={cleanupBusy}
              >
                <TrashIcon size={12} /> {cleanupBusy ? "Checking…" : "Preview Cleanup (Dry Run)"}
              </button>
              <button
                type="button"
                className="polaris-btn"
                onClick={() => void handleCleanupConfirm()}
                disabled={cleanupBusy}
              >
                <TrashIcon size={12} /> Confirm Deletion
              </button>
              <button
                type="button"
                className="polaris-btn"
                onClick={() => void loadInactiveCount()}
                disabled={cleanupBusy}
              >
                <RefreshIcon size={12} /> Refresh Count
              </button>
            </div>
            <p
              className="win-hint"
              style={{ marginTop: 4, display: "flex", alignItems: "flex-start", gap: 4 }}
            >
              <AlertIcon size={12} /> Manual only. Click "Preview Cleanup" first — it marks inactive
              users without deleting. "Confirm Deletion" deletes users marked for 14+ days. Each
              action is recorded in the audit log.
            </p>
          </div>

          {/* ── Footer ─────────────────────────────────────────────── */}
          <div className="polaris-footer" title={`Built ${__BUILD_TIME__} UTC`}>
            <span className="polaris-footer-item">v{__APP_VERSION__}</span>
            <span className="polaris-footer-item">Build {__BUILD_LABEL__}</span>
            <span className="polaris-footer-item">Room: {roomId}</span>
          </div>
        </div>
        <div className="status-bar polaris-status-bar">
          <p className="status-bar-field">
            <ShieldIcon size={11} /> POLARIS
          </p>
          <p className="status-bar-field">
            Identity:{" "}
            <StatusBadge enabled={identityTotpEnabled} label={identityTotpEnabled ? "ON" : "OFF"} />
            {"  "}
            Password:{" "}
            <StatusBadge enabled={passwordTotpEnabled} label={passwordTotpEnabled ? "ON" : "OFF"} />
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
          <div className="window win-dialog" style={{ width: "min(440px, 100%)" }}>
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
              <p style={{ marginTop: 0, fontSize: 12 }}>
                {totpSetup.kind === "identity"
                  ? "Scan this QR code with your authenticator app. It creates a 5-digit code that you append to the room name at login."
                  : "Scan this QR code with your authenticator app. It creates an 8-digit code that you enter alongside your password at login."}
              </p>
              <p className="win-hint">
                Both entries appear separately in your app — look for{" "}
                <strong>WindowChat: {roomName} (identity)</strong> and{" "}
                <strong>WindowChat: {roomName} (password)</strong>. Most authenticator apps support
                multiple entries with different digit counts.
              </p>
              {totpSetup.qrDataUrl ? (
                <div className="polaris-qr-wrap">
                  <img
                    src={totpSetup.qrDataUrl}
                    alt="QR code for authenticator enrollment"
                    width={200}
                    height={200}
                  />
                </div>
              ) : null}
              <div className="sunken-panel" style={{ padding: 8 }}>
                <p style={{ margin: 0, fontSize: 11, fontWeight: 700 }}>
                  Manual entry (if you can't scan):
                </p>
                <p
                  style={{
                    margin: "4px 0 0",
                    fontFamily: "monospace",
                    fontSize: 12,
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
                  <label htmlFor="totp-verify" style={{ fontSize: 12 }}>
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
                    onChange={(e) => setTotpSetup({ ...totpSetup, code: e.target.value })}
                    style={{ fontFamily: "monospace", fontSize: 16, letterSpacing: 2 }}
                    autoFocus
                  />
                </div>
                {totpSetup.error ? (
                  <p
                    className="win-error"
                    style={{
                      marginTop: 4,
                      fontSize: 11,
                      display: "flex",
                      alignItems: "flex-start",
                      gap: 4,
                    }}
                  >
                    <AlertIcon size={12} /> {totpSetup.error}
                  </p>
                ) : null}
                <div className="win-dialog-actions">
                  <button type="button" onClick={() => setTotpSetup(null)}>
                    Cancel
                  </button>
                  <button
                    type="submit"
                    className="default polaris-btn"
                    disabled={totpSetup.busy || totpSetup.code.trim().length === 0}
                  >
                    <CheckIcon size={12} /> {totpSetup.busy ? "Verifying…" : "Verify & Enable"}
                  </button>
                </div>
              </form>
              <p
                className="win-hint"
                style={{ marginTop: 8, display: "flex", alignItems: "flex-start", gap: 4 }}
              >
                <AlertIcon size={12} /> The secret is shown only during setup. After you click
                Verify &amp; Enable, it can never be viewed again. If you lose access to your
                authenticator, use the recovery phrase to reclaim admin access.
              </p>
            </div>
          </div>
        </div>
      ) : null}

      {/* ══ TOTP Reset Dialog ════════════════════════════════════════ */}
      {resetKind ? (
        <div className="win-overlay" role="dialog" aria-label={`Reset ${resetKind} authenticator`}>
          <div className="window win-dialog">
            <div className="title-bar">
              <div className="title-bar-text">
                Reset {resetKind === "identity" ? "Dynamic Room Identity" : "Dynamic Password"} TOTP
              </div>
              <div className="title-bar-controls">
                <button aria-label="Close" type="button" onClick={() => setResetKind(null)} />
              </div>
            </div>
            <div className="window-body">
              <p style={{ marginTop: 0, fontSize: 12 }}>
                Enter the current {resetKind === "identity" ? "5-digit" : "8-digit"} code from your
                authenticator to reset this mechanism. After resetting, you can set it up again with
                a new secret.
              </p>
              <form onSubmit={handleResetTotp}>
                <div className="field-row-stacked" style={{ width: "100%" }}>
                  <label htmlFor="reset-code" style={{ fontSize: 12 }}>
                    Current code:
                  </label>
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
                  <p
                    className="win-error"
                    style={{
                      marginTop: 4,
                      fontSize: 11,
                      display: "flex",
                      alignItems: "flex-start",
                      gap: 4,
                    }}
                  >
                    <AlertIcon size={12} /> {resetError}
                  </p>
                ) : null}
                <div className="win-dialog-actions">
                  <button type="button" onClick={() => setResetKind(null)}>
                    Cancel
                  </button>
                  <button
                    type="submit"
                    className="polaris-btn"
                    disabled={resetBusy || resetCode.trim().length === 0}
                  >
                    <RefreshIcon size={12} /> {resetBusy ? "Verifying…" : "Reset"}
                  </button>
                </div>
              </form>
            </div>
          </div>
        </div>
      ) : null}

      {/* ══ Show Encryption Key Dialog ═══════════════════════════════ */}
      {showKeyDialog ? (
        <div className="win-overlay" role="dialog" aria-label="Encryption key">
          <div className="window win-dialog" style={{ width: "min(480px, 100%)" }}>
            <div className="title-bar">
              <div className="title-bar-text">Encryption Key — {roomName}</div>
              <div className="title-bar-controls">
                <button aria-label="Close" type="button" onClick={() => setShowKeyDialog(false)} />
              </div>
            </div>
            <div className="window-body">
              {encryptionKey ? (
                <>
                  <p style={{ marginTop: 0, fontSize: 12 }}>
                    This is the AES-256 encryption key for this room, stored locally on this device:
                  </p>
                  <div className="sunken-panel" style={{ padding: 8 }}>
                    <p
                      style={{
                        margin: 0,
                        fontFamily:
                          '"MS Sans Serif", "Pixelated MS Sans Serif", Tahoma, sans-serif',
                        fontSize: 12,
                        wordBreak: "break-all",
                      }}
                    >
                      {encryptionKey}
                    </p>
                  </div>
                  <div className="win-dialog-actions">
                    <button
                      type="button"
                      className="polaris-btn"
                      onClick={() => {
                        navigator.clipboard?.writeText(encryptionKey).catch(() => undefined);
                      }}
                    >
                      <KeyIcon size={12} /> Copy Key
                    </button>
                    <button
                      type="button"
                      className="default polaris-btn"
                      onClick={() => setShowKeyDialog(false)}
                    >
                      <CheckIcon size={12} /> Done
                    </button>
                  </div>
                  <p
                    className="win-hint"
                    style={{ display: "flex", alignItems: "flex-start", gap: 4 }}
                  >
                    <AlertIcon size={12} /> Save this key somewhere safe. If every device loses it,
                    this room's message history is permanently unrecoverable.
                  </p>
                </>
              ) : (
                <>
                  <p style={{ marginTop: 0, fontSize: 12 }}>
                    <AlertIcon size={14} /> This device does not have the encryption key for this
                    room.
                  </p>
                  <p className="win-hint">
                    The encryption key is generated in the browser and never sent to the server. If
                    you didn't save it when you created the room, it exists only on the device where
                    you created it. If this is that device, the key should be in local storage.
                  </p>
                  <p className="win-hint">
                    If the key is truly lost, you can still use the dashboard, but you won't be able
                    to read encrypted messages on new devices. You would need to create a new room.
                  </p>
                  <div className="win-dialog-actions">
                    <button type="button" onClick={() => setShowKeyDialog(false)}>
                      Close
                    </button>
                  </div>
                </>
              )}
            </div>
          </div>
        </div>
      ) : null}

      {/* ══ Change Password Dialog ══════════════════════════════════ */}
      {showChangePassword ? (
        <div className="win-overlay" role="dialog" aria-label="Change room password">
          <div className="window win-dialog">
            <div className="title-bar">
              <div className="title-bar-text">Change Room Password</div>
              <div className="title-bar-controls">
                <button
                  aria-label="Close"
                  type="button"
                  onClick={() => setShowChangePassword(false)}
                />
              </div>
            </div>
            <div className="window-body">
              <p style={{ marginTop: 0, fontSize: 12 }}>
                Set a new password for this room. You'll use it at login alongside your
                authenticator codes. The old password cannot be recovered — it's stored as a hash.
              </p>
              <form onSubmit={handleChangePassword}>
                <div className="field-row-stacked" style={{ width: "100%" }}>
                  <label htmlFor="new-password" style={{ fontSize: 12 }}>
                    New password:
                  </label>
                  <input
                    id="new-password"
                    type="text"
                    value={newPassword}
                    onChange={(e) => setNewPassword(e.target.value)}
                    autoFocus
                    style={{ fontSize: 14 }}
                  />
                </div>
                {passwordError ? (
                  <p
                    className="win-error"
                    style={{
                      marginTop: 4,
                      fontSize: 11,
                      display: "flex",
                      alignItems: "flex-start",
                      gap: 4,
                    }}
                  >
                    <AlertIcon size={12} /> {passwordError}
                  </p>
                ) : null}
                {passwordSuccess ? (
                  <p
                    className="polaris-status-on"
                    style={{
                      marginTop: 4,
                      fontSize: 12,
                      display: "flex",
                      alignItems: "center",
                      gap: 4,
                    }}
                  >
                    <CheckIcon size={12} /> Password changed successfully.
                  </p>
                ) : null}
                <div className="win-dialog-actions">
                  <button type="button" onClick={() => setShowChangePassword(false)}>
                    Cancel
                  </button>
                  <button
                    type="submit"
                    className="default polaris-btn"
                    disabled={passwordBusy || newPassword.length < 12}
                  >
                    {passwordBusy ? "Saving…" : "Change Password"}
                  </button>
                </div>
              </form>
              <p className="win-hint" style={{ display: "flex", alignItems: "flex-start", gap: 4 }}>
                <AlertIcon size={12} /> Save the new password somewhere safe. Changing it does not
                affect existing memberships — only future logins.
              </p>
            </div>
          </div>
        </div>
      ) : null}

      {/* ══ Set Recovery Phrase Dialog ═══════════════════════════════ */}
      {showRecoverySetup ? (
        <div className="win-overlay" role="dialog" aria-label="Set recovery phrase">
          <div className="window win-dialog">
            <div className="title-bar">
              <div className="title-bar-text">Set Recovery Phrase</div>
              <div className="title-bar-controls">
                <button
                  aria-label="Close"
                  type="button"
                  onClick={() => setShowRecoverySetup(false)}
                />
              </div>
            </div>
            <div className="window-body">
              <p style={{ marginTop: 0, fontSize: 12 }}>
                Set a new recovery phrase for this room. The recovery phrase is the ultimate safety
                valve — it bypasses both TOTP mechanisms if you lose your authenticator.
              </p>
              <form onSubmit={handleSetRecovery}>
                <div className="field-row-stacked" style={{ width: "100%" }}>
                  <label htmlFor="recovery-phrase" style={{ fontSize: 12 }}>
                    New recovery phrase (min 8 characters):
                  </label>
                  <input
                    id="recovery-phrase"
                    type="text"
                    value={newRecoveryPhrase}
                    onChange={(e) => setNewRecoveryPhrase(e.target.value)}
                    autoFocus
                    style={{ fontSize: 14 }}
                  />
                </div>
                {recoveryError ? (
                  <p
                    className="win-error"
                    style={{
                      marginTop: 4,
                      fontSize: 11,
                      display: "flex",
                      alignItems: "flex-start",
                      gap: 4,
                    }}
                  >
                    <AlertIcon size={12} /> {recoveryError}
                  </p>
                ) : null}
                {recoverySuccess ? (
                  <p
                    className="polaris-status-on"
                    style={{
                      marginTop: 4,
                      fontSize: 12,
                      display: "flex",
                      alignItems: "center",
                      gap: 4,
                    }}
                  >
                    <CheckIcon size={12} /> Recovery phrase set successfully.
                  </p>
                ) : null}
                <div className="win-dialog-actions">
                  <button type="button" onClick={() => setShowRecoverySetup(false)}>
                    Cancel
                  </button>
                  <button
                    type="submit"
                    className="default polaris-btn"
                    disabled={recoveryBusy || newRecoveryPhrase.trim().length < 12}
                  >
                    {recoveryBusy ? "Saving…" : "Set Recovery Phrase"}
                  </button>
                </div>
              </form>
              <p className="win-hint" style={{ display: "flex", alignItems: "flex-start", gap: 4 }}>
                <AlertIcon size={12} /> Save the recovery phrase somewhere safe. It cannot be
                recovered from the server — only the hash is stored.
              </p>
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
