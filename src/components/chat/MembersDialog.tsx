// Room Members dialog — lists members, allows kick + profile view + distribute key.
// Extracted from ChatRoom.tsx (B-4: split by panel).

import { formatPresence, type Profile } from "@/lib/profiles";
import { formatTimestamp } from "@/lib/chat";
import type { RoomMember } from "@/lib/rooms";
import type { RoomSummary } from "@/types";

interface MembersDialogProps {
  roomId: string;
  room: RoomSummary | null;
  userId: string | null;
  isAdmin: boolean;
  members: RoomMember[];
  memberProfiles: Record<string, Profile>;
  memberAvatars: Record<string, string>;
  kickingId: string | null;
  onClose: () => void;
  onOpenProfile: (profile: Profile, fallbackName: string) => void;
  onKick: (userId: string) => void;
  onOpenDistribute: () => void;
}

export function MembersDialog({
  roomId,
  room,
  userId,
  isAdmin,
  members,
  memberProfiles,
  memberAvatars,
  kickingId,
  onClose,
  onOpenProfile,
  onKick,
  onOpenDistribute,
}: MembersDialogProps) {
  return (
    <div className="win-overlay" role="dialog" aria-label="Room members">
      <div className="window win-dialog win-members">
        <div className="title-bar">
          <div className="title-bar-text">Members — {room?.name ?? roomId}</div>
          <div className="title-bar-controls">
            <button aria-label="Close" type="button" onClick={onClose} />
          </div>
        </div>
        <div className="window-body">
          <p className="win-hint" style={{ marginTop: 0 }}>
            {members.length} member{members.length === 1 ? "" : "s"} in this room. Tap a name to
            view their profile. Removing a member stops them from reading new messages — change the
            room password too so they can&apos;t rejoin.
          </p>
          <div className="sunken-panel win-member-list">
            {members.length === 0 ? <p className="win-hint">No members found.</p> : null}
            {members.map((member) => {
              const profile = memberProfiles[member.user_id];
              const avatar = memberAvatars[member.user_id];
              const isMe = member.user_id === userId;
              const isAdminRow = Boolean(room?.admin_user_id === member.user_id);
              const displayName = profile?.display_name ?? "Unknown";
              return (
                <div className="win-member-row" key={member.user_id}>
                  <button
                    type="button"
                    className="win-member-info"
                    disabled={!profile}
                    onClick={() => (profile ? onOpenProfile(profile, displayName) : undefined)}
                  >
                    {avatar ? (
                      <img className="win-avatar" src={avatar} alt="" loading="lazy" />
                    ) : (
                      <span className="win-avatar win-avatar-empty" aria-hidden="true" />
                    )}
                    <span className="win-member-text">
                      <strong
                        style={profile?.theme_color ? { color: profile.theme_color } : undefined}
                      >
                        {displayName}
                      </strong>
                      {profile?.user_tag ? (
                        <span className="win-user-tag">{profile.user_tag}</span>
                      ) : null}
                      {(() => {
                        const presence = formatPresence(
                          profile?.last_seen_at ?? null,
                          profile?.hide_presence ?? null,
                        );
                        return presence ? (
                          <span className="win-member-presence">
                            <span
                              className={`win-presence-dot ${presence === "Online now" ? "win-presence-online" : "win-presence-offline"}`}
                            />
                            {presence}
                          </span>
                        ) : null;
                      })()}
                      {profile?.status ? (
                        <span className="win-member-status">{profile.status}</span>
                      ) : null}
                      <span className="win-member-sub">
                        {isAdminRow ? "Admin" : "Member"} · joined{" "}
                        {formatTimestamp(member.joined_at)}
                      </span>
                    </span>
                  </button>
                  {isMe ? (
                    <span className="win-member-self">you</span>
                  ) : (
                    <button
                      type="button"
                      disabled={kickingId === member.user_id}
                      onClick={() => onKick(member.user_id)}
                    >
                      {kickingId === member.user_id ? "Removing…" : "Remove"}
                    </button>
                  )}
                </div>
              );
            })}
          </div>
          <div className="win-dialog-actions">
            {isAdmin ? (
              <button type="button" onClick={onOpenDistribute}>
                Send New Encryption Key
              </button>
            ) : null}
            <button type="button" onClick={onClose}>
              Done
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
