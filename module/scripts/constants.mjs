// @ts-check
/** @typedef {import('../../types/chat-lens.d.ts').AudienceFilter} AudienceFilter */
/** @typedef {import('../../types/chat-lens.d.ts').AudienceMode} AudienceMode */
/** @typedef {import('../../types/chat-lens.d.ts').MessageKind} MessageKind */

export const MODULE_ID = "chat-lens";

/** Message kinds, in the order the filter bar presents them. */
/** @type {readonly MessageKind[]} */
export const KINDS = Object.freeze(["chat", "roll", "usage", "notice"]);

/** Who can read a message: public, GMs only, blind GM roll, the author only, or named recipients. */
/** @type {readonly AudienceMode[]} */
export const AUDIENCES = Object.freeze(["public", "gm", "blind", "self", "whisper"]);

/** Audience filter options presented in the filter drawer. */
/** @type {readonly AudienceFilter[]} */
export const AUDIENCE_FILTERS = Object.freeze(["all", "nonpublic", "gm", "blind", "whisper"]);

/** A pause at least this long between two shown messages starts a new section of the log. */
export const SECTION_GAP_MS = 2 * 60 * 60 * 1000;

/** @type {Readonly<Record<MessageKind, string>>} */
export const KIND_ICONS = Object.freeze({
  chat: "fa-solid fa-comment",
  roll: "fa-solid fa-dice-d20",
  usage: "fa-solid fa-wand-sparkles",
  notice: "fa-solid fa-circle-info"
});

/** Audience icons follow the core roll-privacy buttons where a counterpart exists. */
/** @type {Readonly<Record<AudienceMode, string>>} */
export const AUDIENCE_ICONS = Object.freeze({
  public: "fa-solid fa-globe",
  gm: "fa-solid fa-user-secret",
  blind: "fa-solid fa-eye-slash",
  self: "fa-solid fa-user",
  whisper: "fa-solid fa-envelope"
});
