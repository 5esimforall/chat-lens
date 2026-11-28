// @ts-check
/**
 * The lens: which records the current view shows, how repeated notices merge, and the counts
 * that tell the user what the view leaves out. Pure functions over ordered records.
 */
import {KINDS, SECTION_GAP_MS} from "./constants.mjs";

/** @typedef {import('../../types/chat-lens.d.ts').AudienceFilter} AudienceFilter */
/** @typedef {import('../../types/chat-lens.d.ts').AudienceMode} AudienceMode */
/** @typedef {import('../../types/chat-lens.d.ts').LensEntry} LensEntry */
/** @typedef {import('../../types/chat-lens.d.ts').LensModel} LensModel */
/** @typedef {import('../../types/chat-lens.d.ts').LensState} LensState */
/** @typedef {import('../../types/chat-lens.d.ts').MessageKind} MessageKind */
/** @typedef {import('../../types/chat-lens.d.ts').MessageRecord} MessageRecord */
/** @typedef {import('../../types/chat-lens.d.ts').RepeatGroup} RepeatGroup */

/** @returns {LensState} */
export function createLensState() {
  return {kinds: new Set(), excludeNotice: false, query: "", audience: "all", merge: true, expanded: new Set()};
}

/** Whether the state narrows the log beyond merging repeats. */
/** @param {LensState} state @returns {boolean} */
export function isFiltering(state) {
  return Boolean(state.kinds.size || state.excludeNotice || queryTerms(state.query).length || (state.audience !== "all"));
}

/** Count active filter dimensions shown in the filter drawer badge (excluding the search query). */
/** @param {LensState} state @returns {number} */
export function activeFilterCount(state) {
  return (state.kinds.size ? 1 : 0) + (state.excludeNotice ? 1 : 0) + (state.audience !== "all" ? 1 : 0);
}

/** @param {unknown} query @returns {string[]} */
export function queryTerms(query) {
  return String(query ?? "").toLowerCase().split(/\s+/).filter(Boolean);
}

/**
 * Whether a record's audience matches the active audience filter.
 * @param {AudienceMode} mode
 * @param {AudienceFilter} filter
 * @returns {boolean}
 */
export function matchesAudience(mode, filter) {
  if (filter === "all") return true;
  if (filter === "nonpublic") return mode !== "public";
  return mode === filter;
}

/**
 * Group notices by signature across all records, regardless of filters.
 * @param {MessageRecord[]} records  Oldest first.
 * @returns {Map<string, RepeatGroup>}
 */
export function groupRepeats(records) {
  /** @type {Map<string, RepeatGroup>} */
  const groups = new Map();
  for (const record of records) {
    if (!record.signature) continue;
    let group = groups.get(record.signature);
    if (!group) groups.set(record.signature, group = {signature: record.signature, ids: [], first: record.timestamp, last: record.timestamp, latestId: record.id});
    group.ids.push(record.id);
    group.first = Math.min(group.first, record.timestamp);
    if (record.timestamp >= group.last) {
      group.last = record.timestamp;
      group.latestId = record.id;
    }
  }
  return groups;
}

/**
 * Apply the lens state to records.
 * Kind counts are faceted: each count reflects the query and audience filters but not the kind
 * or notice-exclusion filter itself, so a chip shows how many messages selecting it would reveal.
 * Repeats merge within the records that pass the filters, so a group never points at a hidden record.
 *
 * @param {MessageRecord[]} records  Oldest first.
 * @param {LensState} state
 * @returns {LensModel}
 */
export function applyLens(records, state) {
  const terms = queryTerms(state.query);
  const counts = Object.fromEntries([["all", 0], ...KINDS.map(kind => [kind, 0])]);
  /** @type {MessageRecord[]} */
  const matched = [];
  for (const record of records) {
    if (!matchesAudience(record.audience.mode, state.audience)) continue;
    if (!terms.every(term => record.haystack.includes(term))) continue;
    counts.all++;
    counts[record.kind] = (counts[record.kind] ?? 0) + 1;
    if (state.excludeNotice && (record.kind === "notice")) continue;
    if (state.kinds.size && !state.kinds.has(record.kind)) continue;
    matched.push(record);
  }

  const groups = groupRepeats(matched);
  /** @type {Map<string, LensEntry>} */
  const entries = new Map();
  let merged = 0;
  for (const record of matched) {
    const candidate = record.signature ? groups.get(record.signature) : null;
    const group = candidate && (candidate.ids.length > 1) ? candidate : null;
    const collapsed = Boolean(group && state.merge && !state.expanded.has(group.signature));
    const shown = !collapsed || (group?.latestId === record.id);
    if (!shown) merged++;
    entries.set(record.id, {shown, group, collapsed});
  }
  return {entries, counts, total: records.length, matched: matched.length, shown: matched.length - merged, merged};
}

/**
 * Find where a new section of the log begins: the first shown message, a change of local day,
 * or a pause of at least `gap` milliseconds.
 * @param {{id: string, timestamp: number}[]} shown  Shown records in display order.
 * @param {(timestamp: number) => string} dayOf     Local calendar day key.
 * @param {number} [gap]
 * @returns {Set<string>}
 */
export function sectionStarts(shown, dayOf, gap = SECTION_GAP_MS) {
  /** @type {Set<string>} */
  const starts = new Set();
  /** @type {{id: string, timestamp: number} | null} */
  let previous = null;
  for (const record of shown) {
    if (!previous || (dayOf(record.timestamp) !== dayOf(previous.timestamp)) || (record.timestamp - previous.timestamp >= gap)) {
      starts.add(record.id);
    }
    previous = record;
  }
  return starts;
}

/** Toggle one kind: isolating it from "all", adding or removing it otherwise. */
/**
 * @param {LensState} state
 * @param {MessageKind | "all"} kind
 */
export function toggleKind(state, kind) {
  if (kind === "all") {
    state.kinds.clear();
    state.excludeNotice = false;
    return;
  }
  if (state.kinds.has(kind)) state.kinds.delete(kind);
  else {
    state.kinds.add(kind);
    if (kind === "notice") state.excludeNotice = false;
  }
  if (state.kinds.size === KINDS.length) state.kinds.clear();
}

/** Toggle one-click notice suppression without touching other selected kinds. */
/** @param {LensState} state */
export function toggleExcludeNotice(state) {
  state.excludeNotice = !state.excludeNotice;
  if (state.excludeNotice) state.kinds.delete("notice");
}

/** Select or clear an audience filter. */
/**
 * @param {LensState} state
 * @param {AudienceFilter} filter
 */
export function setAudienceFilter(state, filter) {
  state.audience = (filter === "all") || (state.audience === filter) ? "all" : filter;
}

/** Toggle the quick non-public shortcut button in the command bar. */
/** @param {LensState} state */
export function togglePrivateQuick(state) {
  state.audience = state.audience === "all" ? "nonpublic" : "all";
}

/** Toggle filtering by a speaker alias in the search query. */
/**
 * @param {LensState} state
 * @param {string} alias
 */
export function toggleSenderQuery(state, alias) {
  const target = String(alias ?? "").trim();
  if (!target) return;
  state.query = state.query.trim().toLowerCase() === target.toLowerCase() ? "" : target;
}

/** @param {LensState} state */
export function resetFilters(state) {
  state.kinds.clear();
  state.excludeNotice = false;
  state.query = "";
  state.audience = "all";
}
