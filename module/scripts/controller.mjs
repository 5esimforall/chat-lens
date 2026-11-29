// @ts-check
/**
 * ChatLens holds the view state and the message model shared by every chat log on screen:
 * the sidebar log, its popout, and the notification stack.
 *
 * The model is built from the full message collection, never from rendered cards: the chat log
 * renders messages in batches, and replacements such as midi-qol's ChatLogMidi prune old cards.
 * Counts, repeat groups, and "not yet loaded" figures therefore stay true for the whole history.
 */
import {applyLens, createLensState, groupRepeats} from "./lens.mjs";
import {describeMessage} from "./record.mjs";

/** @typedef {import('../../types/chat-lens.d.ts').ChatLensModel} ChatLensModel */
/** @typedef {import('../../types/chat-lens.d.ts').ChatMessageLike} ChatMessageLike */
/** @typedef {import('../../types/chat-lens.d.ts').LensState} LensState */
/** @typedef {import('../../types/chat-lens.d.ts').MessageRecord} MessageRecord */
/** @typedef {import('../../types/chat-lens.d.ts').RawChatMessage} RawChatMessage */
/** @typedef {import('../../types/chat-lens.d.ts').RecordEnvironment} RecordEnvironment */

export class ChatLens {
  /**
   * @param {object} host
   * @param {() => Iterable<ChatMessageLike>} host.messages       Messages in log order, oldest first.
   * @param {() => RecordEnvironment} host.environment
   * @param {(callback: () => void) => void} [host.schedule]   Defers a refresh to the next frame.
   */
  constructor({messages, environment, schedule}) {
    this.#messages = messages;
    this.#environment = environment;
    this.#schedule = schedule ?? (callback => setTimeout(callback, 0));
  }

  /** @type {LensState} */
  state = createLensState();

  /** @type {Set<{ apply: (options?: { scroll?: "bottom" | "top" }) => void }>} */
  views = new Set();

  /** @type {() => Iterable<ChatMessageLike>} */
  #messages;
  /** @type {() => RecordEnvironment} */
  #environment;
  /** @type {(callback: () => void) => void} */
  #schedule;
  /** @type {Map<string, { key: number, record: MessageRecord }>} */
  #records = new Map();
  /** @type {ChatLensModel | null} */
  #model = null;
  #refreshPending = false;

  /**
   * The current model, rebuilt after a message changes.
   * Records are cached per message and reused until the message's modified time changes.
   * @returns {ChatLensModel}
   */
  model() {
    if (this.#model) return this.#model;
    const environment = this.#environment();
    /** @type {MessageRecord[]} */
    const list = [];
    /** @type {Set<string>} */
    const live = new Set();
    for (const message of this.#messages()) {
      if (!message.visible || !message.id) continue;
      const key = message._stats?.modifiedTime ?? message.timestamp ?? 0;
      let cached = this.#records.get(message.id);
      if (!cached || (cached.key !== key)) {
        cached = {
          key,
          record: describeMessage(/** @type {RawChatMessage} */ (/** @type {unknown} */ (message)), environment)
        };
        this.#records.set(message.id, cached);
      }
      list.push(cached.record);
      live.add(message.id);
    }
    for (const id of this.#records.keys()) if (!live.has(id)) this.#records.delete(id);
    this.#model = {
      list,
      records: new Map(list.map(record => [record.id, record])),
      index: new Map(list.map((record, index) => [record.id, index])),
      repeats: groupRepeats(list),
      lens: applyLens(list, this.state)
    };
    return this.#model;
  }

  /** A message was created, updated, or deleted: rebuild the model and refresh views on the next frame. */
  invalidate() {
    this.#model = null;
    this.#scheduleRefresh();
  }

  /** Names or roles changed, so cached records may describe stale users. */
  forgetRecords() {
    this.#records.clear();
    this.invalidate();
  }

  /**
   * Change the view state and refresh every view immediately.
   * @param {(state: LensState) => void} change
   * @param {{ scroll?: "bottom" | "top" }} [options]  Forwarded to each view's apply.
   */
  update(change, options = {}) {
    change(this.state);
    if (this.#model) this.#model.lens = applyLens(this.#model.list, this.state);
    this.refresh(options);
  }

  /** @param {{ scroll?: "bottom" | "top" }} [options] */
  refresh(options = {}) {
    for (const view of this.views) view.apply(options);
  }

  /**
   * Whether a message repeats an earlier notice while merging is on.
   * A repeated notice is not news, so it does not raise a chat notification.
   * @param {{ id?: string | null } | null | undefined} message
   * @returns {boolean}
   */
  isRepeatedNotice(message) {
    if (!this.state.merge || !message?.id) return false;
    const model = this.model();
    const record = model.records.get(message.id);
    if (!record?.signature) return false;
    const group = model.repeats.get(record.signature);
    return Boolean(group?.ids.some(id => {
      if (id === record.id) return false;
      const other = model.records.get(id);
      return Boolean(other && (other.timestamp <= record.timestamp));
    }));
  }

  #scheduleRefresh() {
    if (this.#refreshPending) return;
    this.#refreshPending = true;
    this.#schedule(() => {
      this.#refreshPending = false;
      this.refresh();
    });
  }
}
