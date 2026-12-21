// Room Credentials panel — show key, change password, set recovery phrase.
// Extracted from PolarisDashboard.tsx (B-4: split by panel).

import { KeyIcon, RefreshIcon, ShieldIcon } from "@/components/PolarisIcons";

interface CredentialsPanelProps {
  onShowKey: () => void;
  onOpenChangePassword: () => void;
  onOpenSetRecovery: () => void;
}

export function CredentialsPanel({
  onShowKey,
  onOpenChangePassword,
  onOpenSetRecovery,
}: CredentialsPanelProps) {
  return (
    <div className="sunken-panel polaris-security-panel">
      <div className="polaris-heading">
        <KeyIcon size={15} />
        Room Credentials
      </div>
      <p className="win-hint">
        Recover or update your room's encryption key, password, and recovery phrase. Save these
        somewhere safe — the server only stores hashes and cannot recover them.
      </p>
      <div className="field-row" style={{ gap: 6, flexWrap: "wrap" }}>
        <button type="button" className="polaris-btn" onClick={onShowKey}>
          <KeyIcon size={12} /> Show Encryption Key
        </button>
        <button type="button" className="polaris-btn" onClick={onOpenChangePassword}>
          <RefreshIcon size={12} /> Change Password
        </button>
        <button type="button" className="polaris-btn" onClick={onOpenSetRecovery}>
          <ShieldIcon size={12} /> Set Recovery Phrase
        </button>
      </div>
    </div>
  );
}
