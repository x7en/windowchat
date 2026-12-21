// Set Recovery Phrase dialog — admin sets a new recovery phrase.
// Extracted from PolarisDashboard.tsx (B-4: split by panel).

import type { FormEvent } from "react";

import { AlertIcon, CheckIcon } from "@/components/PolarisIcons";

interface SetRecoveryDialogProps {
  newRecoveryPhrase: string;
  recoveryBusy: boolean;
  recoveryError: string | null;
  recoverySuccess: boolean;
  onPhraseChange: (value: string) => void;
  onSubmit: (event: FormEvent) => void;
  onClose: () => void;
}

export function SetRecoveryDialog({
  newRecoveryPhrase,
  recoveryBusy,
  recoveryError,
  recoverySuccess,
  onPhraseChange,
  onSubmit,
  onClose,
}: SetRecoveryDialogProps) {
  return (
    <div className="win-overlay" role="dialog" aria-label="Set recovery phrase">
      <div className="window win-dialog">
        <div className="title-bar">
          <div className="title-bar-text">Set Recovery Phrase</div>
          <div className="title-bar-controls">
            <button aria-label="Close" type="button" onClick={onClose} />
          </div>
        </div>
        <div className="window-body">
          <p style={{ marginTop: 0, fontSize: 12 }}>
            Set a new recovery phrase for this room. The recovery phrase is the ultimate safety
            valve — it bypasses both TOTP mechanisms if you lose your authenticator.
          </p>
          <form onSubmit={onSubmit}>
            <div className="field-row-stacked" style={{ width: "100%" }}>
              <label htmlFor="recovery-phrase" style={{ fontSize: 12 }}>
                New recovery phrase (min 8 characters):
              </label>
              <input
                id="recovery-phrase"
                type="text"
                value={newRecoveryPhrase}
                onChange={(e) => onPhraseChange(e.target.value)}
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
              <button type="button" onClick={onClose}>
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
            <AlertIcon size={12} /> Save the recovery phrase somewhere safe. It cannot be recovered
            from the server — only the hash is stored.
          </p>
        </div>
      </div>
    </div>
  );
}
