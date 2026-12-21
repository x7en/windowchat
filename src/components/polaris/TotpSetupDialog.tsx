// TOTP setup dialog — QR code + manual entry + verification.
// Extracted from PolarisDashboard.tsx (B-4: split by panel).

import type { FormEvent } from "react";

import { AlertIcon, CheckIcon } from "@/components/PolarisIcons";
import { formatSecretForDisplay } from "@/lib/totp";
import type { TotpSetupState } from "./shared";

interface TotpSetupDialogProps {
  roomName: string;
  totpSetup: TotpSetupState;
  onCodeChange: (code: string) => void;
  onSubmit: (event: FormEvent) => void;
  onClose: () => void;
}

export function TotpSetupDialog({
  roomName,
  totpSetup,
  onCodeChange,
  onSubmit,
  onClose,
}: TotpSetupDialogProps) {
  return (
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
            <button aria-label="Close" type="button" onClick={onClose} />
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
          <form onSubmit={onSubmit}>
            <div className="field-row-stacked" style={{ width: "100%", marginTop: 8 }}>
              <label htmlFor="totp-verify" style={{ fontSize: 12 }}>
                Enter the {totpSetup.kind === "identity" ? 5 : 8}-digit code from your authenticator
                to verify and enable:
              </label>
              <input
                id="totp-verify"
                type="text"
                inputMode="numeric"
                autoComplete="one-time-code"
                placeholder={totpSetup.kind === "identity" ? "00000" : "00000000"}
                value={totpSetup.code}
                onChange={(e) => onCodeChange(e.target.value)}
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
              <button type="button" onClick={onClose}>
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
            <AlertIcon size={12} /> The secret is shown only during setup. After you click Verify
            &amp; Enable, it can never be viewed again. If you lose access to your authenticator,
            use the recovery phrase to reclaim admin access.
          </p>
        </div>
      </div>
    </div>
  );
}
