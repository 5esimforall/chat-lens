import test from "node:test";
import assert from "node:assert/strict";
import {describeMessage} from "../module/scripts/record.mjs";
import {environment, message, notice, record} from "./helpers.mjs";

test("module-posted messages without a character speaker are notices", () => {
  const midi = describeMessage(notice("a", 0), environment);
  assert.equal(midi.kind, "notice");
  assert.equal(midi.alias, "midi-qol");
  assert.equal(midi.signature, "midi-qol␟Warning Chat log pruning is deprecated.");
  assert.equal(record({id: "b", author: null, content: "Welcome!"}).kind, "notice", "a vanished author marks a notice");
});

test("user text stays chat, including a fallback to the author's assigned character", () => {
  assert.equal(record({id: "a", content: "Ready?"}).kind, "chat");
  const fallback = record({id: "b", author: "p1", content: "Hi", actorName: "Seven"});
  assert.equal(fallback.kind, "chat", "an alias derived from the assigned character is not a module speaker");
  assert.equal(fallback.signature, null);
  const inCharacter = record({id: "c", author: "p1", style: 2, speaker: {actor: "x", token: "t", alias: "Seven"}, actorName: "Seven"});
  assert.equal(inCharacter.kind, "chat");
  assert.equal(inCharacter.style, "ic");
  assert.equal(inCharacter.actorName, "Seven");
  assert.equal(record({id: "d", speaker: {alias: "Gamemaster"}}).kind, "chat", "an alias equal to the author is the author speaking");
});

test("rolls and usage cards are distinguished; usage wins once rolls are attached", () => {
  const roll = record({id: "a", rolls: [{formula: "1d20 + 3", total: 14}]});
  assert.equal(roll.kind, "roll");
  assert.deepEqual(roll.rolls, [{formula: "1d20 + 3", total: 14}]);
  const usage = record({id: "b", flags: {dnd5e: {messageType: "usage"}}, rolls: [{formula: "1d20", total: 9}]});
  assert.equal(usage.kind, "usage");
  const otherSystem = describeMessage(message({id: "c", flags: {dnd5e: {messageType: "usage"}}}), {...environment, systemId: "pf2e"});
  assert.equal(otherSystem.kind, "chat", "only the active system's usage marker counts");
});

test("audience distinguishes public, GM-only, blind, self, and named whispers", () => {
  assert.equal(record({id: "a"}).audience.mode, "public");
  assert.equal(record({id: "b", whisper: ["gm", "gm2"]}).audience.mode, "gm");
  assert.equal(record({id: "c", author: "p1", whisper: ["gm2"]}).audience.mode, "whisper", "one GM out of several is a named recipient");
  assert.equal(record({id: "c2", whisper: ["gm"]}).audience.mode, "self", "a GM whispering to themself alone");
  const soleGM = describeMessage(message({id: "c3", whisper: ["gm"]}), {...environment, gmIds: ["gm"]});
  assert.equal(soleGM.audience.mode, "gm", "with a single GM, a whisper to them is the GM group");
  assert.equal(record({id: "c4", whisper: ["gm", "gm2", "p1"]}).audience.mode, "whisper", "a player among the recipients");
  assert.equal(record({id: "d", author: "p1", whisper: ["gm", "gm2"], blind: true, rolls: [{formula: "1d20", total: 3}]}).audience.mode, "blind");
  assert.equal(record({id: "e", author: "p1", whisper: ["p1"]}).audience.mode, "self");
  const whisper = record({id: "f", whisper: ["p2", "p2", ""]});
  assert.equal(whisper.audience.mode, "whisper");
  assert.deepEqual(whisper.audience.recipients, [{id: "p2", name: "Player2"}], "duplicates and empty ids are dropped");
  const unknown = record({id: "g", whisper: ["gm", "ghost"]});
  assert.equal(unknown.audience.mode, "whisper", "an unresolvable recipient may not be a GM");
  assert.deepEqual(unknown.audience.recipients.map(r => r.name), ["Gamemaster", null]);
});

test("private roll content stays out of search text and results", () => {
  const hidden = record({id: "a", author: "gm", whisper: ["gm"], flavor: "Secret trap DC", rolls: [{formula: "1d20", total: 17}], contentVisible: false});
  assert.equal(hidden.contentVisible, false);
  assert.equal(hidden.text, "");
  assert.deepEqual(hidden.rolls, []);
  assert.ok(!hidden.haystack.includes("trap"));
});

test("search text covers alias, author, actor, recipients, flavor, and content; flags list core first", () => {
  const r = record({id: "a", author: "p1", whisper: ["p2"], flavor: "<b>Stealth</b>", content: "<p>Behind   the\ncrates</p>", flags: {zeta: {}, core: {}, dnd5e: {}}});
  assert.equal(r.text, "Stealth Behind the crates");
  for (const term of ["player1", "player2", "stealth", "crates"]) assert.ok(r.haystack.includes(term), term);
  assert.deepEqual(r.flagScopes, ["core", "dnd5e", "zeta"]);
});
