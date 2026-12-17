import { useState } from "react";

interface EmojiPickerProps {
  onPick: (emoji: string) => void;
  onClose: () => void;
}

// Curated set of common emojis organized by category. These are standard
// Unicode characters — they work with encryption, Realtime, storage, and
// render using whatever emoji font the device has installed.
const CATEGORIES: Array<{ label: string; emojis: string[] }> = [
  {
    label: "Faces",
    emojis: [
      "😀", "😃", "😄", "😁", "😆", "😅", "😂", "🙂",
      "😉", "😊", "😍", "😎", "🤔", "😴", "😢", "😡",
      "🥳", "😬", "😇", "🤣", "😱", "😏", "😢", "😭",
    ],
  },
  {
    label: "Gestures",
    emojis: [
      "👍", "👎", "👌", "✌️", "🤞", "🤙", "👋", "🤚",
      "✋", "🙏", "💪", "👏", "🤝", "🤲", "🫶", "🤜",
    ],
  },
  {
    label: "Hearts",
    emojis: [
      "❤️", "🧡", "💛", "💚", "💙", "💜", "🖤", "💔",
      "💕", "💖", "💯", "🔥", "✨", "⭐", "🌟", "💫",
    ],
  },
  {
    label: "Party",
    emojis: [
      "🎉", "🎁", "🎈", "🎊", "🎂", "🍰", "🍕", "☕",
      "🍺", "🍷", "🎵", "🎮", "📱", "💻", "📷", "📧",
    ],
  },
  {
    label: "Symbols",
    emojis: [
      "✅", "❌", "⚠️", "ℹ️", "❓", "❗", "🔒", "🔑",
      "🏠", "♻️", "➡️", "⬅️", "⬆️", "⬇️", "🔔", "📌",
    ],
  },
];

/**
 * A Windows 98 styled emoji palette. Opens as a small window with tabbed
 * categories. Clicking an emoji calls onPick and closes the picker.
 */
export function EmojiPicker({ onPick, onClose }: EmojiPickerProps) {
  const [activeTab, setActiveTab] = useState(0);

  return (
    <div className="win-overlay" role="dialog" aria-label="Emoji picker" style={{ alignItems: "flex-end", justifyContent: "flex-end", padding: "12px" }}>
      <div className="window win-emoji-picker">
        <div className="title-bar">
          <div className="title-bar-text">Emoji</div>
          <div className="title-bar-controls">
            <button aria-label="Close" type="button" onClick={onClose} />
          </div>
        </div>
        <div className="window-body" style={{ padding: 4 }}>
          {/* Tab strip */}
          <menu role="tablist" className="win-emoji-tabs" style={{ margin: "0 0 4px 0", padding: "0 0 0 2px" }}>
            {CATEGORIES.map((cat, i) => (
              <li
                key={cat.label}
                role="tab"
                aria-selected={activeTab === i}
                style={{
                  cursor: "pointer",
                  zIndex: activeTab === i ? 8 : 1,
                  marginTop: activeTab === i ? -2 : 0,
                  marginBottom: -2,
                  paddingBottom: activeTab === i ? 2 : 0,
                  position: "relative",
                  marginLeft: i === 0 ? -3 : -3,
                }}
                onClick={() => setActiveTab(i)}
              >
                <a style={{ margin: "3px 6px", display: "block" }}>{cat.label}</a>
              </li>
            ))}
          </menu>

          {/* Emoji grid */}
          <div className="sunken-panel win-emoji-grid">
            {CATEGORIES[activeTab].emojis.map((emoji, i) => (
              <button
                key={`${emoji}-${i}`}
                type="button"
                className="win-emoji-cell"
                onClick={() => {
                  onPick(emoji);
                  onClose();
                }}
              >
                {emoji}
              </button>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}
