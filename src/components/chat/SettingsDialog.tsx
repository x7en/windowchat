// Room Settings dialog — room ID, encryption info, admin actions.
// Extracted from ChatRoom.tsx (B-4: split by panel).

import type { RoomSummary } from "@/types";

interface SettingsDialogProps {
  roomId: string;
  room: RoomSummary | null;
  encryptionOn: boolean;
  onClose: () => void;
  onShowKey: () => void;
  onChangePassword: () => void;
  onManageMembers: () => void;
  onRotateKey: () => void;
  onClearMessages: () => void;
  onDeleteRoom: () => void;
}

export function SettingsDialog({
  roomId,
  room,
  encryptionOn,
  onClose,
  onShowKey,
  onChangePassword,
  onManageMembers,
  onRotateKey,
  onClearMessages,
  onDeleteRoom,
}: SettingsDialogProps) {
  return (
    <div className="win-overlay" role="dialog" aria-label="Room settings">
      <div className="window win-dialog">
        <div className="title-bar">
          <div className="title-bar-text">Room Settings — {room?.name ?? roomId}</div>
          <div className="title-bar-controls">
            <button aria-label="Close" type="button" onClick={onClose} />
          </div>
        </div>
        <div className="window-body">
          {/* Room Code — admin tracking identifier, not for joining */}
          <div className="sunken-panel" style={{ padding: 8, marginBottom: 8 }}>
            <strong>Room Code</strong>
            <p className="win-hint" style={{ margin: "2px 0 4px" }}>
              A short reference code for this room (e.g. for admin dashboard setup). To invite
              others, use the Invite button — they join with the Room ID, not this code.
            </p>
            <div className="field-row" style={{ alignItems: "center", gap: 8 }}>
              <strong style={{ fontSize: 15, letterSpacing: 1 }}>{room?.room_code ?? "—"}</strong>
              {room?.room_code ? (
                <button
                  type="button"
                  onClick={() => {
                    navigator.clipboard?.writeText(room.room_code!).catch(() => undefined);
                  }}
                >
                  Copy
                </button>
              ) : null}
            </div>
            {!room?.room_code ? (
              <p className="win-hint" style={{ margin: "4px 0 0", fontStyle: "italic" }}>
                Room code not available. If you created this room before the latest update, run the
                room_code migration in your Supabase SQL editor to backfill it.
              </p>
            ) : null}
          </div>

          <p className="win-hint" style={{ marginTop: 0 }}>
            Encryption: {encryptionOn ? "On (locked at creation)" : "Off (locked at creation)"}
          </p>
          <div className="field-row-stacked" style={{ gap: 6 }}>
            {encryptionOn ? (
              <button type="button" onClick={onShowKey}>
                Show encryption key
              </button>
            ) : null}
            <button type="button" onClick={onChangePassword}>
              Change room password
            </button>
            <button type="button" onClick={onManageMembers}>
              Manage members
            </button>
            {encryptionOn ? (
              <button type="button" onClick={onRotateKey}>
                Rotate encryption key
              </button>
            ) : null}
            <button type="button" onClick={onClearMessages}>
              Clear all messages
            </button>
            <button type="button" onClick={onDeleteRoom}>
              Delete room
            </button>
          </div>
          <p className="win-hint" title={`Built ${__BUILD_TIME__} UTC`}>
            v{__APP_VERSION__} · Build {__BUILD_LABEL__} · Room: {roomId}
          </p>
          <p className="win-hint" style={{ fontSize: 11, opacity: 0.7 }}>
            Toolbar icons by The Noun Project (thenounproject.com)
          </p>
        </div>
      </div>
    </div>
  );
}
