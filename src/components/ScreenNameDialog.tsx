import { useEffect, useRef, useState, type FormEvent } from "react";

import { avatarUrl, getProfile, saveProfile, uploadAvatar } from "@/lib/profiles";

interface ScreenNameDialogProps {
  userId: string | null;
  onSubmit: (name: string) => void;
  onCancel?: () => void;
}

const MAX_AVATAR_BYTES = 2 * 1024 * 1024;

export function ScreenNameDialog({ userId, onSubmit, onCancel }: ScreenNameDialogProps) {
  const [name, setName] = useState("");
  const [bio, setBio] = useState("");
  const [tag, setTag] = useState<string | null>(null);
  const [avatarPreview, setAvatarPreview] = useState<string | null>(null);
  const [avatarFile, setAvatarFile] = useState<File | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const fileRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    let active = true;
    if (!userId) return;
    getProfile(userId)
      .then(async (profile) => {
        if (!active || !profile) return;
        setName(profile.display_name ?? "");
        setBio(profile.bio ?? "");
        setTag(profile.user_tag);
        const url = await avatarUrl(profile.avatar_path);
        if (active && url) setAvatarPreview(url);
      })
      .catch(() => undefined);
    return () => {
      active = false;
    };
  }, [userId]);

  async function handleSubmit(event: FormEvent) {
    event.preventDefault();
    const trimmed = name.trim().slice(0, 24);
    if (trimmed.length < 2) {
      setError("Please pick a handle with at least 2 characters.");
      return;
    }
    if (!userId) {
      setError("Not signed in yet. Check your connection and try again in a moment.");
      return;
    }

    setSaving(true);
    setError(null);
    try {
      let avatarPath: string | undefined;
      if (avatarFile) avatarPath = await uploadAvatar(userId, avatarFile);
      await saveProfile({
        userId,
        displayName: trimmed,
        bio: bio.trim() ? bio.trim().slice(0, 300) : null,
        avatarPath,
      });
      onSubmit(trimmed);
    } catch (saveError) {
      setError(saveError instanceof Error ? saveError.message : "Your profile could not be saved.");
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="desktop">
      <div className="window win-dialog">
        <div className="title-bar">
          <div className="title-bar-text">Your Profile</div>
          <div className="title-bar-controls">
            <button aria-label="Close" type="button" disabled={!onCancel} onClick={onCancel} />
          </div>
        </div>
        <div className="window-body">
          <p style={{ marginTop: 0 }}>Introduce yourself before you enter a room.</p>
          <form onSubmit={handleSubmit}>
            <div className="win-profile-head">
              {avatarPreview ? (
                <img className="win-avatar win-avatar-lg" src={avatarPreview} alt="Your avatar" />
              ) : (
                <span className="win-avatar win-avatar-lg win-avatar-empty" aria-hidden="true" />
              )}
              <div>
                <button type="button" onClick={() => fileRef.current?.click()}>
                  Choose picture
                </button>
                {tag ? (
                  <p className="win-user-tag" style={{ margin: "4px 0 0" }}>
                    {tag}
                  </p>
                ) : null}
              </div>
              <input
                ref={fileRef}
                type="file"
                hidden
                accept="image/*"
                onChange={(event) => {
                  const file = event.target.files?.[0];
                  event.target.value = "";
                  if (!file) return;
                  if (file.size > MAX_AVATAR_BYTES) {
                    setError("Please choose a picture under 2 MB.");
                    return;
                  }
                  setError(null);
                  setAvatarFile(file);
                  setAvatarPreview(URL.createObjectURL(file));
                }}
              />
            </div>

            <div className="field-row-stacked" style={{ width: "100%" }}>
              <label htmlFor="screen-name">Screen name:</label>
              <input
                id="screen-name"
                type="text"
                value={name}
                maxLength={24}
                autoComplete="off"
                placeholder="hex"
                onChange={(event) => setName(event.target.value)}
              />
            </div>

            <div className="field-row-stacked" style={{ width: "100%" }}>
              <label htmlFor="screen-bio">Bio:</label>
              <textarea
                id="screen-bio"
                rows={3}
                maxLength={300}
                value={bio}
                placeholder="Say something about yourself (optional)"
                onChange={(event) => setBio(event.target.value)}
              />
            </div>

            {error ? (
              <p role="alert" className="win-error">
                {error}
              </p>
            ) : null}
            <div className="win-dialog-actions">
              {onCancel ? (
                <button type="button" onClick={onCancel}>
                  Cancel
                </button>
              ) : null}
              <button type="submit" disabled={saving}>
                {saving ? "Saving..." : "Continue"}
              </button>
            </div>
          </form>
        </div>
      </div>
    </div>
  );
}
