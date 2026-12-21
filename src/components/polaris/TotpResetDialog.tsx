// TOTP reset dialog — verifies current code before disabling a mechanism.
// Extracted from PolarisDashboard.tsx (B-4: split by panel).

import type { FormEvent } from "react";

import { AlertIcon, RefreshIcon } from "@/components/PolarisIcons";
import type { TotpKind } from "./shared";

interface TotpResetDialogProps {
  resetKind: TotpKind;
  resetCode: string;
  resetBusy: boolean;
  resetError: string | null;
  onCodeChange: (code: string) => void;
  onSubmit: (event: FormEvent) => void;
  onClose: () => void;
}

export function TotpResetDialog({
  resetKind,
  resetCode,
  resetBusy,
  resetError,
  onCodeChange,
  onSubmit,
  onClose,
}: TotpResetDialogProps) {
  return (
    <div className="win-overlay" role="dialog" aria-label={`Reset ${resetKind} authenticator`}>
      <div className="window win-dialog">
        <div className="title-bar">
          <div className="title-bar-text">
            Reset {resetKind === "identity" ? "Dynamic Room Identity" : "Dynamic Password"} TOTP
          </div>
          <div className="title-bar-controls">
            <button aria-label="Close" type="button" onClick={onClose} />
          </div>
        </div>
        <div className="window-body">
          <p style={{ marginTop: 0, fontSize: 12 }}>
            Enter the current {resetKind === "identity" ? "5-digit" : "8-digit"} code from your
            authenticator to reset this mechanism. After resetting, you can set it up again with a
            new secret.
          </p>
          <form onSubmit={onSubmit}>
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
                onChange={(e) => onCodeChange(e.target.value)}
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
              <button type="button" onClick={onClose}>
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
  );
}
