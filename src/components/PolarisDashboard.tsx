// POLARIS dashboard — site administration panel.
//
// This is the container component: it owns all state and handlers and
// composes the panels and dialogs extracted into src/components/polaris/.
// (B-4: split by panel.)

import { useEffect, useState, type FormEvent } from "react";
import QRCode from "qrcode";

import { ConfirmDialog } from "@/components/ConfirmDialog";
import { LogoutIcon, RefreshIcon, ShieldIcon } from "@/components/PolarisIcons";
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
  adminSecurityStatus,
  setRoomRecoveryPhrase,
} from "@/lib/rooms";
import { readRoomKey } from "@/lib/roomCrypto";
import { type AdminMetrics } from "@/lib/adminMetrics";
import { generateTotpSecret, totpUri } from "@/lib/totp";

import { SecurityPanel } from "./polaris/SecurityPanel";
import { CredentialsPanel } from "./polaris/CredentialsPanel";
import { RecoveryCodesPanel } from "./polaris/RecoveryCodesPanel";
import { AdminSessionPanel } from "./polaris/AdminSessionPanel";
import { RoomsTable } from "./polaris/RoomsTable";
import { MetricsPanel } from "./polaris/MetricsPanel";
import { CleanupPanel } from "./polaris/CleanupPanel";
import { TotpSetupDialog } from "./polaris/TotpSetupDialog";
import { TotpResetDialog } from "./polaris/TotpResetDialog";
import { ShowKeyDialog } from "./polaris/ShowKeyDialog";
import { ChangePasswordDialog } from "./polaris/ChangePasswordDialog";
import { SetRecoveryDialog } from "./polaris/SetRecoveryDialog";
import { StatusBadge } from "./polaris/StatusBadge";
import type { RecoveryAlert, TotpKind, TotpSetupState } from "./polaris/shared";

interface PolarisDashboardProps {
  roomId: string;
  roomName: string;
  onSignOut: () => void;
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
  const [recoveryAlerts, setRecoveryAlerts] = useState<RecoveryAlert[]>([]);
  const [alertError, setAlertError] = useState<string | null>(null);
  const [recoveryError, setRecoveryError] = useState<string | null>(null);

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

  // ── Data loading ────────────────────────────────────────────────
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

  async function loadTotpStatus() {
    setTotpLoading(true);
    setTotpError(null);
    try {
      // I4: Call admin_security_status instead of room_has_totp +
      // room_has_identity_totp. The new function only answers for the
      // room's admin with an active session — a stranger gets nothing.
      const status = await adminSecurityStatus(roomId);
      if (status) {
        setPasswordTotpEnabled(status.hasPasswordTotp);
        setIdentityTotpEnabled(status.hasIdentityTotp);
      } else {
        // No rows — not the admin, or no active session.
        setTotpError("Could not load TOTP status. Refresh to try again.");
      }
    } catch {
      // B-3: Don't silently show OFF — the lookup may have failed.
      setTotpError("Could not load TOTP status. Refresh to try again.");
    } finally {
      setTotpLoading(false);
    }
  }

  async function loadRecoveryAlerts() {
    try {
      const { alerts } = await adminListRecoveryAlerts({ data: { roomId } });
      setRecoveryAlerts(alerts);
      setAlertError(null);
    } catch {
      // H8: show the error instead of silently swallowing it.
      setRecoveryAlerts([]);
      setAlertError("Could not load recovery alerts.");
    }
  }

  // ── Cleanup handlers ────────────────────────────────────────────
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

  // ── TOTP handlers ───────────────────────────────────────────────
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

  // ── Room handlers ───────────────────────────────────────────────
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

  // ── Credential handlers ─────────────────────────────────────────
  function handleShowKey() {
    const stored = readRoomKey(roomId);
    setEncryptionKey(stored);
    setShowKeyDialog(true);
  }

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

          <SecurityPanel
            roomName={roomName}
            passwordTotpEnabled={passwordTotpEnabled}
            identityTotpEnabled={identityTotpEnabled}
            totpLoading={totpLoading}
            totpError={totpError}
            onStartSetup={(kind) => void handleStartTotpSetup(kind)}
            onReset={(kind) => {
              setResetKind(kind);
              setResetCode("");
              setResetError(null);
            }}
          />

