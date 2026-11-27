/**
 * Message records: the observable facts of one chat message, derived without touching the DOM.
 *
 * A record answers what a message is (kind), who can read it (audience), who sent it, when,
 * and whether it repeats an earlier notice (signature). Records are built from a ChatMessage
 * or any object exposing the same fields, so the rules are testable outside Foundry.
 */

/**
 * @typedef {object} RecordEnvironment
 * @property {string} systemId                 Active game system id; its `messageType` flag marks usage cards.
 * @property {(id: string) => ({name: string}|undefined)} user  Resolve a user id.
 * @property {string[]} gmIds                  Every user with GM permissions, the core "GM" whisper group.
 * @property {(html: string) => string} textOf  Plain text of an HTML fragment.
 * @property {string} unknownUser              Label for an author that no longer exists.
 */

/**
 * @typedef {object} MessageRecord
 * @property {string} id
 * @property {number} timestamp
 * @property {"chat"|"roll"|"usage"|"notice"} kind
 * @property {string} style                     Core chat style name: other, ooc, ic, or emote.
 * @property {string} alias                     Name the message is displayed under.
 * @property {{id: string|null, name: string}} author
 * @property {{actor: string|null, token: string|null, scene: string|null, alias: string|null}} speaker
 * @property {string|null} actorName
 * @property {{mode: string, recipients: {id: string, name: string|null}[]}} audience
 * @property {boolean} contentVisible           Whether the current user may read the content and roll results.
 * @property {{formula: string, total: number|null}[]} rolls
 * @property {string[]} flagScopes             Namespaces that wrote flags, core first.
 * @property {string} text                     Normalized plain text of flavor and content.
 * @property {string|null} signature           Identity of a notice for merging repeats; null for other kinds.
 * @property {string} haystack                 Lowercased search text.
 */

const STYLE_NAMES = ["other", "ooc", "ic", "emote"];
const USAGE_MESSAGE_TYPE = "usage";

/** Collapse whitespace so markup layout does not distinguish otherwise identical text. */
export function normalizeText(text) {
  return String(text ?? "").replace(/\s+/g, " ").trim();
}

/**
 * Decide what kind of message this is.
 * Usage cards may later gain rolls (attack, damage), so the system's usage marker wins over rolls.
 * A message without a character speaker that names its own speaker, different from its author,
 * was posted on behalf of something else (typically a module) and counts as a notice; so does a
 * message whose author no longer exists.
 */
export function classify(message, {systemId, hasCharacter, authorName}) {
  if (message.flags?.[systemId]?.messageType === USAGE_MESSAGE_TYPE) return "usage";
  if (message.isRoll) return "roll";
  if (hasCharacter) return "chat";
  if (authorName === null) return "notice";
  const speakerAlias = message.speaker?.alias ?? "";
  if (speakerAlias && (speakerAlias !== authorName)) return "notice";
  return "chat";
}

/**
 * Determine who can read a message.
 * "gm" means the message is addressed to the GM group: every GM receives it and nobody else does,
 * as with GM rolls and module warnings. A whisper to one particular GM stays a named whisper.
 */
export function audienceOf(message, authorId, env) {
  const ids = [...new Set((message.whisper ?? []).filter(Boolean))];
  const recipients = ids.map(id => ({id, name: env.user(id)?.name ?? null}));
  if (!ids.length) return {mode: "public", recipients};
  if (message.blind) return {mode: "blind", recipients};
  const gmIds = env.gmIds;
  if (gmIds.length && ids.every(id => gmIds.includes(id)) && gmIds.every(id => ids.includes(id))) return {mode: "gm", recipients};
  if ((ids.length === 1) && (ids[0] === authorId)) return {mode: "self", recipients};
  return {mode: "whisper", recipients};
}

/**
 * Build the record for one message.
 * @param {object} message
 * @param {RecordEnvironment} env
 * @returns {MessageRecord}
 */
export function describeMessage(message, env) {
  const speaker = message.speaker ?? {};
  const hasCharacter = Boolean(speaker.actor || speaker.token);
  const authorDoc = message.author ?? null;
  const author = {id: authorDoc?.id ?? null, name: authorDoc?.name ?? null};
  const kind = classify(message, {systemId: env.systemId, hasCharacter, authorName: author.name});
  const audience = audienceOf(message, author.id, env);
  const alias = message.alias || author.name || env.unknownUser;
  // A private roll is listed for everyone but readable only by its recipients; its text and results
  // stay out of the record so search and details cannot reveal them.
  const contentVisible = message.isContentVisible ?? true;
  const text = contentVisible ? normalizeText(`${env.textOf(message.flavor ?? "")} ${env.textOf(message.content ?? "")}`) : "";
  const actorName = hasCharacter ? (message.speakerActor?.name ?? null) : null;
  const flagScopes = Object.keys(message.flags ?? {}).sort((a, b) => (a === "core" ? -1 : b === "core" ? 1 : a.localeCompare(b)));
  const rolls = contentVisible
    ? (message.rolls ?? []).map(roll => ({formula: String(roll.formula ?? ""), total: Number.isFinite(roll.total) ? roll.total : null}))
    : [];
  const haystack = [alias, author.name, actorName, ...audience.recipients.map(r => r.name), text]
    .filter(Boolean).join("\n").toLowerCase();
  return {
    id: message.id,
    timestamp: Number(message.timestamp) || 0,
    kind,
    style: STYLE_NAMES[message.style] ?? "other",
    alias,
    author: {id: author.id, name: author.name ?? env.unknownUser},
    speaker: {actor: speaker.actor ?? null, token: speaker.token ?? null, scene: speaker.scene ?? null, alias: speaker.alias ?? null},
    actorName,
    audience,
    contentVisible,
    rolls,
    flagScopes,
    text,
    signature: kind === "notice" ? `${alias}␟${text}` : null,
    haystack
  };
}
