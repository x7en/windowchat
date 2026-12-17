import { useMemo, useState } from "react";
import { MSN_CATEGORIES, msnImageUrl } from "@/lib/msnEmoticons";
import { msnToken } from "@/lib/chat";

interface EmojiPickerProps {
  onPick: (token: string) => void;
  onClose: () => void;
}

// Standard Unicode emojis organized by category — stored as plain Unicode text.
const UNICODE_CATEGORIES: Array<{ label: string; emojis: string[] }> = [
  {
    label: "Faces",
    emojis: [
      "😀", "😃", "😄", "😁", "😆", "😅", "😂", "🙂",
      "😉", "😊", "😍", "😎", "🤔", "😴", "😢", "😡",
    ],
  },
  {
    label: "Gestures",
    emojis: [
      "👍", "👎", "👌", "✌️", "🤞", "👋", "🙏", "💪",
      "👏", "🤝", "❤️", "🔥", "✨", "🎉", "✅", "❌",
    ],
  },
];

// MSN emoticons paginated within the selected category.
const MSN_PAGE_SIZE = 60;

type TabId = "msn" | "unicode-faces" | "unicode-gestures";

interface TabDef {
  id: TabId;
  label: string;
}

const TABS: TabDef[] = [
  { id: "msn", label: "MSN" },
  { id: "unicode-faces", label: "Faces" },
  { id: "unicode-gestures", label: "Gestures" },
];

/**
 * A Windows 98 styled emoji/emoticon palette. The MSN tab shows classic MSN
 * Messenger emoticons (animated GIFs) that insert as :msnN: tokens and render
 * inline in chat messages. The MSN tab has a scrollable category sidebar with
 * 46 collections and per-category pagination. The Unicode tabs insert standard
 * emoji characters.
 */
export function EmojiPicker({ onPick, onClose }: EmojiPickerProps) {
  const [activeTab, setActiveTab] = useState<TabId>("msn");
  const [catIndex, setCatIndex] = useState(0);
  const [msnPage, setMsnPage] = useState(0);

  const activeTabIndex = TABS.findIndex((t) => t.id === activeTab);
  const activeCat = MSN_CATEGORIES[catIndex];
  const msnPages = Math.ceil(activeCat.emoticons.length / MSN_PAGE_SIZE);

  const visibleEmoticons = useMemo(
    () =>
      activeCat.emoticons.slice(
        msnPage * MSN_PAGE_SIZE,
        (msnPage + 1) * MSN_PAGE_SIZE,
      ),
    [activeCat, msnPage],
  );

  function selectCategory(index: number) {
    setCatIndex(index);
    setMsnPage(0);
  }

  return (
    <div
      className="win-overlay"
      role="dialog"
      aria-label="Emoji picker"
      style={{ alignItems: "flex-end", justifyContent: "flex-end", padding: "12px" }}
    >
      <div className="window win-emoji-picker">
        <div className="title-bar">
          <div className="title-bar-text">Emoticons</div>
          <div className="title-bar-controls">
            <button aria-label="Close" type="button" onClick={onClose} />
          </div>
        </div>
        <div className="window-body" style={{ padding: 4 }}>
          {/* Tab strip */}
          <menu role="tablist" className="win-emoji-tabs" style={{ margin: "0 0 4px 0", padding: "0 0 0 2px" }}>
            {TABS.map((tab, i) => (
              <li
                key={tab.id}
                role="tab"
                aria-selected={activeTabIndex === i}
                style={{
                  cursor: "pointer",
                  zIndex: activeTabIndex === i ? 8 : 1,
                  marginTop: activeTabIndex === i ? -2 : 0,
                  marginBottom: -2,
                  paddingBottom: activeTabIndex === i ? 2 : 0,
                  position: "relative",
                  marginLeft: -3,
                }}
                onClick={() => setActiveTab(tab.id)}
              >
                <a style={{ margin: "3px 6px", display: "block" }}>{tab.label}</a>
              </li>
            ))}
          </menu>

          {/* Content */}
          {activeTab === "msn" ? (
            <div className="win-msn-browser">
              {/* Category sidebar */}
              <div className="sunken-panel win-msn-cats">
                {MSN_CATEGORIES.map((cat, i) => (
                  <button
                    key={cat.slug}
                    type="button"
                    className={`win-msn-cat-btn${i === catIndex ? " active" : ""}`}
                    onClick={() => selectCategory(i)}
                  >
                    {cat.name}
                    <span className="win-msn-cat-count">{cat.emoticons.length}</span>
                  </button>
                ))}
              </div>

              {/* Emoticon grid */}
              <div className="win-msn-pane">
                <div className="sunken-panel win-emoji-grid win-msn-grid">
                  {visibleEmoticons.map((emoticon) => (
                    <button
                      key={emoticon.id}
                      type="button"
                      className="win-emoji-cell win-msn-cell"
                      title={`:${emoticon.id}:`}
                      onClick={() => {
                        onPick(msnToken(emoticon.id));
                        onClose();
                      }}
                    >
                      <img
                        src={msnImageUrl(emoticon.id) ?? ""}
                        alt=""
                        loading="lazy"
                      />
                    </button>
                  ))}
                </div>
                {msnPages > 1 ? (
                  <div className="win-emoji-pager">
                    <button
                      type="button"
                      disabled={msnPage === 0}
                      onClick={() => setMsnPage((p) => Math.max(0, p - 1))}
                    >
                      &lt; Prev
                    </button>
                    <span className="win-hint">
                      {msnPage + 1} / {msnPages}
                    </span>
                    <button
                      type="button"
                      disabled={msnPage >= msnPages - 1}
                      onClick={() => setMsnPage((p) => Math.min(msnPages - 1, p + 1))}
                    >
                      Next &gt;
                    </button>
                  </div>
                ) : null}
              </div>
            </div>
          ) : (
            <div className="sunken-panel win-emoji-grid">
              {UNICODE_CATEGORIES[activeTab === "unicode-faces" ? 0 : 1].emojis.map(
                (emoji, i) => (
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
                ),
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
