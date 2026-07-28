import { useState, type FormEvent } from "react";

import { loginToRoom } from "@/lib/room-auth.functions";

interface LoginModalProps {
  onSuccess: (roomId: string) => void;
}

export function LoginModal({ onSuccess }: LoginModalProps) {
  const [roomId, setRoomId] = useState("default-room");
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function handleSubmit(event: FormEvent) {
    event.preventDefault();
    setError(null);
    setBusy(true);
    try {
      const result = await loginToRoom({ data: { roomId: roomId.trim(), password } });
      if (result.ok) {
        onSuccess(result.roomId);
      } else {
        setError(result.error);
      }
    } catch {
      setError("Something went wrong. Please try again.");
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
          <p style={{ marginTop: 0 }}>Type your room name and password to join the chatroom.</p>
          <form onSubmit={handleSubmit}>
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
                required
              />
            </div>
            {error ? (
              <p role="alert" className="win-error">
                {error}
              </p>
            ) : null}
            <div className="win-dialog-actions">
              <button type="submit" disabled={busy}>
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
        </div>
        <div className="status-bar">
          <p className="status-bar-field">Dial-Up Networking</p>
          <p className="status-bar-field">Secure connection</p>
        </div>
      </div>
    </div>
  );
}
