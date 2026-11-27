/**
 * LogView binds the lens to one rendered chat log: the sidebar log, its popout, or the
 * notification stack. It only adds attributes and a meta line to cards the chat log rendered,
 * and inserts a filter bar beside the log; the log's own structure and rendering stay native.
 */
import {AUDIENCE_ICONS, KIND_ICONS, KINDS} from "./constants.mjs";
import {isFiltering, resetFilters, sectionStarts, toggleKind} from "./lens.mjs";

const HIDDEN = "data-chat-lens-hidden";
const SECTION = "data-chat-lens-section";
const SEARCH_DELAY = 150;
export const LOAD_IDLE_LIMIT = 10;
const LOAD_RETRY_DELAY = 100;

/**
 * @typedef {object} ViewContext
 * @property {(key: string, data?: object) => string} t       Localize, formatting when data is given.
 * @property {ReturnType<import("./format.mjs").createClock>} clock
 * @property {() => number} batchSize                           Messages per chat log batch.
 */

function build(doc, tag, attributes = {}, children = []) {
  const node = doc.createElement(tag);
  for (const [name, value] of Object.entries(attributes)) {
    if ((value === null) || (value === undefined) || (value === false)) continue;
    if (name === "text") node.textContent = value;
    else node.setAttribute(name, value === true ? "" : String(value));
  }
  for (const child of children) if (child) node.append(child);
  return node;
}

const icon = (doc, classes) => build(doc, "i", {class: classes, inert: true});

function setAttribute(node, name, value) {
  if ((value === null) || (value === undefined) || (value === false)) {
    if (node.hasAttribute(name)) node.removeAttribute(name);
  } else {
    const text = value === true ? "" : String(value);
    if (node.getAttribute(name) !== text) node.setAttribute(name, text);
  }
}

export function recipientNames(record, context) {
  return record.audience.recipients.map(recipient => recipient.name ?? context.t("CHATLENS.Audience.UnknownRecipient")).join(", ");
}

/** Describe who can read a record, e.g. "GM only: Gamemaster, Player2". */
export function audienceDescription(record, context) {
  const label = context.t(`CHATLENS.Audience.${record.audience.mode}`);
  const names = recipientNames(record, context);
  return names ? context.t("CHATLENS.Audience.With", {label, names}) : label;
}

/**
 * Build the meta line for one card.
 * @param {Document} doc
 * @param {import("./record.mjs").MessageRecord} record
 * @param {{group: object|null, collapsed: boolean}|null} entry
 * @param {ViewContext} context
 */
export function buildMeta(doc, record, entry, context) {
  const {t, clock} = context;
  const mode = record.audience.mode;
  const audienceText = mode === "whisper" ? recipientNames(record, context) : t(`CHATLENS.Audience.${mode}`);
  const description = audienceDescription(record, context);
  const group = entry?.group ?? null;
  return build(doc, "div", {class: "chat-lens-meta"}, [
    build(doc, "span", {class: "chat-lens-kind", "data-kind": record.kind}, [
      icon(doc, KIND_ICONS[record.kind]),
      build(doc, "span", {text: t(`CHATLENS.Kind.${record.kind}`)})
    ]),
    build(doc, "span", {class: "chat-lens-audience", "data-audience": mode, "data-tooltip-text": description, "aria-label": description}, [
      icon(doc, AUDIENCE_ICONS[mode]),
      mode === "public" ? null : build(doc, "span", {text: audienceText})
    ]),
    group ? build(doc, "button", {
      type: "button",
      class: "chat-lens-repeat",
      "aria-pressed": String(!entry.collapsed),
      "data-tooltip-text": t("CHATLENS.Repeat.Tooltip", {count: group.ids.length, first: clock.full(group.first), last: clock.full(group.last)}),
      text: t("CHATLENS.Repeat.Count", {count: group.ids.length})
    }) : null,
    build(doc, "time", {class: "chat-lens-time", datetime: clock.iso(record.timestamp), "data-tooltip-text": clock.full(record.timestamp), text: clock.clock(record.timestamp)})
  ]);
}

