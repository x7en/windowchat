// Invite dialogs — password prompt + generated invite text with copy.
// Extracted from ChatRoom.tsx (B-4: split by panel).

import { ConfirmDialog } from "@/components/ConfirmDialog";

interface InvitePasswordDialogProps {
  invitePwDraft: string;
  onPwChange: (value: string) => void;
  onGenerate: () => void;
  onClose: () => void;
}

export function InvitePasswordDialog({
  invitePwDraft,
  onPwChange,
  onGenerate,
  onClose,
}: InvitePasswordDialogProps) {
  return (
    <ConfirmDialog
      title="Create Invite"
      message="Enter the room password to include in the invite. Leave it blank if the room has no password."
      confirmLabel="Generate"
      onConfirm={onGenerate}
      onCancel={onClose}
    >
      <div className="field-row-stacked" style={{ width: "100%" }}>
        <label htmlFor="invite-password">Room password:</label>
        <input
          id="invite-password"
          type="text"
          autoComplete="off"
          value={invitePwDraft}
          onChange={(event) => onPwChange(event.target.value)}
        />
      </div>
    </ConfirmDialog>
  );
}

interface InviteTextDialogProps {
  inviteText: string;
  inviteCopied: boolean;
  onCopy: () => void;
  onClose: () => void;
}

export function InviteTextDialog({
  inviteText,
  inviteCopied,
  onCopy,
  onClose,
}: InviteTextDialogProps) {
  return (
    <ConfirmDialog
      title="Invite — Copy and Share"
      message="Anyone who pastes this into the Join box can enter the room and read its history."
      confirmLabel={inviteCopied ? "Copied!" : "Copy"}
      onConfirm={onCopy}
      onCancel={onClose}
    >
      <div className="sunken-panel" style={{ padding: 8, marginTop: 8, wordBreak: "break-all" }}>
        <pre style={{ margin: 0, whiteSpace: "pre-wrap", fontFamily: "inherit", fontSize: 14 }}>
          {inviteText}
        </pre>
      </div>
      <p className="win-hint" style={{ marginTop: 8 }}>
        Share this through a secure channel. It contains the password and encryption key — anyone
        who has it can read every message in this room.
      </p>
    </ConfirmDialog>
  );
}
