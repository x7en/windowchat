import { useState, type FormEvent } from "react";

interface ScreenNameDialogProps {
  onSubmit: (name: string) => void;
}

export function ScreenNameDialog({ onSubmit }: ScreenNameDialogProps) {
  const [name, setName] = useState("");
  const [error, setError] = useState<string | null>(null);

  function handleSubmit(event: FormEvent) {
    event.preventDefault();
    const trimmed = name.trim();
    if (trimmed.length < 2) {
      setError("Please pick a handle with at least 2 characters.");
      return;
    }
    onSubmit(trimmed.slice(0, 24));
  }

  return (
    <div className="desktop">
      <div className="window win-dialog">
        <div className="title-bar">
          <div className="title-bar-text">Choose Screen Name</div>
          <div className="title-bar-controls">
            <button aria-label="Close" type="button" disabled />
          </div>
        </div>
        <div className="window-body">
          <p style={{ marginTop: 0 }}>What should the room call you?</p>
          <form onSubmit={handleSubmit}>
            <div className="field-row-stacked" style={{ width: "100%" }}>
              <label htmlFor="screen-name">Screen name:</label>
              <input
                id="screen-name"
                type="text"
                value={name}
                maxLength={24}
                autoComplete="off"
                placeholder="hex"
                onChange={(event) => setName(event.target.value)}
              />
            </div>
            {error ? (
              <p role="alert" className="win-error">
                {error}
              </p>
            ) : null}
            <div className="win-dialog-actions">
              <button type="submit">Enter Chat</button>
            </div>
          </form>
        </div>
      </div>
    </div>
  );
}