/** Add or refresh the meta line of one card; rebuilt only when its facts change. */
export function decorateMessage(li, record, entry, context) {
  setAttribute(li, "data-chat-lens-kind", record.kind);
  setAttribute(li, "data-chat-lens-audience", record.audience.mode);
  const group = entry?.group ?? null;
  const key = [
    record.kind, record.audience.mode, recipientNames(record, context), record.timestamp,
    group ? `${group.ids.length}:${group.first}:${group.last}:${entry.collapsed}` : ""
  ].join("|");
  const existing = li.querySelector(":scope > .chat-lens-meta");
  if (existing?.dataset.key === key) return;
  const meta = buildMeta(li.ownerDocument, record, entry, context);
  meta.dataset.key = key;
  if (existing) existing.replaceWith(meta);
  else {
    const header = li.querySelector(":scope > .message-header");
    if (header) header.after(meta);
    else li.prepend(meta);
  }
}

/**
 * Mark a card as the start of a section and label it with the section's date and time.
 * The label is an element of its own: systems already style the card's pseudo-elements.
 */
export function setSection(li, label) {
  setAttribute(li, SECTION, label !== null);
  const existing = li.querySelector(":scope > .chat-lens-section");
  if (label === null) {
    existing?.remove();
    return;
  }
  if (existing?.textContent === label) return;
  const node = existing ?? li.appendChild(build(li.ownerDocument, "div", {class: "chat-lens-section", "aria-hidden": "true"}));
  node.textContent = label;
}

export class LogView {
  /**
   * @param {import("./controller.mjs").ChatLens} lens
   * @param {object} options
   * @param {HTMLElement} options.root             Element containing the `.chat-log` list.
   * @param {object|null} [options.app]            The ChatLog application, for loading earlier batches.
   * @param {boolean} [options.notifications]      Decorate only: no bar, hiding, or sections.
   * @param {ViewContext} options.context
   */
  constructor(lens, {root, app = null, notifications = false, context}) {
    this.lens = lens;
    this.root = root;
    this.app = app;
    this.notifications = notifications;
    this.context = context;
    this.log = root.querySelector(".chat-log");
    this.scroll = root.querySelector(".chat-scroll");
    this.bar = null;
    this.observer = new root.ownerDocument.defaultView.MutationObserver(() => this.apply());
  }

  #searchTimer = null;
  #loading = false;

  get connected() {
    return this.lens.views.has(this);
  }

