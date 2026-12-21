// Distribute Encryption Key dialog — select members to receive key packages.
// Extracted from ChatRoom.tsx (B-4: split by panel).

import type { Profile } from "@/lib/profiles";
import type { RoomMember } from "@/lib/rooms";
import type { RoomSummary } from "@/types";

interface DistributeDialogProps {
  roomId: string;
  room: RoomSummary | null;
  userId: string | null;
  members: RoomMember[];
  memberProfiles: Record<string, Profile>;
  distributeSelected: Set<string>;
  distributing: boolean;
  onToggleRecipient: (id: string) => void;
  onToggleAll: () => void;
  onSend: () => void;
  onClose: () => void;
}

export function DistributeDialog({
  roomId,
  room,
  userId,
  members,
  memberProfiles,
  distributeSelected,
  distributing,
  onToggleRecipient,
  onToggleAll,
  onSend,
  onClose,
}: DistributeDialogProps) {
  const otherMembers = members.filter((m) => m.user_id !== userId);
  return (
    <div className="win-overlay" role="dialog" aria-label="Distribute encryption key">
      <div className="window win-dialog win-members">
        <div className="title-bar">
          <div className="title-bar-text">Send New Encryption Key — {room?.name ?? roomId}</div>
          <div className="title-bar-controls">
            <button aria-label="Close" type="button" onClick={onClose} />
          </div>
        </div>
        <div className="window-body">
          <p className="win-hint" style={{ marginTop: 0 }}>
            Select members to receive the current room encryption key. Each recipient gets a
            separately encrypted key package — the raw key is never stored on the server. Removed
            members are automatically excluded.
          </p>
          <div className="sunken-panel win-member-list">
            {otherMembers.map((member) => {
              const profile = memberProfiles[member.user_id];
              const displayName = profile?.display_name ?? "Unknown";
              const checked = distributeSelected.has(member.user_id);
              return (
                <label key={member.user_id} className="win-member-row win-check-row">
                  <input
                    type="checkbox"
                    checked={checked}
                    onChange={() => onToggleRecipient(member.user_id)}
                  />
                  <span className="win-member-text">
                    <strong>{displayName}</strong>
                    {profile?.user_tag ? (
                      <span className="win-user-tag">{profile.user_tag}</span>
                    ) : null}
                  </span>
                </label>
              );
            })}
            {otherMembers.length === 0 ? (
              <p className="win-hint">No other members in this room.</p>
            ) : null}
          </div>
          <div className="win-dialog-actions">
            <button type="button" onClick={onToggleAll}>
              {distributeSelected.size === otherMembers.length ? "Deselect All" : "Select All"}
            </button>
            <button
              type="button"
              disabled={distributing || distributeSelected.size === 0}
              onClick={onSend}
            >
              {distributing ? "Sending…" : "Send Key"}
            </button>
            <button type="button" onClick={onClose}>
              Cancel
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
