import { useState } from "react";
import type { ChatMessage } from "@/types";
import type { KeyPackage } from "@/lib/keyDistribution";
import { formatTimestamp } from "@/lib/chat";
import { ToolbarIcon } from "@/components/ToolbarIcon";

interface AnnouncementCardProps {
  message: ChatMessage;
  text: string;
  keyPackage: KeyPackage | null;
  userId: string | null;
  isAdmin: boolean;
  onImport: (pkg: KeyPackage) => Promise<void>;
}

/**
 * A full-width system announcement card rendered inside the chat message feed.
 * Styled as a classic Windows 98 window: silver chrome, navy gradient title bar
 * with pixel-art megaphone icon, sunken white body panel with pixel-art key icon,
 * and a standard silver Win98 button for the import action.
 *
 * When a key package exists for the current user, shows an "Import New Key"
 * button that performs automatic ECIES decryption + local key storage.
 */
export function AnnouncementCard({
  message,
  text,
  keyPackage,
  isAdmin,
  onImport,
}: AnnouncementCardProps) {
  const [importing, setImporting] = useState(false);
  const [imported, setImported] = useState(keyPackage?.imported_at != null);
  const [error, setError] = useState<string | null>(null);

  const heading =
    message.announcement_data?.heading ?? "Encryption Key Updated";

  async function handleImport() {
    if (!keyPackage) return;
    setImporting(true);
    setError(null);
    try {
      await onImport(keyPackage);
      setImported(true);
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : "Import failed. Please try again.",
      );
    } finally {
      setImporting(false);
    }
  }

  return (
    <div className="win-announcement">
      <div className="win-announcement-header">
        <ToolbarIcon name="announce.svg" size={14} alt="Announcement" />
        <span className="win-announcement-label">Announcement</span>
        <span className="win-announcement-time">
          {formatTimestamp(message.created_at)}
        </span>
      </div>
      <div className="win-announcement-body">
        <div className="win-announcement-heading">{heading}</div>
        <p className="win-announcement-text">{text}</p>

        {keyPackage && !imported ? (
          <div className="win-announcement-action">
            <button
              type="button"
              className="default"
              disabled={importing}
              onClick={handleImport}
            >
              {importing ? "Importing..." : "Import New Key"}
            </button>
            {error ? (
              <p className="win-announcement-error">
                {error}{" "}
                <button
                  type="button"
                  className="win-link"
                  onClick={handleImport}
                  disabled={importing}
                >
                  Retry
                </button>
              </p>
            ) : null}
          </div>
        ) : null}

        {keyPackage && imported ? (
          <div className="win-announcement-action">
            <span className="win-imported-badge">New Encryption Key Imported</span>
          </div>
        ) : null}

        {!keyPackage && !isAdmin ? (
          <p className="win-announcement-note">
            This key was sent to selected members. If you need it, ask the room
            admin to distribute it to you.
          </p>
        ) : null}

        {!keyPackage && isAdmin ? (
          <p className="win-announcement-note">
            You distributed this key — you already have it.
          </p>
        ) : null}
      </div>
    </div>
  );
}
