// Show Encryption Key dialog — reads key from localStorage, never from server.
// Extracted from PolarisDashboard.tsx (B-4: split by panel).

import { AlertIcon, CheckIcon, KeyIcon } from "@/components/PolarisIcons";

interface ShowKeyDialogProps {
  roomName: string;
  encryptionKey: string | null;
  onClose: () => void;
}

export function ShowKeyDialog({ roomName, encryptionKey, onClose }: ShowKeyDialogProps) {
  return (
    <div className="win-overlay" role="dialog" aria-label="Encryption key">
      <div className="window win-dialog" style={{ width: "min(480px, 100%)" }}>
        <div className="title-bar">
          <div className="title-bar-text">Encryption Key — {roomName}</div>
          <div className="title-bar-controls">
            <button aria-label="Close" type="button" onClick={onClose} />
          </div>
        </div>
        <div className="window-body">
          {encryptionKey ? (
            <>
              <p style={{ marginTop: 0, fontSize: 12 }}>
                This is the AES-256 encryption key for this room, stored locally on this device:
              </p>
              <div className="sunken-panel" style={{ padding: 8 }}>
                <p
                  style={{
                    margin: 0,
                    fontFamily: '"MS Sans Serif", "Pixelated MS Sans Serif", Tahoma, sans-serif',
                    fontSize: 12,
                    wordBreak: "break-all",
                  }}
                >
                  {encryptionKey}
                </p>
              </div>
              <div className="win-dialog-actions">
                <button
                  type="button"
                  className="polaris-btn"
                  onClick={() => {
                    navigator.clipboard?.writeText(encryptionKey).catch(() => undefined);
                  }}
                >
                  <KeyIcon size={12} /> Copy Key
                </button>
                <button type="button" className="default polaris-btn" onClick={onClose}>
                  <CheckIcon size={12} /> Done
                </button>
              </div>
              <p className="win-hint" style={{ display: "flex", alignItems: "flex-start", gap: 4 }}>
                <AlertIcon size={12} /> Save this key somewhere safe. If every device loses it, this
                room's message history is permanently unrecoverable.
              </p>
            </>
          ) : (
            <>
              <p style={{ marginTop: 0, fontSize: 12 }}>
                <AlertIcon size={14} /> This device does not have the encryption key for this room.
              </p>
              <p className="win-hint">
                The encryption key is generated in the browser and never sent to the server. If you
                didn't save it when you created the room, it exists only on the device where you
                created it. If this is that device, the key should be in local storage.
              </p>
              <p className="win-hint">
                If the key is truly lost, you can still use the dashboard, but you won't be able to
                read encrypted messages on new devices. You would need to create a new room.
              </p>
              <div className="win-dialog-actions">
                <button type="button" onClick={onClose}>
                  Close
                </button>
              </div>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
