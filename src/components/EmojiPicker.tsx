import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  MSN_CATEGORIES,
  MSN_EMOTICON_COUNT,
  MSN_FLAT,
  msnImageUrl,
  type FlatEmo,
} from "@/lib/msnEmoticons";
import { msnToken } from "@/lib/chat";
import { EmoticonImg } from "@/components/EmoticonImg";

interface EmojiPickerProps {
  onPick: (token: string) => void;
  onClose: () => void;
}

const UNICODE_FACES = [
  "😀", "😃", "😄", "😁", "😆", "😅", "😂", "🙂",
  "😉", "😊", "😍", "😎", "🤔", "😴", "😢", "😡",
  "😱", "😭", "😤", "🥳", "🤯", "😇", "🤗", "🙄",
];

const UNICODE_GESTURES = [
  "👍", "👎", "👌", "✌️", "🤞", "👋", "🙏", "💪",
  "👏", "🤝", "❤️", "🔥", "✨", "🎉", "✅", "❌",
  "💯", "👀", "🤙", "🫡",
];

type TabId = "msn" | "unicode-faces" | "unicode-gestures";

const TABS: Array<{ id: TabId; label: string }> = [
  { id: "msn", label: "MSN" },
  { id: "unicode-faces", label: "Faces" },
  { id: "unicode-gestures", label: "Gestures" },
];

/* ------------------------------------------------------------------ */
/* Virtualized MSN grid                                                */
/* ------------------------------------------------------------------ */

const CELL_SIZE = 44; // px — consistent visual footprint per icon
const GRID_GAP = 8; // px — comfortable spacing
const OVERSCAN = 6; // rows of buffer above/below viewport

