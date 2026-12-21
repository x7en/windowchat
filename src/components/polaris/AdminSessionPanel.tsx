// O-2/O-3: Admin Session panel — session lifecycle + step-up authentication.
// Extracted from PolarisDashboard.tsx (B-4: split by panel).

import { LogoutIcon, ShieldIcon } from "@/components/PolarisIcons";

interface AdminSessionPanelProps {
  adminSessionId: string | null;
  sessionStatus: string;
  stepUpTier: "sensitive" | "critical" | null;
  stepUpCode: string;
  stepUpBusy: boolean;
  stepUpError: string | null;
  onStepUpCodeChange: (value: string) => void;
  onVerifyStepUp: () => void;
  onCancelStepUp: () => void;
  onEndSession: () => void;
  onStartSession: () => void;
}

export function AdminSessionPanel({
  adminSessionId,
  sessionStatus,
  stepUpTier,
  stepUpCode,
  stepUpBusy,
  stepUpError,
  onStepUpCodeChange,
  onVerifyStepUp,
  onCancelStepUp,
  onEndSession,
  onStartSession,
}: AdminSessionPanelProps) {
  return (
    <div className="sunken-panel polaris-security-panel" style={{ marginTop: 12 }}>
      <div className="polaris-heading">
        <ShieldIcon size={15} />
        Admin Session
      </div>
      <p className="win-hint">
        {adminSessionId
          ? `Session active${sessionStatus !== "active" ? ` (${sessionStatus})` : ""}. `
          : "No active session. "}
        Idle timeout is 20 minutes (after recovery codes are confirmed). Absolute limit is 8 hours.
        Log Off ends the session on the server.
      </p>
      {stepUpTier ? (
        <div className="field-row-stacked" style={{ marginTop: 8, gap: 4 }}>
          <label htmlFor="stepup-code">Enter your 8-digit Key B code ({stepUpTier} action):</label>
          <input
            id="stepup-code"
            type="text"
            value={stepUpCode}
            onChange={(e) => onStepUpCodeChange(e.target.value.replace(/\D/g, ""))}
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
              onClick={onVerifyStepUp}
              disabled={stepUpBusy || stepUpCode.length < 6}
            >
              {stepUpBusy ? "Verifying…" : "Verify"}
            </button>
            <button type="button" className="polaris-btn" onClick={onCancelStepUp}>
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
            onClick={onEndSession}
          >
            <LogoutIcon size={12} /> Log Off (End Session)
          </button>
        ) : (
          <button type="button" className="polaris-btn" onClick={onStartSession}>
            Start Session
          </button>
        )}
      </div>
    </div>
  );
}
