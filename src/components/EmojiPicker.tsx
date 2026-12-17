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
/* Virtualized MSN grid                                                */
/* ------------------------------------------------------------------ */

const CELL_SIZE = 44; // px — consistent visual footprint per icon
const GRID_GAP = 8; // px — comfortable spacing
const OVERSCAN = 8; // rows of buffer above/below viewport

function VirtualGrid({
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
  const [scrollTop, setScrollTop] = useState(0);
  const [viewportH, setViewportH] = useState(400); // sensible default
  const [cols, setCols] = useState(10);

  // Recompute columns + height on resize
  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    const update = () => {
      const w = el.clientWidth - 8; // padding
      const c = Math.max(4, Math.floor((w + GRID_GAP) / (CELL_SIZE + GRID_GAP)));
      setCols(c);
      setViewportH(el.clientHeight);
    };
    update();
    const ro = new ResizeObserver(update);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  // Reset scroll when category/search changes
  useEffect(() => {
    if (containerRef.current) {
      containerRef.current.scrollTop = 0;
      setScrollTop(0);
    }
  }, [scrollResetSignal]);

  const rowHeight = CELL_SIZE + GRID_GAP;
  const totalRows = Math.ceil(items.length / cols);
  const totalHeight = totalRows * rowHeight;

  const firstRow = Math.max(0, Math.floor(scrollTop / rowHeight) - OVERSCAN);
  const visibleRows = Math.ceil(viewportH / rowHeight) + OVERSCAN * 2;
  const lastRow = Math.min(totalRows, firstRow + visibleRows);

  const startIdx = firstRow * cols;
  const endIdx = Math.min(items.length, lastRow * cols);
  const visibleItems = items.slice(startIdx, endIdx);
  const offsetY = firstRow * rowHeight;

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
                className={`win-emoji-cell win-msn-cell${emo.id === pickedId ? " picked" : ""}`}
                title={`${emo.file} · ${emo.catName}`}
                onClick={(e) => {
                  e.stopPropagation();
                  onPick(emo.id);
                }}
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
/* Main picker — MSN only (Faces/Gestures temporarily removed)        */
/* ------------------------------------------------------------------ */

export function EmojiPicker({ onPick, onClose }: EmojiPickerProps) {
  const [catIndex, setCatIndex] = useState(0);
  const [query, setQuery] = useState("");
  const [scrollReset, setScrollReset] = useState(0);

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

  const [lastPicked, setLastPicked] = useState<number | null>(null);

  const handlePick = useCallback(
    (id: number) => {
      onPick(msnToken(id));
      setLastPicked(id);
      // Brief highlight flash so the user sees the pick registered,
      // then clear after 600ms so it can fire again on re-click.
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

            {/* Results pane — search + virtualized scrollable grid */}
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

              <VirtualGrid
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
