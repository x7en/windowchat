import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  MSN_CATEGORIES,
  MSN_EMOTICON_COUNT,
  MSN_FLAT,
  type FlatEmo,
} from "@/lib/msnEmoticons";
import { msnToken } from "@/lib/chat";
import { EmoticonImg } from "@/components/EmoticonImg";

interface EmojiPickerProps {
  onPick: (token: string) => void;
  onClose: () => void;
}

/* ------------------------------------------------------------------ */
/* Simple scrollable flex-wrap grid                                    */
/* ------------------------------------------------------------------ */
/*
 * No absolute-positioning virtualization — it caused overlap when item
 * widths varied (wide GIFs rendered wider than the estimated row width).
 *
 * Instead: a plain scrollable flex-wrap container. All items render with
 * loading="lazy" + decoding="async" so the browser only loads visible
 * images. The largest category is 268 items — well within browser limits.
 *
 * Scroll position resets when switching categories.
 */

const GRID_GAP = 8;

function EmoticonGrid({
  items,
  onPick,
  scrollResetSignal,
  pickedId,
}: {
  items: FlatEmo[];
  onPick: (id: number) => void;
  scrollResetSignal: number;
  pickedId: number | null;
}) {
  const containerRef = useRef<HTMLDivElement>(null);

  // Reset scroll when category/search changes
  useEffect(() => {
    if (containerRef.current) {
      containerRef.current.scrollTop = 0;
    }
  }, [scrollResetSignal]);

  return (
    <div
      ref={containerRef}
      className="win-vgrid-scroll sunken-panel"
    >
      {items.length === 0 ? (
        <p className="win-hint win-vgrid-empty">No emoticons found.</p>
      ) : (
        <div
          className="win-vgrid-inner"
          style={{
            display: "flex",
            flexWrap: "wrap",
            gap: `${GRID_GAP}px`,
            justifyContent: "center",
            alignContent: "flex-start",
          }}
        >
          {items.map((emo) => (
            <button
              key={emo.id}
              type="button"
              className={`win-emoji-cell win-msn-cell${emo.id === pickedId ? " picked" : ""}`}
              title={`${emo.file} · ${emo.catName}`}
              onClick={(e) => {
                e.stopPropagation();
                onPick(emo.id);
              }}
            >
              <EmoticonImg id={emo.id} maxHeight={30} maxWidth={72} lazy />
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* Main picker — MSN only (Faces/Gestures temporarily removed)        */
/* ------------------------------------------------------------------ */

export function EmojiPicker({ onPick, onClose }: EmojiPickerProps) {
  const [catIndex, setCatIndex] = useState(0);
  const [query, setQuery] = useState("");
  const [scrollReset, setScrollReset] = useState(0);
  const [lastPicked, setLastPicked] = useState<number | null>(null);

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

  const browsingEmos = useMemo<FlatEmo[]>(() => {
    if (searchResults) return searchResults;
    let id = 1;
    for (let i = 0; i < catIndex; i++) id += MSN_CATEGORIES[i].items.length;
    return activeCat.items.map((_, fi) => MSN_FLAT[id - 1 + fi]);
  }, [searchResults, catIndex, activeCat]);

  const handleCatClick = useCallback((i: number) => {
    setCatIndex(i);
    setQuery("");
    setScrollReset((s) => s + 1);
  }, []);

  const handleSearch = useCallback((val: string) => {
    setQuery(val);
    setScrollReset((s) => s + 1);
  }, []);

  const handlePick = useCallback(
    (id: number) => {
      onPick(msnToken(id));
      setLastPicked(id);
      window.setTimeout(() => setLastPicked((prev) => (prev === id ? null : prev)), 600);
    },
    [onPick],
  );

  return (
    <div
      className="win-overlay"
      role="dialog"
      aria-label="Emoticon picker"
      style={{ alignItems: "flex-end", justifyContent: "flex-end", padding: "12px" }}
      onClick={onClose}
    >
      <div className="window win-emoji-picker" onClick={(e) => e.stopPropagation()}>
        <div className="title-bar">
          <div className="title-bar-text">
            Emoticons — {MSN_EMOTICON_COUNT} icons
            {searchResults ? ` · ${searchResults.length} results` : ""}
          </div>
          <div className="title-bar-controls">
            <button aria-label="Close" type="button" onClick={onClose} />
          </div>
        </div>
        <div className="window-body" style={{ padding: 4 }}>
          <div className="win-msn-browser">
            {/* Category sidebar — scrollable, stationary */}
            <div className="sunken-panel win-msn-cats">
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

            {/* Results pane — search + scrollable grid */}
            <div className="win-msn-pane">
              <div className="win-msn-search">
                <input
                  type="text"
                  value={query}
                  onChange={(e) => handleSearch(e.target.value)}
                  placeholder="Search emoticons…"
                  aria-label="Search emoticons"
                />
                {query ? (
                  <button
                    type="button"
                    className="win-search-clear"
                    onClick={() => handleSearch("")}
                    aria-label="Clear search"
                  >
                    ✕
                  </button>
                ) : null}
              </div>

              <EmoticonGrid
                items={browsingEmos}
                onPick={handlePick}
                scrollResetSignal={scrollReset}
                pickedId={lastPicked}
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
        </div>
      </div>
    </div>
  );
}