  connect() {
    if (!this.log) return false;
    if (!this.notifications) this.bar = this.#insertBar();
    this.observer.observe(this.log, {childList: true});
    this.log.addEventListener("click", this.#onClickLog);
    this.lens.views.add(this);
    this.apply();
    return true;
  }

  disconnect() {
    this.observer.disconnect();
    this.log?.removeEventListener("click", this.#onClickLog);
    clearTimeout(this.#searchTimer);
    this.lens.views.delete(this);
  }

  /**
   * Bring the rendered cards and the bar in line with the lens.
   * @param {object} [options]
   * @param {"bottom"|"top"} [options.scroll]  Scroll the log after applying a new filter.
   */
  apply({scroll} = {}) {
    const model = this.lens.model();
    const shown = [];
    for (const li of this.log.children) {
      const record = model.records.get(li.dataset?.messageId);
      if (!record) continue;
      const entry = model.lens.entries.get(record.id) ?? null;
      decorateMessage(li, record, entry, this.context);
      if (this.notifications) continue;
      setAttribute(li, HIDDEN, !entry?.shown);
      if (entry?.shown) shown.push([li, record]);
      else setSection(li, null);
    }
    if (this.notifications) return;

    const {clock} = this.context;
    const starts = sectionStarts(shown.map(([, record]) => record), clock.day);
    for (const [li, record] of shown) setSection(li, starts.has(record.id) ? clock.section(record.timestamp) : null);
    this.#updateBar(model);
    if (scroll && this.scroll) this.scroll.scrollTop = scroll === "top" ? 0 : this.scroll.scrollHeight;
  }

  /** Count shown messages older than the earliest rendered card. */
  unloadedCount(model = this.lens.model()) {
    const first = this.#earliestRenderedIndex(model);
    let count = 0;
    for (let index = 0; index < first; index++) if (model.lens.entries.get(model.list[index].id)?.shown) count++;
    return count;
  }

  /** Render earlier batches through the chat log until every shown match is on screen. */
  async loadEarlier() {
    if (this.#loading || !this.app?.renderBatch) return;
    this.#loading = true;
    this.#updateBar(this.lens.model());
    try {
      let idle = 0;
      while (this.connected && this.unloadedCount() && (idle < LOAD_IDLE_LIMIT)) {
        const before = this.#earliestRenderedIndex();
        await this.app.renderBatch(this.context.batchSize());
        if (this.#earliestRenderedIndex() < before) idle = 0;
        else {
          idle++;
          await new Promise(resolve => setTimeout(resolve, LOAD_RETRY_DELAY));
        }
      }
    } finally {
      this.#loading = false;
    }
    if (this.connected) this.apply({scroll: "top"});
  }

  /** Collection index of the earliest rendered card, or the collection length when none is rendered. */
  #earliestRenderedIndex(model = this.lens.model()) {
    for (const li of this.log.children) {
      const index = model.index.get(li.dataset?.messageId);
      if (index !== undefined) return index;
    }
    return model.list.length;
  }

  /** Insert the bar just before the log's scroll area, whose parent differs between the sidebar and a popout window. */
  #insertBar() {
    const anchor = this.scroll ?? this.log;
    anchor.parentElement.querySelector(":scope > .chat-lens-bar")?.remove();
    const doc = this.root.ownerDocument;
    const {t} = this.context;
    const chips = ["all", ...KINDS].map(kind => build(doc, "button", {
      type: "button", class: "chat-lens-chip", "data-lens-kind": kind, "aria-pressed": "false"
    }, [
      build(doc, "span", {class: "chat-lens-chip-label", text: t(`CHATLENS.Filter.${kind}`)}),
      build(doc, "span", {class: "chat-lens-chip-count", text: "0"})
    ]));
    const search = build(doc, "input", {
      type: "search", class: "chat-lens-search", placeholder: t("CHATLENS.Filter.Search"),
      "aria-label": t("CHATLENS.Filter.Search"), autocomplete: "off", spellcheck: "false"
    });
    const toggle = (name, classes, label) => build(doc, "button", {
      type: "button", class: "chat-lens-toggle", "data-lens-toggle": name,
      "aria-pressed": "false", "aria-label": t(label), "data-tooltip-text": t(label)
    }, [icon(doc, classes)]);
    const bar = build(doc, "div", {class: "chat-lens-bar", role: "toolbar", "aria-label": t("CHATLENS.Bar.Label")}, [
      build(doc, "div", {class: "chat-lens-kinds", role: "group", "aria-label": t("CHATLENS.Bar.Kinds")}, chips),
      build(doc, "div", {class: "chat-lens-tools"}, [
        search,
        toggle("privateOnly", "fa-solid fa-lock", "CHATLENS.Filter.PrivateOnly"),
        toggle("merge", "fa-solid fa-clone", "CHATLENS.Filter.Merge")
      ]),
      build(doc, "div", {class: "chat-lens-status"}, [
        build(doc, "span", {class: "chat-lens-summary", role: "status"}),
        build(doc, "button", {type: "button", class: "chat-lens-command", "data-lens-command": "loadEarlier", hidden: true}),
        build(doc, "button", {type: "button", class: "chat-lens-command", "data-lens-command": "reset", hidden: true, text: t("CHATLENS.Status.Reset")})
      ])
    ]);
    bar.addEventListener("click", this.#onClickBar);
    search.addEventListener("input", this.#onSearchInput);
    search.addEventListener("keydown", this.#onSearchKeydown);
    anchor.before(bar);
    return bar;
  }

  #updateBar(model) {
    const bar = this.bar;
    if (!bar) return;
    const {state} = this.lens;
    const {t} = this.context;
    const {counts, shown, total, merged} = model.lens;
    for (const chip of bar.querySelectorAll("[data-lens-kind]")) {
      const kind = chip.dataset.lensKind;
      const pressed = kind === "all" ? !state.kinds.size : state.kinds.has(kind);
      setAttribute(chip, "aria-pressed", String(pressed));
      const count = chip.querySelector(".chat-lens-chip-count");
      const text = String(counts[kind] ?? 0);
      if (count.textContent !== text) count.textContent = text;
      chip.classList.toggle("empty", !counts[kind]);
    }
    const search = bar.querySelector(".chat-lens-search");
    if ((search.value !== state.query) && (search.ownerDocument.activeElement !== search)) search.value = state.query;
    for (const toggle of bar.querySelectorAll("[data-lens-toggle]")) {
      setAttribute(toggle, "aria-pressed", String(Boolean(state[toggle.dataset.lensToggle])));
    }

    const filtering = isFiltering(state);
    bar.classList.toggle("filtering", filtering);
    const summary = bar.querySelector(".chat-lens-summary");
    const parts = [(total && !shown) ? t("CHATLENS.Status.Empty", {total}) : t("CHATLENS.Status.Shown", {shown, total})];
    if (merged) parts.push(t("CHATLENS.Status.Merged", {count: merged}));
    const text = parts.join(" · ");
    if (summary.textContent !== text) summary.textContent = text;

    const unloaded = this.unloadedCount(model);
    const load = bar.querySelector('[data-lens-command="loadEarlier"]');
    load.hidden = !unloaded && !this.#loading;
    load.disabled = this.#loading;
    const loadText = this.#loading ? t("CHATLENS.Status.Loading") : t("CHATLENS.Status.LoadEarlier", {count: unloaded});
    if (load.textContent !== loadText) load.textContent = loadText;
    bar.querySelector('[data-lens-command="reset"]').hidden = !filtering;
  }

  #onClickBar = event => {
    const target = event.target.closest("button");
    if (!target || !this.bar.contains(target)) return;
    const {lensKind, lensToggle, lensCommand} = target.dataset;
    if (lensKind) this.lens.update(state => toggleKind(state, lensKind), {scroll: "bottom"});
    else if (lensToggle) this.lens.update(state => {
      state[lensToggle] = !state[lensToggle];
    }, {scroll: "bottom"});
    else if (lensCommand === "reset") this.lens.update(resetFilters, {scroll: "bottom"});
    else if (lensCommand === "loadEarlier") void this.loadEarlier();
  };

  #onSearchInput = event => {
    const query = event.target.value;
    clearTimeout(this.#searchTimer);
    this.#searchTimer = setTimeout(() => this.lens.update(state => {
      state.query = query;
    }, {scroll: "bottom"}), SEARCH_DELAY);
  };

  #onSearchKeydown = event => {
    if ((event.key !== "Escape") || !event.target.value) return;
    event.preventDefault();
    event.stopPropagation();
    event.target.value = "";
    clearTimeout(this.#searchTimer);
    this.lens.update(state => {
      state.query = "";
    }, {scroll: "bottom"});
  };

  #onClickLog = event => {
    const button = event.target.closest(".chat-lens-repeat");
    if (!button) return;
    event.preventDefault();
    event.stopPropagation();
    const signature = this.lens.model().records.get(button.closest("[data-message-id]")?.dataset.messageId)?.signature;
    if (!signature) return;
    this.lens.update(state => {
      if (state.expanded.has(signature)) state.expanded.delete(signature);
      else state.expanded.add(signature);
    });
  };
}