          <CredentialsPanel
            onShowKey={handleShowKey}
            onOpenChangePassword={() => {
              setShowChangePassword(true);
              setNewPassword("");
              setPasswordError(null);
              setPasswordSuccess(false);
            }}
            onOpenSetRecovery={() => {
              setShowRecoverySetup(true);
              setNewRecoveryPhrase("");
              setRecoveryError(null);
              setRecoverySuccess(false);
            }}
          />

          <RecoveryCodesPanel
            recoveryCodes={recoveryCodes}
            recoveryConfirmCode={recoveryConfirmCode}
            recoveryCodeBusy={recoveryCodeBusy}
            recoveryCodesConfirmed={recoveryCodesConfirmed}
            recoveryError={recoveryError}
            recoveryAlerts={recoveryAlerts}
            alertError={alertError}
            onRetryAlerts={() => void loadRecoveryAlerts()}
            onConfirmCodeChange={setRecoveryConfirmCode}
            onGenerate={() => void handleGenerateRecoveryCodes()}
            onConfirm={() => void handleConfirmRecoveryCodes()}
            onCancelGenerate={() => {
              setRecoveryCodes(null);
              setRecoveryConfirmCode("");
            }}
            onCancelRecovery={(alertId) => void handleCancelRecovery(alertId)}
          />

          <AdminSessionPanel
            adminSessionId={adminSessionId}
            sessionStatus={sessionStatus}
            stepUpTier={stepUpTier}
            stepUpCode={stepUpCode}
            stepUpBusy={stepUpBusy}
            stepUpError={stepUpError}
            onStepUpCodeChange={setStepUpCode}
            onVerifyStepUp={() => void handleVerifyStepUp()}
            onCancelStepUp={() => {
              setStepUpTier(null);
              setStepUpCode("");
              setStepUpError(null);
            }}
            onEndSession={() => void handleEndSession()}
            onStartSession={() => void handleStartSession()}
          />

          <RoomsTable rows={rows} busy={busy} onPendingRoom={setPending} />

          <MetricsPanel metrics={metrics} metricsError={metricsError} />

          <CleanupPanel
            inactiveCount={inactiveCount}
            cleanupBusy={cleanupBusy}
            cleanupResult={cleanupResult}
            onCleanup={() => void handleCleanup()}
            onCleanupConfirm={() => void handleCleanupConfirm()}
            onRefreshCount={() => void loadInactiveCount()}
          />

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

      {/* ══ Dialogs ══════════════════════════════════════════════════ */}
      {totpSetup ? (
        <TotpSetupDialog
          roomName={roomName}
          totpSetup={totpSetup}
          onCodeChange={(code) => setTotpSetup({ ...totpSetup, code })}
          onSubmit={handleConfirmTotp}
          onClose={() => setTotpSetup(null)}
        />
      ) : null}

      {resetKind ? (
        <TotpResetDialog
          resetKind={resetKind}
          resetCode={resetCode}
          resetBusy={resetBusy}
          resetError={resetError}
          onCodeChange={setResetCode}
          onSubmit={handleResetTotp}
          onClose={() => setResetKind(null)}
        />
      ) : null}

      {showKeyDialog ? (
        <ShowKeyDialog
          roomName={roomName}
          encryptionKey={encryptionKey}
          onClose={() => setShowKeyDialog(false)}
        />
      ) : null}

      {showChangePassword ? (
        <ChangePasswordDialog
          newPassword={newPassword}
          passwordBusy={passwordBusy}
          passwordError={passwordError}
          passwordSuccess={passwordSuccess}
          onPasswordChange={setNewPassword}
          onSubmit={handleChangePassword}
          onClose={() => setShowChangePassword(false)}
        />
      ) : null}

      {showRecoverySetup ? (
        <SetRecoveryDialog
          newRecoveryPhrase={newRecoveryPhrase}
          recoveryBusy={recoveryBusy}
          recoveryError={recoveryError}
          recoverySuccess={recoverySuccess}
          onPhraseChange={setNewRecoveryPhrase}
          onSubmit={handleSetRecovery}
          onClose={() => setShowRecoverySetup(false)}
        />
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
