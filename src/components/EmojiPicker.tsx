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
/* Virtualized MSN grid — flex-wrap with height-based sizing           */
/* ------------------------------------------------------------------ */

/*
 * SIZING STRATEGY:
 * All emoticons are rendered at a consistent HEIGHT (30px). Width is auto,
 * preserving the original aspect ratio. Wide multi-character emoticons
 * (e.g. exercise.gif at 95×18) extend wider but have the same vertical
 * presence as a standard 19×19 smiley. This matches MSN Messenger behavior.
 *
 * The grid uses flex-wrap (not CSS grid) so cells can have variable widths.
 * Virtualization estimates items-per-row conservatively and renders a
 * generous window of items around the scroll position.
 */

const IMG_HEIGHT = 30; // px — consistent display height for all emoticons
const CELL_HEIGHT = 44; // px — clickable cell height (padding around image)
const GRID_GAP = 8; // px — gap between cells
const OVERSCAN = 10; // extra rows of buffer (generous for flex-wrap variance)
const AVG_ITEM_WIDTH = 40; // conservative estimate for items-per-row calc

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
  const [viewportH, setViewportH] = useState(400);
  const [containerW, setContainerW] = useState(400);

  // Track container dimensions
  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    const update = () => {
      setContainerW(el.clientWidth - 8);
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

  // Estimate items per row (conservative — wide items take more space)
  const itemsPerRow = Math.max(3, Math.floor((containerW + GRID_GAP) / (AVG_ITEM_WIDTH + GRID_GAP)));
  const rowHeight = CELL_HEIGHT + GRID_GAP;
  const totalRows = Math.ceil(items.length / itemsPerRow);
  const totalHeight = totalRows * rowHeight;

  // Compute visible window
  const firstRow = Math.max(0, Math.floor(scrollTop / rowHeight) - OVERSCAN);
  const visibleRows = Math.ceil(viewportH / rowHeight) + OVERSCAN * 2;
  const lastRow = Math.min(totalRows, firstRow + visibleRows);

  const startIdx = firstRow * itemsPerRow;
  const endIdx = Math.min(items.length, lastRow * itemsPerRow);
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
              display: "flex",
              flexWrap: "wrap",
              gap: `${GRID_GAP}px`,
              justifyContent: "center",
              alignContent: "flex-start",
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
                <EmoticonImg id={emo.id} size={IMG_HEIGHT} lazy />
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
