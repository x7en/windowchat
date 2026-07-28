interface WarningDialogProps {
  title?: string;
  message: string;
  onClose: () => void;
}

export function WarningDialog({ title = "Warning", message, onClose }: WarningDialogProps) {
  return (
    <div className="win-overlay" role="alertdialog" aria-label={title}>
      <div className="window win-dialog">
        <div className="title-bar">
          <div className="title-bar-text">{title}</div>
          <div className="title-bar-controls">
            <button aria-label="Close" type="button" onClick={onClose} />
          </div>
        </div>
        <div className="window-body">
          <p style={{ marginTop: 0 }}>{message}</p>
          <div className="win-dialog-actions">
            <button type="button" onClick={onClose}>
              OK
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
