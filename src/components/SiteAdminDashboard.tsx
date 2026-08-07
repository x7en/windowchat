import { useCallback, useEffect, useState } from "react";

import { ConfirmDialog } from "@/components/ConfirmDialog";
import { WarningDialog } from "@/components/WarningDialog";
import {
  siteAdminRemoveRoom,
  siteAdminRooms,
  type SiteAdminRoomRow,
} from "@/lib/roomAdmin.functions";

interface SiteAdminDashboardProps {
  roomName: string;
  onSignOut: () => void;
}

function formatWhen(value: string | null): string {
  if (!value) return "never";
  return new Date(value).toLocaleString(undefined, {
    year: "2-digit",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
  });
}

export function SiteAdminDashboard({ roomName, onSignOut }: SiteAdminDashboardProps) {
  const [rows, setRows] = useState<SiteAdminRoomRow[]>([]);
  const [busy, setBusy] = useState(true);
  const [pending, setPending] = useState<SiteAdminRoomRow | null>(null);
  const [warning, setWarning] = useState<string | null>(null);

  const load = useCallback(async () => {
    setBusy(true);
    try {
      setRows(await siteAdminRooms());
    } catch (err) {
      console.error("[SiteAdminDashboard] load failed:", err);
      setWarning(err instanceof Error ? err.message : "The room list could not be loaded.");
    } finally {
      setBusy(false);
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  async function handleDelete(room: SiteAdminRoomRow) {
    setPending(null);
    try {
      await siteAdminRemoveRoom({ data: { roomId: room.roomId } });
      await load();
    } catch (err) {
      console.error("[SiteAdminDashboard] delete failed:", err);
      setWarning(err instanceof Error ? err.message : "That room could not be deleted.");
    }
  }

  return (
    <div className="window win-chat">
      <div className="title-bar">
        <div className="title-bar-text">Site Administration — {roomName}</div>
        <div className="title-bar-controls">
          <button aria-label="Close" type="button" onClick={onSignOut} />
        </div>
      </div>
      <div className="window-body">
        <div className="field-row" style={{ justifyContent: "space-between" }}>
          <p style={{ margin: 0 }}>
            {busy ? "Loading rooms..." : `${rows.length} room(s) — stalest first`}
          </p>
          <div>
            <button type="button" onClick={load} disabled={busy}>
              Refresh
            </button>{" "}
            <button type="button" onClick={onSignOut}>
              Log Off
            </button>
          </div>
        </div>

        <div className="sunken-panel" style={{ maxHeight: 360, overflow: "auto" }}>
          <table className="interactive" style={{ width: "100%" }}>
            <thead>
              <tr>
                <th>Room</th>
                <th>Members</th>
                <th>Messages</th>
                <th>Last activity</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {rows.map((row) => (
                <tr key={row.roomId}>
                  <td>{row.roomName}</td>
                  <td>{row.members}</td>
                  <td>{row.messages}</td>
                  <td>{formatWhen(row.lastActivity)}</td>
                  <td>
                    <button type="button" onClick={() => setPending(row)}>
                      Delete
                    </button>
                  </td>
                </tr>
              ))}
              {!busy && rows.length === 0 ? (
                <tr>
                  <td colSpan={5}>No rooms yet.</td>
                </tr>
              ) : null}
            </tbody>
          </table>
        </div>
        <p className="win-hint">
          Message contents are end-to-end encrypted and never shown here — counts and timestamps
          only.
        </p>
      </div>
      <div className="status-bar">
        <p className="status-bar-field">Owner console</p>
        <p className="status-bar-field">Metadata only</p>
      </div>

      {pending ? (
        <ConfirmDialog
          title="Delete Room"
          message={`Delete "${pending.roomName}" and all of its messages and files?`}
          confirmLabel="Delete"
          onConfirm={() => handleDelete(pending)}
          onCancel={() => setPending(null)}
        />
      ) : null}
      {warning ? <WarningDialog message={warning} onClose={() => setWarning(null)} /> : null}
    </div>
  );
}
