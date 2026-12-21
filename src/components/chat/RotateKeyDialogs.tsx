// Rotate Encryption Key dialogs — progress indicator + result/share dialog.
// Extracted from ChatRoom.tsx (B-4: split by panel).

import { ConfirmDialog } from "@/components/ConfirmDialog";
import type { RotateProgress } from "@/lib/keyRotation";

interface RotateProgressDialogProps {
  rotateProgress: RotateProgress;
}

export function RotateProgressDialog({ rotateProgress }: RotateProgressDialogProps) {
  return (
    <div className="win-overlay" role="dialog" aria-label="Rotating encryption key">
      <div className="window win-dialog">
        <div className="title-bar">
          <div className="title-bar-text">Rotating key…</div>
        </div>
        <div className="window-body">
          <p style={{ marginTop: 0 }}>
            {rotateProgress.phase === "fetch"
              ? "Fetching all messages…"
              : rotateProgress.phase === "text"
                ? `Re-encrypting messages (${rotateProgress.done}/${rotateProgress.total})…`
                : rotateProgress.phase === "media"
                  ? `Re-encrypting media (${rotateProgress.done}/${rotateProgress.total})…`
                  : "Cleaning up old files…"}
          </p>
          <div className="progress-indicator">
            <div
              className="progress-indicator-bar"
              style={{
                width:
                  rotateProgress.total > 0
                    ? `${Math.round((rotateProgress.done / rotateProgress.total) * 100)}%`
                    : "100%",
              }}
            />
          </div>
          <p className="win-hint" style={{ marginTop: 8 }}>
            Keep this window open. Do not close the page.
          </p>
        </div>
      </div>
    </div>
  );
}

interface RotateResultDialogProps {
  rotateResult: string;
  rotateCopied: boolean;
  onCopy: () => void;
  onClose: () => void;
}

export function RotateResultDialog({
  rotateResult,
  rotateCopied,
  onCopy,
  onClose,
}: RotateResultDialogProps) {
  return (
    <ConfirmDialog
      title="Key Rotated — Share the New Key"
      message="The room is now encrypted under a new key. Copy it and share it with every remaining member through a secure channel. They must import it to read the room."
      confirmLabel={rotateCopied ? "Copied!" : "Copy"}
      onConfirm={onCopy}
      onCancel={onClose}
    >
      <div className="sunken-panel" style={{ padding: 8, marginTop: 8, wordBreak: "break-all" }}>
        <pre style={{ margin: 0, whiteSpace: "pre-wrap", fontFamily: "inherit", fontSize: 13 }}>
          {rotateResult}
        </pre>
      </div>
      <p className="win-hint" style={{ marginTop: 8 }}>
        Members who don&apos;t get the new key will see encrypted placeholders. Messages they sent
        before importing it stay readable on your device via the old-key fallback.
      </p>
    </ConfirmDialog>
  );
}
