/**
 * H14: Credits dialog — shows attributions for icons and the Windows 98 look.
 * The Pixel Icon Library credit (CC BY 4.0) must be visible in the app.
 */

interface CreditsDialogProps {
  onClose: () => void;
}

export function CreditsDialog({ onClose }: CreditsDialogProps) {
  return (
    <div className="win-overlay" role="dialog" aria-label="Credits">
      <div className="window win-dialog">
        <div className="title-bar">
          <div className="title-bar-text">Credits</div>
          <div className="title-bar-controls">
            <button aria-label="Close" type="button" onClick={onClose} />
          </div>
        </div>
        <div className="window-body">
          <p style={{ marginTop: 0 }}>
            Icons from{" "}
            <a href="https://pixeliconlibrary.com/" target="_blank" rel="noopener noreferrer">
              Pixel Icon Library
            </a>{" "}
            by HackerNoon.
            <br />
            Licence: CC BY 4.0.
          </p>
          <p>
            Windows 98 look:{" "}
            <a href="https://github.com/jdan/98.css" target="_blank" rel="noopener noreferrer">
              98.css
            </a>{" "}
            by Jordan Scales (MIT licence).
          </p>
          <div className="win-dialog-actions">
            <button type="button" className="default" onClick={onClose}>
              OK
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
