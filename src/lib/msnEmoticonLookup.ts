/**
 * I7: Small lookup helpers for emoticons, separated from the 191 KB data
 * table in msnEmoticons.ts.
 *
 * EmoticonImg and MessageBody import from THIS file, not from
 * msnEmoticons.ts. The data table is loaded on demand via dynamic
 * import() — only when an emoticon actually needs to render. The
 * EmojiPicker imports msnEmoticons.ts directly (it needs the full
 * category list).
 *
 * This keeps the 191 KB data file out of the main bundle and out of the
 * room-load path until an emoticon is actually encountered.
 */

import type { MsnEmoticon } from "./msnEmoticons";

export const MSN_EMOTICON_COUNT = 1935;
export const MSN_CATEGORY_COUNT = 55;

interface EmoticonData {
  categories: { slug: string; name: string; items: MsnEmoticon[] }[];
  flat: {
    id: number;
    dir: string;
    file: string;
    animated: boolean;
    w: number;
    h: number;
    pack: string;
    catName: string;
  }[];
  offsets: number[];
}

let dataPromise: Promise<EmoticonData> | null = null;

async function loadData(): Promise<EmoticonData> {
  if (!dataPromise) {
    dataPromise = import("./msnEmoticons").then((m) => ({
      categories: m.MSN_CATEGORIES,
      flat: m.MSN_FLAT,
      offsets: m.MSN_OFFSETS,
    }));
  }
  return dataPromise;
}

/** Returns the URL for an emoticon by its numeric ID (1-based). */
export async function msnImageUrl(id: number): Promise<string | null> {
  if (id < 1 || id > MSN_EMOTICON_COUNT) return null;
  const { categories, offsets } = await loadData();
  const idx = id - 1;
  let lo = 0,
    hi = offsets.length - 1;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (offsets[mid] <= idx) lo = mid;
    else hi = mid - 1;
  }
  const cat = categories[lo];
  if (!cat) return null;
  const item = cat.items[idx - offsets[lo]];
  if (!item) return null;
  return `/${item.dir}/${item.file}`;
}

/** Returns full metadata for an emoticon by ID. */
export async function msnEmoticon(id: number): Promise<MsnEmoticon | null> {
  if (id < 1 || id > MSN_EMOTICON_COUNT) return null;
  const { flat } = await loadData();
  return flat[id - 1] ?? null;
}