function VirtualGrid({
  items,
  onPick,
}: {
  items: FlatEmo[];
  onPick: (id: number) => void;
}) {
  const containerRef = useRef<HTMLDivElement>(null);
  const [scrollTop, setScrollTop] = useState(0);
  const [containerHeight, setContainerHeight] = useState(0);
  const [cols, setCols] = useState(10);

  // Recompute columns + height on resize
  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    const update = () => {
      const w = el.clientWidth - 8; // padding
      const c = Math.max(4, Math.floor((w + GRID_GAP) / (CELL_SIZE + GRID_GAP)));
      setCols(c);
      setContainerHeight(el.clientHeight);
    };
    update();
    const ro = new ResizeObserver(update);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const rowHeight = CELL_SIZE + GRID_GAP;
  const totalRows = Math.ceil(items.length / cols);
  const totalHeight = totalRows * rowHeight;

  const firstVisibleRow = Math.max(0, Math.floor(scrollTop / rowHeight) - OVERSCAN);
  const visibleRows = Math.ceil(containerHeight / rowHeight) + OVERSCAN * 2;
  const lastVisibleRow = Math.min(totalRows, firstVisibleRow + visibleRows);

  const startIndex = firstVisibleRow * cols;
  const endIndex = Math.min(items.length, lastVisibleRow * cols);
  const visibleItems = items.slice(startIndex, endIndex);

  const offsetY = firstVisibleRow * rowHeight;

  return (
    <div
      ref={containerRef}
      className="win-vgrid-scroll sunken-panel"
      onScroll={(e) => setScrollTop(e.currentTarget.scrollTop)}
    >
      {items.length === 0 ? (
        <p className="win-hint win-vgrid-empty">No emoticons found.</p>
      ) : (
        <div style={{ height: totalHeight, position: "relative" }}>
          <div
            className="win-vgrid-inner"
            style={{
              position: "absolute",
              top: offsetY,
              left: 0,
              right: 0,
              display: "grid",
              gridTemplateColumns: `repeat(${cols}, ${CELL_SIZE}px)`,
              gap: `${GRID_GAP}px`,
              justifyContent: "center",
            }}
          >
            {visibleItems.map((emo) => (
              <button
                key={emo.id}
                type="button"
                className="win-emoji-cell win-msn-cell"
                title={`${emo.file} · ${emo.catName}`}
                onClick={() => onPick(emo.id)}
              >
                <EmoticonImg id={emo.id} size={32} lazy />
              </button>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* Main picker                                                         */
/* ------------------------------------------------------------------ */

export function EmojiPicker({ onPick, onClose }: EmojiPickerProps) {
  const [activeTab, setActiveTab] = useState<TabId>("msn");
  const [catIndex, setCatIndex] = useState(0);
  const [query, setQuery] = useState("");
  const scrollResetRef = useRef(0);

  const activeTabIndex = TABS.findIndex((t) => t.id === activeTab);

  const searchResults = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return null;
    return MSN_FLAT.filter(
      (e) =>
        e.file.toLowerCase().includes(q) ||
        e.catName.toLowerCase().includes(q) ||
        e.pack.toLowerCase().includes(q),
    );
  }, [query]);

  const activeCat = MSN_CATEGORIES[catIndex];

  // Flatten current category into FlatEmo[] with correct IDs
  const browsingEmos = useMemo<FlatEmo[]>(() => {
    if (searchResults) return searchResults;
    let id = 1;
    for (let i = 0; i < catIndex; i++) id += MSN_CATEGORIES[i].items.length;
    return activeCat.items.map((_, fi) => MSN_FLAT[id - 1 + fi]);
  }, [searchResults, catIndex, activeCat]);

  // Reset scroll when category or search changes
  const handleCatClick = useCallback((i: number) => {
    setCatIndex(i);
    setQuery("");
    scrollResetRef.current++;
  }, []);

  const handlePick = useCallback(
    (id: number) => {
      onPick(msnToken(id));
      onClose();
    },
    [onPick, onClose],
  );

  return (
    <div
      className="win-overlay"
      role="dialog"
      aria-label="Emoji picker"
      style={{ alignItems: "flex-end", justifyContent: "flex-end", padding: "12px" }}
    >
      <div className="window win-emoji-picker" onClick={(e) => e.stopPropagation()}>
        <div className="title-bar">
          <div className="title-bar-text">
            Emoticons — {MSN_EMOTICON_COUNT} icons{searchResults ? ` · ${searchResults.length} results` : ""}
          </div>
          <div className="title-bar-controls">
            <button aria-label="Close" type="button" onClick={onClose} />
          </div>
        </div>
        <div className="window-body" style={{ padding: 4 }}>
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
                onClick={() => {
                  setActiveTab(tab.id);
                  setQuery("");
                }}
              >
                <a style={{ margin: "3px 6px", display: "block" }}>{tab.label}</a>
              </li>
            ))}
          </menu>

          {activeTab === "msn" ? (
            <div className="win-msn-browser">
              {/* Category sidebar — scrollable */}
              <div className="sunken-panel win-msn-cats">
                <button
                  type="button"
                  className={`win-msn-cat-btn${searchResults ? " active" : ""}`}
                  onClick={() => setQuery("")}
                >
                  <span className="win-msn-cat-name">All Packs</span>
                </button>
                {MSN_CATEGORIES.map((cat, i) => (
                  <button
                    key={cat.slug}
                    type="button"
                    className={`win-msn-cat-btn${i === catIndex && !query ? " active" : ""}`}
                    onClick={() => handleCatClick(i)}
                  >
                    <span className="win-msn-cat-name">{cat.name}</span>
                    <span className="win-msn-cat-count">{cat.items.length}</span>
                  </button>
                ))}
              </div>

              {/* Results pane */}
              <div className="win-msn-pane">
                <div className="win-msn-search">
                  <input
                    type="text"
                    value={query}
                    onChange={(e) => setQuery(e.target.value)}
                    placeholder="Search emoticons, packs…"
                    aria-label="Search emoticons"
                  />
                  {query ? (
                    <button
                      type="button"
                      className="win-search-clear"
                      onClick={() => setQuery("")}
                      aria-label="Clear search"
                    >
                      ✕
                    </button>
                  ) : null}
                </div>

                <VirtualGrid
                  key={searchResults ? `search-${query}` : `cat-${catIndex}`}
                  items={browsingEmos}
                  onPick={handlePick}
                />

                <div className="win-msn-foot">
                  <span className="win-hint">
                    {searchResults
                      ? `${searchResults.length} matches`
                      : `${activeCat.name} — ${activeCat.items.length} icons`}
                  </span>
                </div>
              </div>
            </div>
          ) : (
            <div className="sunken-panel win-emoji-grid win-unicode-grid">
              {(activeTab === "unicode-faces" ? UNICODE_FACES : UNICODE_GESTURES).map((emoji, i) => (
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
          )}
        </div>
      </div>
    </div>
  );
}
