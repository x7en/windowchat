import type { ReactNode } from "react";

interface ConfirmDialogProps {
  title?: string;
  message: string;
  confirmLabel?: string;
  onConfirm: () => void;
  onCancel: () => void;
  /** "confirm" (default) shows Confirm + Cancel. "warning" shows OK only. */
  variant?: "confirm" | "warning";
  children?: ReactNode;
}

export function ConfirmDialog({
  title = "Confirm",
  message,
  confirmLabel = "OK",
  onConfirm,
  onCancel,
  variant = "confirm",
  children,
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
          {children}
          <div className="win-dialog-actions">
            <button type="button" onClick={onConfirm}>
              {variant === "warning" ? "OK" : confirmLabel}
            </button>
            {variant === "confirm" ? (
              <button type="button" onClick={onCancel}>
                Cancel
              </button>
            ) : null}
          </div>
        </div>
      </div>
    </div>
  );
}
