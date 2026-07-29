interface ConfirmDialogProps {
  title?: string;
  message: string;
  confirmLabel?: string;
  onConfirm: () => void;
  onCancel: () => void;
}

export function ConfirmDialog({
  title = "Confirm",
  message,
  confirmLabel = "OK",
  onConfirm,
  onCancel,
}: ConfirmDialogProps) {
  return (
    <div className="win-overlay" role="alertdialog" aria-label={title}>
      <div className="window win-dialog">
        <div className="title-bar">
          <div className="title-bar-text">{title}</div>
          <div className="title-bar-controls">
            <button aria-label="Close" type="button" onClick={onCancel} />
          </div>
        </div>
        <div className="window-body">
          <p style={{ marginTop: 0 }}>{message}</p>
          <div className="win-dialog-actions">
            <button type="button" onClick={onConfirm}>
              {confirmLabel}
            </button>
            <button type="button" onClick={onCancel}>
              Cancel
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
