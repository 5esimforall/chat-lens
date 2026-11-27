/** Shared fixtures: message-shaped objects and a record environment without Foundry. */
import {describeMessage} from "../module/scripts/record.mjs";
import {createClock} from "../module/scripts/format.mjs";

export const USERS = {
  gm: {id: "gm", name: "Gamemaster", isGM: true},
  gm2: {id: "gm2", name: "Assistant", isGM: true},
  p1: {id: "p1", name: "Player1", isGM: false},
  p2: {id: "p2", name: "Player2", isGM: false}
};

export const environment = {
  systemId: "dnd5e",
  user: id => USERS[id],
  gmIds: ["gm", "gm2"],
  textOf: html => String(html).replace(/<[^>]*>/g, " "),
  unknownUser: "Unknown User"
};

export const BASE_TIME = Date.UTC(2026, 10, 27, 12, 0, 0);
export const minutes = count => BASE_TIME + (count * 60_000);

/**
 * Build a message-shaped object.
 * `alias` mirrors ChatMessage#alias: the speaker alias, else the speaker actor, else the author.
 */
export function message({
  id, at = 0, author = "gm", speaker = {}, style = 0, whisper = [], blind = false,
  content = "", flavor = "", rolls = [], flags = {core: {canPopout: true}}, actorName = null, contentVisible = true
}) {
  const authorDoc = author ? USERS[author] : undefined;
  return {
    id, timestamp: minutes(at), author: authorDoc, speaker, style, whisper, blind, content, flavor, rolls, flags,
    alias: speaker.alias || actorName || authorDoc?.name || "Unknown User",
    speakerActor: actorName ? {name: actorName} : null,
    isRoll: rolls.length > 0,
    isContentVisible: contentVisible,
    visible: true,
    _stats: {modifiedTime: minutes(at)}
  };
}

export const notice = (id, at, extra = {}) => message({
  id, at, speaker: {alias: "midi-qol"}, whisper: ["gm", "gm2"], content: "<h2>Warning</h2><p>Chat log pruning is deprecated.</p>", ...extra
});

export const record = data => describeMessage(message(data), environment);

export function viewContext() {
  const format = (key, data) => (data ? `${key}${JSON.stringify(data)}` : key);
  return {t: format, clock: createClock("en"), batchSize: () => 2};
}
