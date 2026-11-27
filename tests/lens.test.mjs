import test from "node:test";
import assert from "node:assert/strict";
import {applyLens, createLensState, groupRepeats, isFiltering, resetFilters, sectionStarts, toggleKind} from "../module/scripts/lens.mjs";
import {describeMessage} from "../module/scripts/record.mjs";
import {environment, minutes, notice, record} from "./helpers.mjs";

const log = () => [
  describeMessage(notice("n1", 0), environment),
  record({id: "c1", at: 1, content: "Ready?"}),
  describeMessage(notice("n2", 2), environment),
  record({id: "r1", at: 3, author: "p1", rolls: [{formula: "1d20", total: 12}], flavor: "Dexterity save"}),
  describeMessage(notice("n3", 4, {whisper: ["gm"]}), environment),
  record({id: "w1", at: 5, whisper: ["p2"], content: "The trap is on the left."})
];
const shownIds = lens => [...lens.entries].filter(([, entry]) => entry.shown).map(([id]) => id);

test("repeated notices merge into the latest occurrence regardless of audience", () => {
  const lens = applyLens(log(), createLensState());
  assert.deepEqual(shownIds(lens), ["c1", "r1", "n3", "w1"]);
  assert.equal(lens.merged, 2);
  assert.equal(lens.shown, 4);
  assert.equal(lens.total, 6);
  const group = lens.entries.get("n3").group;
  assert.deepEqual(group.ids, ["n1", "n2", "n3"]);
  assert.equal(group.first, minutes(0));
  assert.equal(group.last, minutes(4));
  assert.equal(lens.entries.get("n1").collapsed, true);
  assert.equal(lens.entries.get("c1").group, null, "chat never groups");
});

test("identical rolls and chat stay separate events", () => {
  const records = [record({id: "a", content: "ok"}), record({id: "b", at: 1, content: "ok"}),
    record({id: "c", at: 2, rolls: [{formula: "1d20", total: 5}]}), record({id: "d", at: 3, rolls: [{formula: "1d20", total: 5}]})];
  const lens = applyLens(records, createLensState());
  assert.equal(lens.shown, 4);
  assert.equal(lens.merged, 0);
  assert.equal(groupRepeats(records).size, 0);
});

test("expanding a group or turning merging off shows every occurrence", () => {
  const state = createLensState();
  state.expanded.add(log()[0].signature);
  const expanded = applyLens(log(), state);
  assert.equal(expanded.merged, 0);
  assert.equal(expanded.entries.get("n1").collapsed, false);
  assert.ok(expanded.entries.get("n1").group, "an expanded occurrence still reports its group");
  const unmerged = applyLens(log(), {...createLensState(), merge: false});
  assert.equal(unmerged.shown, 6);
});

test("kind counts are faceted over query and privacy but not the kind filter", () => {
  const state = createLensState();
  toggleKind(state, "roll");
  const lens = applyLens(log(), state);
  assert.deepEqual(shownIds(lens), ["r1"]);
  assert.deepEqual(lens.counts, {all: 6, chat: 2, roll: 1, usage: 0, notice: 3});
  state.privateOnly = true;
  const privateLens = applyLens(log(), state);
  assert.deepEqual(privateLens.counts, {all: 4, chat: 1, roll: 0, usage: 0, notice: 3});
  assert.equal(privateLens.shown, 0);
});

test("search requires every term and merges only among matches", () => {
  const state = {...createLensState(), query: "  TRAP left "};
  assert.deepEqual(shownIds(applyLens(log(), state)), ["w1"]);
  state.query = "midi deprecated";
  const lens = applyLens(log(), state);
  assert.deepEqual(shownIds(lens), ["n3"]);
  assert.equal(lens.merged, 2);
  state.query = "nothing-matches";
  const empty = applyLens(log(), state);
  assert.equal(empty.shown, 0);
  assert.equal(empty.total, 6);
});

test("toggling kinds isolates, extends, and returns to all", () => {
  const state = createLensState();
  toggleKind(state, "chat");
  assert.deepEqual([...state.kinds], ["chat"]);
  toggleKind(state, "roll");
  assert.deepEqual([...state.kinds].sort(), ["chat", "roll"]);
  toggleKind(state, "chat");
  toggleKind(state, "roll");
  assert.equal(state.kinds.size, 0, "removing the last kind returns to all");
  for (const kind of ["chat", "roll", "usage", "notice"]) toggleKind(state, kind);
  assert.equal(state.kinds.size, 0, "selecting every kind is all");
  toggleKind(state, "notice");
  toggleKind(state, "all");
  assert.equal(state.kinds.size, 0);
});

test("filtering state excludes merging and resets cleanly", () => {
  const state = createLensState();
  assert.equal(isFiltering(state), false);
  state.merge = false;
  assert.equal(isFiltering(state), false, "merging is presentation, not filtering");
  state.query = " x ";
  state.privateOnly = true;
  toggleKind(state, "roll");
  assert.equal(isFiltering(state), true);
  resetFilters(state);
  assert.equal(isFiltering(state), false);
  assert.equal(state.merge, false, "reset keeps the merge preference");
});

test("sections start at the first message, a new day, or a long pause", () => {
  const day = ts => new Date(ts).toISOString().slice(0, 10);
  const hour = 60 * 60 * 1000;
  const start = Date.UTC(2026, 10, 26, 20, 0, 0);
  const shown = [
    {id: "a", timestamp: start},
    {id: "b", timestamp: start + hour},
    {id: "c", timestamp: start + (3 * hour) + 1},
    {id: "d", timestamp: start + (4.5 * hour)},
    {id: "e", timestamp: start + (4.5 * hour) + 1000}
  ];
  assert.deepEqual([...sectionStarts(shown, day, 2 * hour)], ["a", "c", "d"]);
  assert.deepEqual([...sectionStarts([], day)], []);
});
