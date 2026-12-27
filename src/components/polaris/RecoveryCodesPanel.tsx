// H-4: Recovery Codes panel — generate, confirm, and cancel pending recovery.
// Extracted from PolarisDashboard.tsx (B-4: split by panel).

import { AlertIcon, CheckIcon, KeyIcon } from "@/components/PolarisIcons";
import type { RecoveryAlert } from "./shared";

interface RecoveryCodesPanelProps {
  recoveryCodes: string[] | null;
  recoveryConfirmCode: string;
  recoveryCodeBusy: boolean;
  recoveryCodesConfirmed: boolean;
  recoveryError: string | null;
  recoveryAlerts: RecoveryAlert[];
  alertError: string | null;
  onRetryAlerts: () => void;
  onConfirmCodeChange: (value: string) => void;
  onGenerate: () => void;
  onConfirm: () => void;
  onCancelGenerate: () => void;
  onCancelRecovery: (alertId: string) => void;
}

export function RecoveryCodesPanel({
  recoveryCodes,
  recoveryConfirmCode,
  recoveryCodeBusy,
  recoveryCodesConfirmed,
  recoveryError,
  recoveryAlerts,
  alertError,
  onRetryAlerts,
  onConfirmCodeChange,
  onGenerate,
  onConfirm,
  onCancelGenerate,
  onCancelRecovery,
}: RecoveryCodesPanelProps) {
  return (
    <div className="sunken-panel polaris-security-panel" style={{ marginTop: 12 }}>
      <div className="polaris-heading">
        <KeyIcon size={15} />
        Recovery Codes
      </div>
      <p className="win-hint">
        One-time codes that work immediately if you lose your authenticator. Generate them, save
        them somewhere safe, and confirm by typing one back. The recovery phrase stays as a fallback
        until codes are confirmed.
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
              onChange={(e) => onConfirmCodeChange(e.target.value.toUpperCase())}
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
                onClick={onConfirm}
                disabled={recoveryCodeBusy || recoveryConfirmCode.length < 4}
              >
                <CheckIcon size={12} /> Confirm Saved
              </button>
              <button type="button" className="polaris-btn" onClick={onCancelGenerate}>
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
            onClick={onGenerate}
            disabled={recoveryCodeBusy}
          >
            <KeyIcon size={12} /> {recoveryCodeBusy ? "Generating…" : "Generate Recovery Codes"}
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

      {/* H8: Show alert-load errors with Retry button */}
      {alertError ? (
        <div style={{ marginTop: 8 }}>
          <p role="alert" className="win-error" style={{ display: "inline" }}>
            {alertError}
          </p>
          <button
            type="button"
            className="polaris-btn"
            style={{ marginLeft: 8 }}
            onClick={onRetryAlerts}
          >
            Retry
          </button>
        </div>
      ) : null}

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
                  onClick={() => onCancelRecovery(alert.id)}
                >
                  Cancel Recovery
                </button>
              </div>
            ))}
        </div>
      ) : null}
    </div>
  );
}
