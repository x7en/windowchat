import { useMemo, useState } from "react";
import { MSN_CATEGORIES, MSN_GROUPS, MSN_EMOTICON_COUNT, msnImageUrl } from "@/lib/msnEmoticons";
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

// Build a flat list of { id, file, groupName } for search. IDs are 1-based
// sequential matching the offset scheme in msnEmoticons.ts.
interface FlatEmo {
  id: number;
  file: string;
  groupName: string;
}

const ALL_EMOTICONS: FlatEmo[] = (() => {
  const out: FlatEmo[] = [];
  let id = 1;
  for (const cat of MSN_CATEGORIES) {
    // Find group name for this category.
    const grp = MSN_GROUPS.find((g) => {
      const idx = MSN_CATEGORIES.indexOf(cat);
      return idx >= g.startCat && idx < g.endCat;
    });
    const gname = grp?.name ?? cat.name;
    for (const file of cat.files) {
      out.push({ id, file, groupName: gname });
      id++;
    }
  }
  return out;
})();

const MSN_PAGE_SIZE = 72;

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

/** Hides an <img> if it fails to load (broken remote images). */
function handleImgError(e: React.SyntheticEvent<HTMLImageElement>) {
  const img = e.currentTarget;
  img.style.display = "none";
  const btn = img.parentElement;
  if (btn) btn.style.opacity = "0.3";
}

/**
 * Windows 98 styled emoji/emoticon palette. The MSN tab has a search box and
 * a scrollable group sidebar for browsing 2000+ classic MSN Messenger
 * emoticons (animated GIFs) that insert as :msnN: tokens.
 */
export function EmojiPicker({ onPick, onClose }: EmojiPickerProps) {
  const [activeTab, setActiveTab] = useState<TabId>("msn");
  const [groupIndex, setGroupIndex] = useState(0);
  const [msnPage, setMsnPage] = useState(0);
  const [query, setQuery] = useState("");

  const activeTabIndex = TABS.findIndex((t) => t.id === activeTab);

  // Search results: filter by filename or group name.
  const searchResults = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return null;
    return ALL_EMOTICONS.filter(
      (e) => e.file.toLowerCase().includes(q) || e.groupName.toLowerCase().includes(q),
    );
  }, [query]);

  // When browsing: collect emoticons from all categories in the active group.
  const browsingEmos = useMemo(() => {
    if (searchResults) return searchResults;
    const grp = MSN_GROUPS[groupIndex];
    if (!grp) return [];
    const emos: FlatEmo[] = [];
    let id = 1;
    for (let ci = 0; ci < MSN_CATEGORIES.length; ci++) {
      const cat = MSN_CATEGORIES[ci];
      for (const file of cat.files) {
        if (ci >= grp.startCat && ci < grp.endCat) {
          emos.push({ id, file, groupName: grp.name });
        }
        id++;
      }
    }
    return emos;
  }, [searchResults, groupIndex]);

  const msnPages = Math.ceil(browsingEmos.length / MSN_PAGE_SIZE);
  const visibleEmoticons = browsingEmos.slice(
    msnPage * MSN_PAGE_SIZE,
    (msnPage + 1) * MSN_PAGE_SIZE,
  );

  function selectGroup(index: number) {
    setGroupIndex(index);
    setMsnPage(0);
    setQuery("");
  }

  function handleSearch(value: string) {
    setQuery(value);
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
          <div className="title-bar-text">
            Emoticons — {MSN_EMOTICON_COUNT} icons
          </div>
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
              {/* Group sidebar */}
              <div className="sunken-panel win-msn-cats">
                {MSN_GROUPS.map((grp, i) => (
                  <button
                    key={grp.slug}
                    type="button"
                    className={`win-msn-cat-btn${i === groupIndex && !query ? " active" : ""}`}
                    onClick={() => selectGroup(i)}
                  >
                    <span className="win-msn-cat-name">{grp.name}</span>
                    <span className="win-msn-cat-count">{grp.count}</span>
                  </button>
                ))}
              </div>

              {/* Emoticon pane */}
              <div className="win-msn-pane">
                {/* Search box */}
                <div className="win-msn-search">
                  <input
                    type="text"
                    value={query}
                    onChange={(e) => handleSearch(e.target.value)}
                    placeholder="Search emoticons…"
                    aria-label="Search emoticons"
                  />
                </div>

                {/* Grid */}
                <div className="sunken-panel win-emoji-grid win-msn-grid">
                  {visibleEmoticons.length === 0 ? (
                    <p className="win-hint" style={{ gridColumn: "1 / -1", textAlign: "center" }}>
                      No emoticons found.
                    </p>
                  ) : null}
                  {visibleEmoticons.map((emo) => (
                    <button
                      key={emo.id}
                      type="button"
                      className="win-emoji-cell win-msn-cell"
                      title={`${emo.file} (${emo.groupName})`}
                      onClick={() => {
                        onPick(msnToken(emo.id));
                        onClose();
                      }}
                    >
                      <img
                        src={msnImageUrl(emo.id) ?? ""}
                        alt=""
                        loading="lazy"
                        decoding="async"
                        width={19}
                        height={19}
                        onError={handleImgError}
                      />
                    </button>
                  ))}
                </div>

                {/* Pagination */}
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
