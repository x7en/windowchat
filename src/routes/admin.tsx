import { createFileRoute, useRouter } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { useCallback, useEffect, useState } from "react";

import { ConfirmDialog } from "@/components/ConfirmDialog";
import {
  getAdminStats,
  lockAdmin,
  purgeAll,
  purgeByAge,
  purgeOrphans,
  purgeRoom,
  purgeRoomMessages,
  unlockAdmin,
  type AdminStats,
} from "@/lib/admin.functions";

export const Route = createFileRoute("/admin")({
  head: () => ({
    meta: [
      { title: "WindowChat Owner Console" },
      { name: "description", content: "Private owner console for WindowChat room and storage maintenance." },
      { name: "robots", content: "noindex, nofollow" },
      { property: "og:title", content: "WindowChat Owner Console" },
      { property: "og:description", content: "Private owner console for WindowChat maintenance." },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary" },
    ],
  }),
  component: AdminPage,
});

function formatBytes(bytes: number) {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

function formatDate(value: string | null) {
  if (!value) return "—";
  return new Date(value).toLocaleString();
}

type PendingAction =
  | { kind: "room"; roomId: string }
  | { kind: "messages"; roomId: string }
  | { kind: "orphans" }
  | { kind: "age"; days: number }
  | { kind: "all" };

function AdminPage() {
  const router = useRouter();
  const unlock = useServerFn(unlockAdmin);
  const lock = useServerFn(lockAdmin);
  const stats = useServerFn(getAdminStats);
  const dropRoom = useServerFn(purgeRoom);
  const dropMessages = useServerFn(purgeRoomMessages);
  const dropOrphans = useServerFn(purgeOrphans);
  const dropByAge = useServerFn(purgeByAge);
  const dropAll = useServerFn(purgeAll);

  const [passcode, setPasscode] = useState("");
  const [unlocked, setUnlocked] = useState(false);
  const [data, setData] = useState<AdminStats | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [days, setDays] = useState(30);
  const [pending, setPending] = useState<PendingAction | null>(null);

  const refresh = useCallback(async () => {
    setBusy(true);
    try {
      const result = await stats();
      setData(result);
      setUnlocked(true);
      setError(null);
    } catch {
      setUnlocked(false);
      setData(null);
    } finally {
      setBusy(false);
    }
  }, [stats]);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  async function handleUnlock(event: React.FormEvent) {
    event.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const result = await unlock({ data: { passcode } });
      if (!result.ok) {
        setError("Incorrect passcode.");
        return;
      }
      setPasscode("");
      await refresh();
    } catch {
      setError("Something went wrong. Try again.");
    } finally {
      setBusy(false);
    }
  }

  async function runPending() {
    if (!pending) return;
    const action = pending;
    setPending(null);
    setBusy(true);
    setNotice(null);
    try {
      if (action.kind === "room") {
        await dropRoom({ data: { roomId: action.roomId } });
        setNotice(`Deleted room ${action.roomId}.`);
      } else if (action.kind === "messages") {
        const res = await dropMessages({ data: { roomId: action.roomId } });
        setNotice(`Cleared ${res.messages} messages from ${action.roomId}.`);
      } else if (action.kind === "orphans") {
        const res = await dropOrphans();
        setNotice(`Removed ${res.rooms} empty rooms and ${res.users} unused anonymous identities.`);
      } else if (action.kind === "age") {
        const res = await dropByAge({ data: { days: action.days } });
        setNotice(`Deleted ${res.deleted} messages older than ${action.days} days.`);
      } else {
        const res = await dropAll();
        setNotice(`Deleted all data: ${res.rooms} rooms.`);
      }
      await refresh();
    } catch {
      setError("The cleanup failed. Try again.");
    } finally {
      setBusy(false);
    }
  }

  if (!unlocked) {
    return (
      <main className="desktop-main">
        <h1 className="sr-only">WindowChat owner console</h1>
        <div className="desktop">
          <div className="window win-dialog">
            <div className="title-bar">
              <div className="title-bar-text">Owner Console — Sign On</div>
              <div className="title-bar-controls">
                <button aria-label="Close" type="button" disabled />
              </div>
            </div>
            <div className="window-body">
              <form onSubmit={handleUnlock}>
                <p style={{ marginTop: 0 }}>Enter the owner passcode to open the console.</p>
                <div className="field-row-stacked" style={{ width: "100%" }}>
                  <label htmlFor="owner-passcode">Passcode:</label>
                  <input
                    id="owner-passcode"
                    type="password"
                    value={passcode}
                    onChange={(event) => setPasscode(event.target.value)}
                    required
                  />
                </div>
                {error ? (
                  <p role="alert" className="win-error">
                    {error}
                  </p>
                ) : null}
                <div className="win-dialog-actions">
                  <button type="submit" disabled={busy || !passcode}>
                    {busy ? "Checking..." : "Sign On"}
                  </button>
                  <button type="button" onClick={() => router.navigate({ to: "/" })}>
                    Back to Chat
                  </button>
                </div>
              </form>
            </div>
            <div className="status-bar">
              <p className="status-bar-field">Owner access only</p>
            </div>
          </div>
        </div>
      </main>
    );
  }

  return (
    <main className="desktop-main">
      <h1 className="sr-only">WindowChat owner console</h1>
      <div className="desktop">
        <div className="window" style={{ width: "min(900px, 96vw)" }}>
          <div className="title-bar">
            <div className="title-bar-text">WindowChat Owner Console</div>
            <div className="title-bar-controls">
              <button aria-label="Close" type="button" onClick={() => router.navigate({ to: "/" })} />
            </div>
          </div>
          <div className="window-body">
            <div className="win-dialog-actions" style={{ justifyContent: "flex-start" }}>
              <button type="button" onClick={() => void refresh()} disabled={busy}>
                Refresh
              </button>
              <button
                type="button"
                onClick={async () => {
                  await lock();
                  setUnlocked(false);
                  setData(null);
                }}
              >
                Lock Console
              </button>
              <button type="button" onClick={() => router.navigate({ to: "/" })}>
                Back to Chat
              </button>
            </div>

            {notice ? <p className="win-hint">{notice}</p> : null}
            {error ? (
              <p role="alert" className="win-error">
                {error}
              </p>
            ) : null}

            <fieldset>
              <legend>Overview</legend>
              <p style={{ margin: 0 }}>
                Rooms: <strong>{data?.totals.rooms ?? 0}</strong> · Messages:{" "}
                <strong>{data?.totals.messages ?? 0}</strong> · Memberships:{" "}
                <strong>{data?.totals.members ?? 0}</strong>
              </p>
              <p style={{ margin: 0 }}>
                Identities: <strong>{data?.totals.users ?? 0}</strong> (anonymous:{" "}
                {data?.totals.anonUsers ?? 0}) · Media stored:{" "}
                <strong>{formatBytes(data?.totals.mediaBytes ?? 0)}</strong>
              </p>
            </fieldset>

            <fieldset>
              <legend>Rooms</legend>
              <div className="sunken-panel" style={{ maxHeight: 320, overflow: "auto" }}>
                <table className="interactive" style={{ width: "100%" }}>
                  <thead>
                    <tr>
                      <th>Room</th>
                      <th>Created</th>
                      <th>Last message</th>
                      <th>Msgs</th>
                      <th>Members</th>
                      <th>Media</th>
                      <th>Actions</th>
                    </tr>
                  </thead>
                  <tbody>
                    {(data?.rooms ?? []).map((room) => (
                      <tr key={room.id}>
                        <td>
                          {room.name}
                          <br />
                          <small>{room.id}</small>
                        </td>
                        <td>{formatDate(room.created_at)}</td>
                        <td>{formatDate(room.lastActivity)}</td>
                        <td>{room.messages}</td>
                        <td>{room.members}</td>
                        <td>{formatBytes(room.mediaBytes)}</td>
                        <td>
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() => setPending({ kind: "messages", roomId: room.id })}
                          >
                            Clear
                          </button>{" "}
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() => setPending({ kind: "room", roomId: room.id })}
                          >
                            Delete
                          </button>
                        </td>
                      </tr>
                    ))}
                    {(data?.rooms ?? []).length === 0 ? (
                      <tr>
                        <td colSpan={7}>No rooms yet.</td>
                      </tr>
                    ) : null}
                  </tbody>
                </table>
              </div>
            </fieldset>

            <fieldset>
              <legend>Maintenance</legend>
              <div className="field-row">
                <label htmlFor="purge-days">Delete messages older than</label>
                <input
                  id="purge-days"
                  type="number"
                  min={1}
                  max={3650}
                  value={days}
                  style={{ width: 80 }}
                  onChange={(event) => setDays(Number(event.target.value) || 1)}
                />
                <label htmlFor="purge-days">days</label>
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => setPending({ kind: "age", days })}
                >
                  Run
                </button>
              </div>
              <div className="win-dialog-actions" style={{ justifyContent: "flex-start" }}>
                <button type="button" disabled={busy} onClick={() => setPending({ kind: "orphans" })}>
                  Purge Empty Rooms &amp; Unused Identities
                </button>
                <button type="button" disabled={busy} onClick={() => setPending({ kind: "all" })}>
                  Delete Everything
                </button>
              </div>
              <p className="win-hint">
                Cleanup is manual only — nothing is deleted automatically. Media files are removed
                from storage before the database rows.
              </p>
            </fieldset>
          </div>
          <div className="status-bar">
            <p className="status-bar-field">{busy ? "Working..." : "Ready"}</p>
            <p className="status-bar-field">Owner access</p>
          </div>
        </div>
      </div>

      {pending ? (
        <ConfirmDialog
          title="Confirm cleanup"
          confirmLabel="Delete"
          message={
            pending.kind === "all"
              ? "Delete ALL rooms, messages and media? This cannot be undone."
              : pending.kind === "orphans"
                ? "Delete every room with no messages and every anonymous identity that belongs to no remaining room?"
                : pending.kind === "age"
                  ? `Delete every message older than ${pending.days} days?`
                  : pending.kind === "messages"
                    ? `Clear all messages and media in ${pending.roomId}?`
                    : `Delete room ${pending.roomId} with all its messages and media?`
          }
          onConfirm={() => void runPending()}
          onCancel={() => setPending(null)}
        />
      ) : null}
    </main>
  );
}
