// Room Management table — lists all rooms with delete action.
// Extracted from PolarisDashboard.tsx (B-4: split by panel).

import { TrashIcon } from "@/components/PolarisIcons";
import { formatWhen } from "./shared";
import type { SiteAdminRoomRow } from "@/lib/roomAdmin.functions";

interface RoomsTableProps {
  rows: SiteAdminRoomRow[];
  busy: boolean;
  onPendingRoom: (row: SiteAdminRoomRow) => void;
}

export function RoomsTable({ rows, busy, onPendingRoom }: RoomsTableProps) {
  return (
    <>
      <div className="polaris-subheading" style={{ marginBottom: 4 }}>
        Room Management
      </div>
      <div className="sunken-panel polaris-rooms-panel">
        <table>
          <thead>
            <tr>
              <th>Room</th>
              <th>Room ID</th>
              <th>Members</th>
              <th>Messages</th>
              <th>Last Activity</th>
              <th style={{ width: 1 }} />
            </tr>
          </thead>
          <tbody>
            {rows.map((row) => (
              <tr key={row.roomId}>
                <td>{row.roomName}</td>
                <td>
                  <span className="polaris-room-code">{row.roomCode}</span>
                </td>
                <td style={{ textAlign: "center" }}>{row.members}</td>
                <td style={{ textAlign: "center" }}>{row.messages}</td>
                <td style={{ whiteSpace: "nowrap" }}>{formatWhen(row.lastActivity)}</td>
                <td className="polaris-delete-btn">
                  <button
                    type="button"
                    className="polaris-btn polaris-delete-action"
                    onClick={() => onPendingRoom(row)}
                  >
                    <TrashIcon size={12} /> Delete
                  </button>
                </td>
              </tr>
            ))}
            {!busy && rows.length === 0 ? (
              <tr className="polaris-empty-row">
                <td colSpan={6}>No rooms yet.</td>
              </tr>
            ) : null}
          </tbody>
        </table>
      </div>
    </>
  );
}
