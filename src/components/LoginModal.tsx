import { useEffect, useState, type FormEvent } from "react";

import { createRoom, joinRoom, listMyRooms } from "@/lib/rooms";
import type { RoomSummary } from "@/types";

interface LoginModalProps {
  onSuccess: (roomId: string) => void;
}

export function LoginModal({ onSuccess }: LoginModalProps) {
  const [mode, setMode] = useState<"join" | "create">("join");
  const [roomId, setRoomId] = useState("");
  const [password, setPassword] = useState("");
  const [roomName, setRoomName] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [myRooms, setMyRooms] = useState<RoomSummary[]>([]);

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

  async function handleJoin(event: FormEvent) {
    event.preventDefault();
    setError(null);
    setBusy(true);
    try {
      const ok = await joinRoom(roomId.trim(), password);
      if (ok) {
        onSuccess(roomId.trim());
      } else {
        setError("Room not found, or the password is incorrect.");
      }
    } catch {
      setError("Something went wrong. Please try again.");
    } finally {
      setBusy(false);
    }
  }

  async function handleCreate(event: FormEvent) {
    event.preventDefault();
    setError(null);
    setBusy(true);
    try {
      const id = await createRoom(roomName.trim(), newPassword);
      onSuccess(id);
    } catch {
      setError("The room could not be created. Try another name.");
    } finally {
      setBusy(false);
    }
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
              <a href="#join" onClick={(e) => { e.preventDefault(); setMode("join"); setError(null); }}>
                Join Room
              </a>
            </li>
            <li role="tab" aria-selected={mode === "create"}>
              <a href="#create" onClick={(e) => { e.preventDefault(); setMode("create"); setError(null); }}>
                Create Room
              </a>
            </li>
          </menu>

          <div className="window" role="tabpanel">
            <div className="window-body">
              {mode === "join" ? (
                <form onSubmit={handleJoin}>
                  <p style={{ marginTop: 0 }}>Type a room ID and password to join the chatroom.</p>
                  <div className="field-row-stacked" style={{ width: "100%" }}>
                    <label htmlFor="room-id">Room ID:</label>
                    <input
                      id="room-id"
                      type="text"
                      value={roomId}
                      autoComplete="off"
                      onChange={(event) => setRoomId(event.target.value)}
                      required
                    />
                  </div>
                  <div className="field-row-stacked" style={{ width: "100%" }}>
                    <label htmlFor="room-password">Password:</label>
                    <input
                      id="room-password"
                      type="password"
                      value={password}
                      onChange={(event) => setPassword(event.target.value)}
                    />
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
                        setPassword("");
                        setError(null);
                      }}
                    >
                      Cancel
                    </button>
                  </div>
                </form>
              ) : (
                <form onSubmit={handleCreate}>
                  <p style={{ marginTop: 0 }}>Name your room. Leave the password blank for an open room.</p>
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
                  <ul className="tree-view" style={{ maxHeight: 120, overflowY: "auto" }}>
                    {myRooms.map((room) => (
                      <li key={room.id}>
                        <button type="button" className="win-link" onClick={() => onSuccess(room.id)}>
                          {room.name} ({room.id})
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
