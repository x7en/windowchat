import { useEffect, useState } from "react";

import { avatarUrl, formatPresence, type Profile } from "@/lib/profiles";

interface ProfileDialogProps {
  profile: Profile;
  fallbackName: string;
  onClose: () => void;
}

export function ProfileDialog({ profile, fallbackName, onClose }: ProfileDialogProps) {
  const [url, setUrl] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    avatarUrl(profile.avatar_path).then((value) => {
      if (active) setUrl(value);
    });
    return () => {
      active = false;
    };
  }, [profile.avatar_path]);

  const presence = formatPresence(profile.last_seen_at, profile.hide_presence);
  const isOnline = presence === "Online now";
  const color = profile.theme_color ?? undefined;

  return (
    <div className="win-overlay" role="dialog" aria-label="Profile">
      <div
        className="window win-dialog"
        style={color ? { borderTop: `3px solid ${color}` } : undefined}
      >
        <div className="title-bar">
          <div className="title-bar-text">Profile</div>
          <div className="title-bar-controls">
            <button aria-label="Close" type="button" onClick={onClose} />
          </div>
        </div>
        <div className="window-body">
          <div className="win-profile-head">
            {url ? (
              <img
                className="win-avatar win-avatar-lg"
                src={url}
                alt={`${profile.display_name ?? fallbackName} avatar`}
                style={color ? { borderColor: color } : undefined}
              />
            ) : (
              <span className="win-avatar win-avatar-lg win-avatar-empty" aria-hidden="true" />
            )}
            <div>
              <p style={{ margin: 0, color }}>
                <strong>{profile.display_name ?? fallbackName}</strong>
              </p>
              {profile.user_tag ? (
                <p className="win-user-tag" style={{ margin: "2px 0 0" }}>
                  {profile.user_tag}
                </p>
              ) : null}
              {presence ? (
                <p className="win-presence" style={{ margin: "2px 0 0" }}>
                  <span
                    className={`win-presence-dot ${isOnline ? "win-presence-online" : "win-presence-offline"}`}
                  />
                  {presence}
                </p>
              ) : null}
              {profile.status ? (
                <p className="win-status-line" style={{ margin: "2px 0 0" }}>
                  {profile.status}
                </p>
              ) : null}
            </div>
          </div>
          <fieldset style={{ marginTop: 8 }}>
            <legend>About</legend>
            <p style={{ margin: 0, whiteSpace: "pre-wrap" }}>
              {profile.bio?.trim() ? profile.bio : "No bio yet."}
            </p>
          </fieldset>
          <div className="win-dialog-actions">
            <button type="button" onClick={onClose}>
              Close
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
