interface MediaPreviewModalProps {
  url: string;
  fileName?: string | null;
  onClose: () => void;
}

export function MediaPreviewModal({ url, fileName, onClose }: MediaPreviewModalProps) {
  return (
    <div className="win-overlay" role="dialog" aria-label="Image preview">
      <div className="window win-preview">
        <div className="title-bar">
          <div className="title-bar-text">{fileName || "Image Preview"}</div>
          <div className="title-bar-controls">
            <button aria-label="Close" type="button" onClick={onClose} />
          </div>
        </div>
        <div className="window-body win-preview-body">
          <img src={url} alt={fileName || "Shared image, full size"} decoding="async" />
        </div>
        <div className="status-bar">
          <p className="status-bar-field">Press Close to return to chat</p>
        </div>
      </div>
    </div>
  );
}
