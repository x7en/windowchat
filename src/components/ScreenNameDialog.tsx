import { useEffect, useRef, useState, type FormEvent } from "react";

import { Listbox } from "@/components/ui/Listbox";
import { avatarUrl, getProfile, saveProfile, uploadAvatar, THEME_COLORS } from "@/lib/profiles";
import { STATUS_PRESETS } from "@/lib/profileHelpers";

interface ScreenNameDialogProps {
  userId: string | null;
  onSubmit: (name: string) => void;
  onCancel?: () => void;
  /** G13: When true (first run), hide advanced profile fields and show only
   *  name + avatar + Continue. The user can edit the rest later from the
   *  room screen. */
  firstRun?: boolean;
}

const MAX_AVATAR_BYTES = 2 * 1024 * 1024;

export function ScreenNameDialog({ userId, onSubmit, onCancel, firstRun }: ScreenNameDialogProps) {
  const [name, setName] = useState("");
  const [bio, setBio] = useState("");
  const [tag, setTag] = useState<string | null>(null);
  const [avatarPreview, setAvatarPreview] = useState<string | null>(null);
  const [avatarFile, setAvatarFile] = useState<File | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [avatarUploading, setAvatarUploading] = useState(false);

  // New profile fields
  const [status, setStatus] = useState("");
  const [statusCustom, setStatusCustom] = useState("");
  const [hidePresence, setHidePresence] = useState(false);
  const [themeColor, setThemeColor] = useState<string | null>(null);
  const [preventDeletion, setPreventDeletion] = useState(false);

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
        setStatus(profile.status ?? "");
        setHidePresence(profile.hide_presence ?? false);
        setThemeColor(profile.theme_color);
        setPreventDeletion(profile.prevent_deletion ?? false);
        if (profile.status && !(STATUS_PRESETS as readonly string[]).includes(profile.status)) {
          setStatus("__custom__");
          setStatusCustom(profile.status);
        }
        const url = await avatarUrl(profile.avatar_path);
        if (active && url) setAvatarPreview(url);
      })
      .catch(() => undefined);
    return () => {
      active = false;
    };
  }, [userId]);

  function resolveStatus(): string | null {
    if (status === "__custom__") return statusCustom.trim() || null;
    if (status) return status;
    return null;
  }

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
      if (avatarFile) {
        setAvatarUploading(true);
        avatarPath = await uploadAvatar(userId, avatarFile);
        setAvatarUploading(false);
      }
      await saveProfile({
        userId,
        displayName: trimmed,
        bio: bio.trim() ? bio.trim().slice(0, 300) : null,
        avatarPath,
        status: resolveStatus(),
        hidePresence,
        themeColor,
        preventDeletion,
      });
      onSubmit(trimmed);
    } catch (saveError) {
      setError(saveError instanceof Error ? saveError.message : "Your profile could not be saved.");
    } finally {
      setSaving(false);
      setAvatarUploading(false);
    }
  }

  // H12: Render helpers for the advanced fields (status, bio, color, privacy).
  const statusOptions = [
    ...STATUS_PRESETS.map((s) => ({ value: s, label: s || "— None —" })),
    { value: "__custom__", label: "Custom…" },
  ];

  function renderStatusField() {
    return (
      <div className="field-row-stacked" style={{ width: "100%" }}>
        <label htmlFor="screen-status">Status:</label>
        <Listbox
          id="screen-status"
          labelId="screen-status"
          options={statusOptions}
          value={status}
          onChange={setStatus}
        />
        {status === "__custom__" ? (
          <input
            type="text"
            className="win-status-custom"
            value={statusCustom}
            maxLength={40}
            placeholder="Type a custom status…"
            onChange={(event) => setStatusCustom(event.target.value)}
          />
        ) : null}
      </div>
    );
  }

  function renderBioField() {
    return (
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
    );
  }

  function renderColorField() {
    return (
      <div className="field-row-stacked" style={{ width: "100%" }}>
        <label>Theme color:</label>
        <div className="win-color-grid">
          <button
            type="button"
            className={`win-color-swatch ${themeColor === null ? "win-color-active" : ""}`}
            title="No color"
            onClick={() => setThemeColor(null)}
          >
            <span className="win-color-none" />
          </button>
          {THEME_COLORS.map((c) => (
            <button
              key={c}
              type="button"
              className={`win-color-swatch ${themeColor === c ? "win-color-active" : ""}`}
              style={{ background: c }}
              title={c}
              onClick={() => setThemeColor(c)}
            />
          ))}
        </div>
      </div>
    );
  }

  function renderPrivacyFields() {
    return (
      <>
        <div className="field-row" style={{ marginTop: 6 }}>
          <input
            id="hide-presence"
            type="checkbox"
            checked={hidePresence}
            onChange={(event) => setHidePresence(event.target.checked)}
          />
          <label htmlFor="hide-presence" style={{ fontSize: 12 }}>
            Hide my online status
          </label>
        </div>
        <div className="field-row" style={{ marginTop: 4 }}>
          <input
            id="prevent-deletion"
            type="checkbox"
            checked={preventDeletion}
            onChange={(event) => setPreventDeletion(event.target.checked)}
          />
          <label htmlFor="prevent-deletion" style={{ fontSize: 12 }}>
            Keep my account — don&apos;t auto-delete after inactivity
          </label>
        </div>
        {/* H9: Fix wording — cleanup is manual, not automatic. */}
        <p className="win-hint" style={{ margin: "2px 0 0 22px", fontSize: 10 }}>
          Accounts nobody has used for 90 days may be removed by the site admin to free up names.
          Check this to keep yours.
        </p>
      </>
    );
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
              {avatarUploading ? (
                <div
                  className="win-avatar win-avatar-lg win-avatar-uploading"
                  aria-label="Uploading avatar"
                >
                  <PixelLoader />
                </div>
              ) : avatarPreview ? (
                <img
                  className="win-avatar win-avatar-lg"
                  src={avatarPreview}
                  alt="Your avatar"
                  decoding="async"
                />
              ) : (
                <span className="win-avatar win-avatar-lg win-avatar-empty" aria-hidden="true" />
              )}
              <div>
                <button
                  type="button"
                  onClick={() => fileRef.current?.click()}
                  disabled={avatarUploading}
                >
                  Choose picture
                </button>
                {avatarUploading ? (
                  <p className="win-hint" style={{ margin: "4px 0 0" }}>
                    Uploading…
                  </p>
                ) : tag ? (
                  <p className="win-user-tag" style={{ margin: "4px 0 0" }}>
                    {tag}
                  </p>
                ) : null}
              </div>
              <input
                ref={fileRef}
                type="file"
                hidden
                accept="image/jpeg,image/png,image/gif,image/webp"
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

            {/* H12: Advanced fields — in a collapsible <details> on first run,
                in visible fieldsets on edit profile. */}
            {firstRun ? (
              <details className="wc-more">
                <summary>
                  More options <small>status, bio, colour, privacy</small>
                </summary>
                <fieldset className="wc-fieldset">
                  <legend>About you</legend>
                  {renderStatusField()}
                  {renderBioField()}
                </fieldset>
                <fieldset className="wc-fieldset">
                  <legend>Look</legend>
                  {renderColorField()}
                </fieldset>
                <fieldset className="wc-fieldset">
                  <legend>Privacy</legend>
                  {renderPrivacyFields()}
                </fieldset>
              </details>
            ) : (
              <>
                <fieldset className="wc-fieldset">
                  <legend>About you</legend>
                  {renderStatusField()}
                  {renderBioField()}
                </fieldset>
                <fieldset className="wc-fieldset">
                  <legend>Look</legend>
                  {renderColorField()}
                </fieldset>
                <fieldset className="wc-fieldset">
                  <legend>Privacy</legend>
                  {renderPrivacyFields()}
                </fieldset>
              </>
            )}

            {error ? (
              <p role="alert" className="win-error">
                {error}
              </p>
            ) : null}
            <div className="win-dialog-actions">
              {onCancel ? (
                <button type="button" onClick={onCancel} disabled={saving}>
                  Cancel
                </button>
              ) : null}
              <button type="submit" disabled={saving}>
                {saving ? (avatarUploading ? "Uploading picture…" : "Saving…") : "Continue"}
              </button>
            </div>
          </form>
        </div>
      </div>
    </div>
  );
}

/** Retro pixel loading animation — Windows-style moving blocks. */
function PixelLoader() {
  return (
    <div className="pixel-loader" role="status" aria-label="Loading">
      <div className="pixel-loader-bar">
        <span className="pixel-loader-block" />
        <span className="pixel-loader-block" />
        <span className="pixel-loader-block" />
        <span className="pixel-loader-block" />
        <span className="pixel-loader-block" />
        <span className="pixel-loader-block" />
        <span className="pixel-loader-block" />
        <span className="pixel-loader-block" />
      </div>
    </div>
  );
}
