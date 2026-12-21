// POLARIS Security Settings panel — dual TOTP mechanisms + enrollment status.
// Extracted from PolarisDashboard.tsx (B-4: split by panel).

import {
  AlertIcon,
  CheckIcon,
  FingerprintIcon,
  KeyIcon,
  RefreshIcon,
  ShieldIcon,
  TimesIcon,
} from "@/components/PolarisIcons";
import { StatusBadge } from "./StatusBadge";
import type { TotpKind } from "./shared";

interface SecurityPanelProps {
  roomName: string;
  passwordTotpEnabled: boolean;
  identityTotpEnabled: boolean;
  totpLoading: boolean;
  totpError: string | null;
  onStartSetup: (kind: TotpKind) => void;
  onReset: (kind: TotpKind) => void;
}

export function SecurityPanel({
  roomName,
  passwordTotpEnabled,
  identityTotpEnabled,
  totpLoading,
  totpError,
  onStartSetup,
  onReset,
}: SecurityPanelProps) {
  return (
    <div className="sunken-panel polaris-security-panel">
      <div className="polaris-heading">
        <ShieldIcon size={15} />
        POLARIS SECURITY SETTINGS
      </div>
      <p className="win-hint">
        Two independently configurable dynamic authentication mechanisms. Each has its own secret
        and enrollment. Enroll both for maximum security, or either one independently.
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
            <StatusBadge enabled={identityTotpEnabled} label={identityTotpEnabled ? "ON" : "OFF"} />
          ) : null}
        </div>
        <p
          className={`win-hint polaris-mechanism-status ${identityTotpEnabled ? "polaris-status-on" : "polaris-status-off"}`}
        >
          {identityTotpEnabled ? (
            <>
              <CheckIcon size={12} /> The room ID includes a rotating 5-digit suffix. Enter it from
              your authenticator at login (e.g. {roomName}-72943).
            </>
          ) : (
            <>
              <TimesIcon size={12} /> When enabled, the room ID includes a rotating 5-digit code
              from a separate authenticator entry. The room can't even be named without the
              authenticator.
            </>
          )}
        </p>
        {!totpLoading ? (
          identityTotpEnabled ? (
            <button type="button" className="polaris-btn" onClick={() => onReset("identity")}>
              <RefreshIcon size={12} /> Reset Identity Authenticator
            </button>
          ) : (
            <button
              type="button"
              className="default polaris-btn"
              onClick={() => onStartSetup("identity")}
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
            <StatusBadge enabled={passwordTotpEnabled} label={passwordTotpEnabled ? "ON" : "OFF"} />
          ) : null}
        </div>
        <p
          className={`win-hint polaris-mechanism-status ${passwordTotpEnabled ? "polaris-status-on" : "polaris-status-off"}`}
        >
          {passwordTotpEnabled ? (
            <>
              <CheckIcon size={12} /> An 8-digit code from your authenticator is required alongside
              the static password at every login.
            </>
          ) : (
            <>
              <TimesIcon size={12} /> When enabled, an 8-digit TOTP code is required in addition to
              the static password.
            </>
          )}
        </p>
        {!totpLoading ? (
          passwordTotpEnabled ? (
            <button type="button" className="polaris-btn" onClick={() => onReset("password")}>
              <RefreshIcon size={12} /> Reset Password Authenticator
            </button>
          ) : (
            <button
              type="button"
              className="default polaris-btn"
              onClick={() => onStartSetup("password")}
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
  );
}
