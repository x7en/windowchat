// Change Password dialog — admin sets a new room password.
// Extracted from PolarisDashboard.tsx (B-4: split by panel).

import type { FormEvent } from "react";

import { AlertIcon, CheckIcon } from "@/components/PolarisIcons";

interface ChangePasswordDialogProps {
  newPassword: string;
  passwordBusy: boolean;
  passwordError: string | null;
  passwordSuccess: boolean;
  onPasswordChange: (value: string) => void;
  onSubmit: (event: FormEvent) => void;
  onClose: () => void;
}

export function ChangePasswordDialog({
  newPassword,
  passwordBusy,
  passwordError,
  passwordSuccess,
  onPasswordChange,
  onSubmit,
  onClose,
}: ChangePasswordDialogProps) {
  return (
    <div className="win-overlay" role="dialog" aria-label="Change room password">
      <div className="window win-dialog">
        <div className="title-bar">
          <div className="title-bar-text">Change Room Password</div>
          <div className="title-bar-controls">
            <button aria-label="Close" type="button" onClick={onClose} />
          </div>
        </div>
        <div className="window-body">
          <p style={{ marginTop: 0, fontSize: 12 }}>
            Set a new password for this room. You'll use it at login alongside your authenticator
            codes. The old password cannot be recovered — it's stored as a hash.
          </p>
          <form onSubmit={onSubmit}>
            <div className="field-row-stacked" style={{ width: "100%" }}>
              <label htmlFor="new-password" style={{ fontSize: 12 }}>
                New password:
              </label>
              <input
                id="new-password"
                type="text"
                value={newPassword}
                onChange={(e) => onPasswordChange(e.target.value)}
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
              <button type="button" onClick={onClose}>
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
  );
}
