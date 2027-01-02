import { useEffect, useState, type FormEvent } from "react";

import { createRoom, getRoomEncryption, joinRoom, listMyRooms, reclaimAdmin } from "@/lib/rooms";
import { generateRoomKey, importRoomKey, readRoomKey, storeRoomKey } from "@/lib/roomCrypto";

import type { RoomSummary } from "@/types";

interface LoginModalProps {
  onSuccess: (roomId: string) => void;
  onEditProfile: () => void;
}

interface Invite {
  roomName: string;
  roomId: string;
  roomCode: string;
  password: string;
  encryptionKey: string | null;
}

export function LoginModal({ onSuccess, onEditProfile }: LoginModalProps) {
  const [mode, setMode] = useState<"join" | "create">("join");
  const [joinRoomName, setJoinRoomName] = useState("");
  const [roomId, setRoomId] = useState("");
  const [password, setPassword] = useState("");
  const [recovering, setRecovering] = useState(false);
  const [recoveryPhrase, setRecoveryPhrase] = useState("");
  const [joinKey, setJoinKey] = useState("");
  const [totpCode, setTotpCode] = useState("");
  const [roomName, setRoomName] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [newRecoveryPhrase, setNewRecoveryPhrase] = useState("");
  const [encryptionOn, setEncryptionOn] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [myRooms, setMyRooms] = useState<RoomSummary[]>([]);
  const [invite, setInvite] = useState<Invite | null>(null);
  const [inviteText, setInviteText] = useState("");
  const [copied, setCopied] = useState(false);
  // I4: Show/hide toggles for sensitive fields.
  const [showRoomId, setShowRoomId] = useState(false);
  const [showJoinKey, setShowJoinKey] = useState(false);
  const [roomIdMasked, setRoomIdMasked] = useState(false);

  useEffect(() => {
    let active = true;
    listMyRooms()
      .then((rooms) => {
        if (active) setMyRooms(rooms);
      })
      .catch(() => undefined);
    return () => {
      active = false;
    };
  }, []);

  async function openRoom(id: string) {
    const state = await getRoomEncryption(id);
    if (state?.enabled && !readRoomKey(id)) {
      setMode("join");
      setRoomId(id);
      setError("This device doesn't have the encryption key for that room. Paste it below.");
      return;
    }
    onSuccess(id);
  }

  function applyInvitePaste(raw: string) {
    setInviteText(raw);
    // Parse invite fields in order: Room Name, Room ID, Password, Encryption.
    // "Room ID:" is the join identifier; legacy invites used "Room:" for the same.
    const nameMatch = /room\s*name\s*:\s*(.+)/i.exec(raw);
    const idMatch = /room\s*id\s*:\s*(.+)/i.exec(raw) ?? /room\s*:\s*(.+)/i.exec(raw);
    const passMatch = /password\s*:\s*(.*)/i.exec(raw);
    const keyMatch = /encryption\s*key\s*:\s*(.+)/i.exec(raw);

    if (nameMatch) {
      const value = nameMatch[1].trim();
      if (value) setJoinRoomName(value);
    }
    if (idMatch) {
      const value = idMatch[1].trim().replace(/\s*\(.*\)\s*$/, "");
      if (value) setRoomId(value);
    }
    if (passMatch) {
      const value = passMatch[1].trim();
      setPassword(value === "(none)" ? "" : value);
    }
    if (keyMatch) {
      const value = keyMatch[1].trim();
      if (value) setJoinKey(value);
    }
  }

  // H13/I4: No server lookups while typing. The join form shows the same fields
  // for every room. The Room ID is masked (type=password) when blurred if it
  // ends in a 5-digit suffix, with an eye button to toggle visibility.
  // After Join (success or failure), every secret field and the invite box
  // are emptied.

  // I4: Clear every secret field and the invite box after a Join attempt
  // (success or failure). The Room ID is NOT cleared — it's not a secret,
  // and the user may want to see which room they tried.
  function clearSecrets() {
    setPassword("");
    setTotpCode("");
    setRecoveryPhrase("");
    setJoinKey("");
    setInviteText("");
    setJoinRoomName("");
    setShowJoinKey(false);
  }

  async function handleJoin(event: FormEvent) {
    event.preventDefault();
    setError(null);
    setBusy(true);
    try {
      const id = roomId.trim();
      const key = joinKey.trim();
      if (key) {
        try {
          await importRoomKey(key);
        } catch {
          clearSecrets();
          setError("That encryption key isn't valid. Copy it exactly as the admin shared it.");
          return;
        }
      }

      const code = totpCode.trim();
      // joinRoom / reclaimAdmin now return the actual room ID (text) on
      // success, or null on failure. For dynamic-identity rooms, the
      // returned ID is the base (e.g. "polaris") even if the user entered
      // "polaris-72943618" — the client stores and restores that base ID.
      const result = recovering
        ? await reclaimAdmin(id, recoveryPhrase, code || undefined)
        : await joinRoom(id, password, code || undefined);
      if (result && result !== "PENDING") {
        const state = await getRoomEncryption(result);
        if (state?.enabled && !key && !readRoomKey(result)) {
          clearSecrets();
          setError("This room needs an encryption key. Ask the room admin for it.");
          return;
        }
        if (key) storeRoomKey(result, key);
        // I4: Clear all secrets after a successful join.
        clearSecrets();
        onSuccess(result);
      } else if (result === "PENDING") {
        // G6: recovery was started but is delayed 24h (flag is ON).
        clearSecrets();
        setError(
          "Recovery started. For security, you must wait 24 hours before the recovery completes. Try again tomorrow.",
        );
      } else {
        // H13: One generic error for every kind of join failure. The page
        // must not reveal whether the room exists, whether it uses TOTP,
        // or whether the password vs the code was wrong.
        clearSecrets();
        setError("Couldn't join. Check the Room ID, password and code, then try again.");
      }
    } catch {
      clearSecrets();
      setError("Couldn't join. Check the Room ID, password and code, then try again.");
    } finally {
      setBusy(false);
    }
  }

  async function handleCreate(event: FormEvent) {
    event.preventDefault();
    setError(null);
    if (newRecoveryPhrase.trim().length < 8) {
      setError("Admin recovery phrase must be at least 8 characters.");
      return;
    }
    setBusy(true);
    try {
      const exported = encryptionOn ? (await generateRoomKey()).exported : null;
      const { id, roomCode } = await createRoom(
        roomName.trim(),
        newPassword,
        newRecoveryPhrase.trim(),
        encryptionOn,
      );
      if (exported) storeRoomKey(id, exported);
      setInvite({
        roomName: roomName.trim(),
        roomId: id,
        roomCode,
        password: newPassword,
        encryptionKey: exported,
      });
    } catch {
      setError("The room could not be created. Try another name.");
    } finally {
      setBusy(false);
    }
  }

  if (invite) {
    const inviteBlock = [
      `Room Name: ${invite.roomName}`,
      `Room ID: ${invite.roomCode}`,
      invite.password ? `Password: ${invite.password}` : "Password: (none)",
      invite.encryptionKey ? `Encryption Key: ${invite.encryptionKey}` : "Encryption: Off",
    ].join("\n");

    return (
      <div className="desktop">
        <div className="window win-dialog">
          <div className="title-bar">
            <div className="title-bar-text">Room Created — Copy Invite</div>
            <div className="title-bar-controls">
              <button aria-label="Close" type="button" disabled />
            </div>
          </div>
          <div className="window-body">
            <p style={{ marginTop: 0 }}>
              Share these details with anyone who should join. This is shown once.
            </p>
            <div className="sunken-panel" style={{ padding: 8, wordBreak: "break-all" }}>
              <p style={{ margin: 0 }}>
                <strong>Room Name:</strong> {invite.roomName}
              </p>
              <p style={{ margin: 0 }}>
                <strong>Room ID:</strong> {invite.roomCode}
              </p>
              <p style={{ margin: 0 }}>
                <strong>Password:</strong> {invite.password || "(none)"}
              </p>
              {invite.encryptionKey ? (
                <p style={{ margin: 0 }}>
                  <strong>Encryption Key:</strong> {invite.encryptionKey}
                </p>
              ) : (
                <p style={{ margin: 0 }}>
                  <strong>Encryption:</strong> Off
                </p>
              )}
            </div>
            <p className="win-hint">
              {invite.encryptionKey
                ? "The encryption key never reaches the server. If every device loses it, that room's history is unrecoverable — no exceptions."
                : "This room is not encrypted, so messages are readable by the server. Encryption cannot be enabled after creation."}
            </p>
            <div className="win-dialog-actions">
              <button
                type="button"
                onClick={() => {
                  navigator.clipboard?.writeText(inviteBlock).catch(() => undefined);
                  setCopied(true);
                }}
              >
                {copied ? "Copied" : "Copy Invite"}
              </button>
              <button type="button" onClick={() => onSuccess(invite.roomId)}>
                Enter Room
              </button>
            </div>
          </div>
          <div className="status-bar">
            <p className="status-bar-field">Dial-Up Networking</p>
            <p className="status-bar-field">
              {encryptionOn ? "End-to-end encrypted" : "Not encrypted"}
            </p>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="desktop">
      <div className="window win-dialog">
        <div className="title-bar">
          <div className="title-bar-text">Enter Network Password</div>
          <div className="title-bar-controls">
            <button aria-label="Close" type="button" disabled />
          </div>
        </div>
        <div className="window-body">
          <menu role="tablist">
            <li role="tab" aria-selected={mode === "join"}>
              <a
                href="#join"
                onClick={(e) => {
                  e.preventDefault();
                  setMode("join");
                  setError(null);
                }}
              >
                Join Room
              </a>
            </li>
            <li role="tab" aria-selected={mode === "create"}>
              <a
                href="#create"
                onClick={(e) => {
                  e.preventDefault();
                  setMode("create");
                  setError(null);
                }}
              >
                Create Room
              </a>
            </li>
            <li role="tab" aria-selected={false}>
              <a
                href="#profile"
                onClick={(e) => {
                  e.preventDefault();
                  setError(null);
                  onEditProfile();
                }}
              >
                Profile
              </a>
            </li>
          </menu>

          <div className="window" role="tabpanel">
            <div className="window-body">
              {mode === "join" ? (
                <form onSubmit={handleJoin}>
                  <p style={{ marginTop: 0 }}>Enter the room details to join the chatroom.</p>
                  <div className="field-row-stacked" style={{ width: "100%" }}>
                    <label htmlFor="paste-invite">Paste Invite (optional):</label>
                    <textarea
                      id="paste-invite"
                      rows={3}
                      value={inviteText}
                      placeholder="Paste the whole invite block here"
                      onChange={(event) => applyInvitePaste(event.target.value)}
                    />
                  </div>

                  <div className="field-row-stacked" style={{ width: "100%" }}>
                    <label htmlFor="join-room-name">Room Name:</label>
                    <input
                      id="join-room-name"
                      type="text"
                      value={joinRoomName}
                      autoComplete="off"
                      onChange={(event) => setJoinRoomName(event.target.value)}
                      placeholder="For reference only (auto-filled from invite)"
                    />
                  </div>

                  <div className="field-row-stacked" style={{ width: "100%" }}>
                    <label htmlFor="room-id">Room ID:</label>
                    <div style={{ display: "flex", alignItems: "center", gap: 4 }}>
                      <input
                        id="room-id"
                        type={roomIdMasked && !showRoomId ? "password" : "text"}
                        value={roomId}
                        autoComplete="off"
                        data-lpignore="true"
                        data-1p-ignore="true"
                        data-bwignore="true"
                        onChange={(event) => {
                          setRoomId(event.target.value);
                          // While typing, always show.
                          setShowRoomId(false);
                          setRoomIdMasked(false);
                        }}
                        onBlur={() => {
                          // I4: Mask the Room ID when blurred if it ends in
                          // a dash and five digits (contains a Key A suffix).
                          setRoomIdMasked(/-[0-9]{5}$/.test(roomId.trim()));
                        }}
                        onFocus={() => setShowRoomId(true)}
                        required
                      />
                      <button
                        type="button"
                        className="win-tool-btn"
                        style={{ padding: "2px 6px", minWidth: "auto" }}
                        aria-label={showRoomId || !roomIdMasked ? "Hide Room ID" : "Show Room ID"}
                        onClick={() => setShowRoomId((v) => !v)}
                        tabIndex={-1}
                      >
                        {showRoomId || !roomIdMasked ? "🙈" : "👁"}
                      </button>
                    </div>
                    {/* H13: Static hint — same for every room. No server lookup. */}
                    <p className="win-hint" style={{ margin: "4px 0 0" }}>
                      For example ABCD1234. If you were given a 5-digit code, add it after a dash:
                      ABCD1234-12345.
                    </p>
                  </div>
                  {recovering ? (
                    <div className="field-row-stacked" style={{ width: "100%" }}>
                      <label htmlFor="room-recovery">Recovery Phrase:</label>
                      <input
                        id="room-recovery"
                        type="password"
                        value={recoveryPhrase}
                        onChange={(event) => setRecoveryPhrase(event.target.value)}
                        required
                      />
                    </div>
                  ) : (
                    <div className="field-row-stacked" style={{ width: "100%" }}>
                      <label htmlFor="room-password">Password:</label>
                      <input
                        id="room-password"
                        type="password"
                        value={password}
                        onChange={(event) => setPassword(event.target.value)}
                      />
                    </div>
                  )}
                  {/* H13: Always visible — the page must not reveal which rooms use TOTP. */}
                  <div className="field-row-stacked" style={{ width: "100%" }}>
                    <label htmlFor="totp-code">Authenticator Code (8 digits):</label>
                    <input
                      id="totp-code"
                      type="text"
                      inputMode="numeric"
                      autoComplete="one-time-code"
                      maxLength={8}
                      placeholder="Leave empty if your room does not use one"
                      value={totpCode}
                      onChange={(event) =>
                        setTotpCode(event.target.value.replace(/[^0-9]/g, "").slice(0, 8))
                      }
                    />
                  </div>
                  <div className="field-row-stacked" style={{ width: "100%" }}>
                    <label htmlFor="room-key">Encryption Key (if the room uses one):</label>
                    <div style={{ display: "flex", alignItems: "center", gap: 4 }}>
                      <input
                        id="room-key"
                        type={showJoinKey ? "text" : "password"}
                        autoComplete="off"
                        data-lpignore="true"
                        data-1p-ignore="true"
                        data-bwignore="true"
                        value={joinKey}
                        onChange={(event) => setJoinKey(event.target.value)}
                      />
                      <button
                        type="button"
                        className="win-tool-btn"
                        style={{ padding: "2px 6px", minWidth: "auto" }}
                        aria-label={showJoinKey ? "Hide Encryption Key" : "Show Encryption Key"}
                        onClick={() => setShowJoinKey((v) => !v)}
                        tabIndex={-1}
                      >
                        {showJoinKey ? "🙈" : "👁"}
                      </button>
                    </div>
                  </div>
                  <p className="win-hint" style={{ marginTop: 0 }}>
                    Only encrypted rooms need a key — ask the room admin. Leave it blank for a plain
                    room, or to enter an unencrypted room without reading its older encrypted
                    history. The key is stored on this device only.
                  </p>

                  <div className="field-row">
                    <input
                      id="recover-admin"
                      type="checkbox"
                      checked={recovering}
                      onChange={(event) => {
                        setRecovering(event.target.checked);
                        setError(null);
                      }}
                    />
                    <label htmlFor="recover-admin">I&apos;m the admin, recovering access.</label>
                  </div>
                  {error ? (
                    <p role="alert" className="win-error">
                      {error}
                    </p>
                  ) : null}
                  <div className="win-dialog-actions">
                    <button type="submit" disabled={busy || !roomId.trim()}>
                      {busy ? "Connecting..." : "OK"}
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setJoinRoomName("");
                        setPassword("");
                        setRecoveryPhrase("");
                        setJoinKey("");
                        setTotpCode("");
                        setError(null);
                      }}
                    >
                      Cancel
                    </button>
                  </div>
                </form>
              ) : (
                <form onSubmit={handleCreate}>
                  <p style={{ marginTop: 0 }}>
                    Create a new room. Leave the password blank for an open room.
                  </p>
                  <div className="field-row-stacked" style={{ width: "100%" }}>
                    <label htmlFor="room-name">Room Name:</label>
                    <input
                      id="room-name"
                      type="text"
                      value={roomName}
                      autoComplete="off"
                      onChange={(event) => setRoomName(event.target.value)}
                      required
                    />
                    <p className="win-hint" style={{ margin: "2px 0 0" }}>
                      The Room ID is generated automatically from this name and shown after
                      creation.
                    </p>
                  </div>
                  <div className="field-row-stacked" style={{ width: "100%" }}>
                    <label htmlFor="new-room-password">Password (optional):</label>
                    <input
                      id="new-room-password"
                      type="password"
                      value={newPassword}
                      onChange={(event) => setNewPassword(event.target.value)}
                    />
                  </div>
                  <div className="field-row-stacked" style={{ width: "100%" }}>
                    <label htmlFor="new-room-recovery">
                      Admin Recovery Phrase (min. 8 characters):
                    </label>
                    <input
                      id="new-room-recovery"
                      type="text"
                      autoComplete="off"
                      value={newRecoveryPhrase}
                      onChange={(event) => setNewRecoveryPhrase(event.target.value)}
                      required
                    />
                  </div>
                  <div className="field-row">
                    <input
                      id="new-room-encryption"
                      type="checkbox"
                      checked={encryptionOn}
                      onChange={(event) => setEncryptionOn(event.target.checked)}
                    />
                    <label htmlFor="new-room-encryption">
                      Enable end-to-end encryption (recommended)
                    </label>
                  </div>
                  <p className="win-hint" style={{ marginTop: 0 }}>
                    This is not the room password. Save it somewhere safe — it&apos;s the only way
                    to regain admin control if you switch devices or clear browser data.
                  </p>
                  {error ? (
                    <p role="alert" className="win-error">
                      {error}
                    </p>
                  ) : null}
                  <div className="win-dialog-actions">
                    <button type="submit" disabled={busy || !roomName.trim()}>
                      {busy ? "Creating..." : "Create"}
                    </button>
                  </div>
                </form>
              )}

              {myRooms.length > 0 ? (
                <>
                  <p style={{ marginBottom: 4 }}>My Rooms:</p>
                  <ul
                    className="tree-view"
                    style={{ maxHeight: 120, overflowY: "auto", padding: 4 }}
                  >
                    {myRooms.map((room) => (
                      <li key={room.id} style={{ padding: "2px 4px" }}>
                        <button
                          type="button"
                          className="win-link"
                          onClick={() => openRoom(room.id)}
                        >
                          {room.name}
                          {room.unread ? ` [${room.unread} new]` : ""}
                        </button>
                      </li>
                    ))}
                  </ul>
                </>
              ) : null}
            </div>
          </div>
        </div>
        <div className="status-bar">
          <p className="status-bar-field">Dial-Up Networking</p>
          <p className="status-bar-field">Secure connection</p>
        </div>
      </div>
    </div>
  );
}
