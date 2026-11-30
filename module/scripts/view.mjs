// @ts-check
/**
 * LogView binds the lens to one rendered chat log: the sidebar log, its popout, or the
 * notification stack. It only adds attributes and a meta line to cards the chat log rendered,
 * and inserts a filter bar beside the log; the log's own structure and rendering stay native.
 */
import {AUDIENCE_FILTERS, AUDIENCE_ICONS, KIND_ICONS, KINDS} from "./constants.mjs";
import {
  activeFilterCount, isFiltering, resetFilters, sectionStarts,
  setAudienceFilter, toggleExcludeNotice, toggleKind, togglePrivateQuick, toggleSenderQuery
} from "./lens.mjs";

/** @typedef {import('../../types/chat-lens.d.ts').AudienceFilter} AudienceFilter */
/** @typedef {import('../../types/chat-lens.d.ts').ChatClock} ChatClock */
/** @typedef {import('../../types/chat-lens.d.ts').ChatLensModel} ChatLensModel */
/** @typedef {import('../../types/chat-lens.d.ts').MessageKind} MessageKind */
/** @typedef {import('../../types/chat-lens.d.ts').MessageRecord} MessageRecord */
/** @typedef {import('../../types/chat-lens.d.ts').RepeatGroup} RepeatGroup */

const HIDDEN = "data-chat-lens-hidden";
const SECTION = "data-chat-lens-section";
const STACKED = "data-chat-lens-stacked";
const SEARCH_DELAY = 150;
export const LOAD_IDLE_LIMIT = 10;
const LOAD_RETRY_DELAY = 100;

/**
 * @param {string} value
 * @returns {value is MessageKind}
 */
const isMessageKind = value => KINDS.includes(/** @type {MessageKind} */ (value));

/**
 * @param {string} value
 * @returns {value is AudienceFilter}
 */
const isAudienceFilter = value => AUDIENCE_FILTERS.includes(/** @type {AudienceFilter} */ (value));

/**
 * @typedef {object} ViewContext
 * @property {(key: string, data?: Record<string, unknown>) => string} t       Localize, formatting when data is given.
 * @property {ChatClock} clock
 * @property {() => number} batchSize                           Messages per chat log batch.
 * @property {(messageId: string) => void} [onOpenDetails]      Open message details inspector.
 */

/**
 * @template {keyof HTMLElementTagNameMap} K
 * @param {Document} doc
 * @param {K} tag
 * @param {Record<string, string | boolean | null | undefined>} [attributes]
 * @param {(Node | null | undefined)[]} [children]
 * @returns {HTMLElementTagNameMap[K]}
 */
function build(doc, tag, attributes = {}, children = []) {
  const node = doc.createElement(tag);
  for (const [name, value] of Object.entries(attributes)) {
    if ((value === null) || (value === undefined) || (value === false)) continue;
    if (name === "text") node.textContent = value === true ? "" : String(value);
    else node.setAttribute(name, value === true ? "" : String(value));
  }
  for (const child of children) if (child) node.append(child);
  return node;
}

/**
 * @param {Document} doc
 * @param {string} classes
 */
const icon = (doc, classes) => build(doc, "i", {class: classes, inert: true});

/**
 * @param {Element} node
 * @param {string} name
 * @param {string | boolean | null | undefined} value
 */
function setAttribute(node, name, value) {
  if ((value === null) || (value === undefined) || (value === false)) {
    if (node.hasAttribute(name)) node.removeAttribute(name);
  } else {
    const text = value === true ? "" : String(value);
    if (node.getAttribute(name) !== text) node.setAttribute(name, text);
  }
}

/**
 * @param {MessageRecord} record
 * @param {ViewContext} context
 * @returns {string}
 */
export function recipientNames(record, context) {
  return record.audience.recipients.map(recipient => recipient.name ?? context.t("CHATLENS.Audience.UnknownRecipient")).join(", ");
}

/**
 * Describe who can read a record, e.g. "GM only: Gamemaster, Player2".
 * @param {MessageRecord} record
 * @param {ViewContext} context
 * @returns {string}
 */
export function audienceDescription(record, context) {
  const label = context.t(`CHATLENS.Audience.${record.audience.mode}`);
  const names = recipientNames(record, context);
  return names ? context.t("CHATLENS.Audience.With", {label, names}) : label;
}

/**
 * Build the meta line for one card.
 * @param {Document} doc
 * @param {MessageRecord} record
 * @param {{group: RepeatGroup|null, collapsed: boolean}|null} entry
 * @param {ViewContext} context
 * @param {object} [options]
 * @param {boolean} [options.interactive]
 */
export function buildMeta(doc, record, entry, context, {interactive = true} = {}) {
  const {t, clock} = context;
  const mode = record.audience.mode;
  const kindLabel = t(`CHATLENS.Kind.${record.kind}`);
  const audienceText = mode === "whisper" ? recipientNames(record, context) : t(`CHATLENS.Audience.${mode}`);
  const description = audienceDescription(record, context);
  const group = entry?.group ?? null;

  /** @type {Record<string, string | boolean | null | undefined>} */
  const kindAttrs = {class: "chat-lens-kind", "data-kind": record.kind};
  if (interactive) {
    kindAttrs.type = "button";
    kindAttrs["data-lens-card-kind"] = record.kind;
    kindAttrs["data-tooltip-text"] = t("CHATLENS.Card.FilterKind", {kind: kindLabel});
  }
  const kindNode = build(doc, interactive ? "button" : "span", kindAttrs, [
    build(doc, "span", {class: "chat-lens-kind-dot", "aria-hidden": "true"}),
    build(doc, "span", {text: kindLabel})
  ]);

  let audienceNode = null;
  if (mode !== "public") {
    /** @type {Record<string, string | boolean | null | undefined>} */
    const audAttrs = {
      class: "chat-lens-audience",
      "data-audience": mode,
      "data-tooltip-text": interactive ? t("CHATLENS.Card.FilterAudience", {audience: description}) : description,
      "aria-label": description
    };
    if (interactive) {
      audAttrs.type = "button";
      audAttrs["data-lens-card-audience"] = mode === "self" ? "nonpublic" : mode;
    }
    audienceNode = build(doc, interactive ? "button" : "span", audAttrs, [
      icon(doc, AUDIENCE_ICONS[mode]),
      build(doc, "span", {text: audienceText})
    ]);
  }

  let repeatNode = null;
  if (entry && group) {
    const index = group.ids.indexOf(record.id) + 1;
    const repeatText = entry.collapsed
      ? t("CHATLENS.Repeat.Collapsed", {count: group.ids.length})
      : t("CHATLENS.Repeat.Expanded", {index, count: group.ids.length});
    repeatNode = build(doc, "button", {
      type: "button",
      class: "chat-lens-repeat",
      "aria-pressed": String(!entry.collapsed),
      "data-tooltip-text": t("CHATLENS.Repeat.Tooltip", {
        count: group.ids.length, first: clock.full(group.first), last: clock.full(group.last)
      })
    }, [
      build(doc, "span", {text: repeatText}),
      icon(doc, "fa-solid fa-chevron-down")
    ]);
  }

  const quickActions = interactive ? build(doc, "span", {class: "chat-lens-card-actions"}, [
    build(doc, "button", {
      type: "button",
      class: "chat-lens-card-action",
      "data-lens-card-sender": record.alias,
      "data-tooltip-text": t("CHATLENS.Card.FilterSender", {name: record.alias}),
      "aria-label": t("CHATLENS.Card.FilterSender", {name: record.alias})
    }, [icon(doc, "fa-solid fa-filter")]),
    context.onOpenDetails ? build(doc, "button", {
      type: "button",
      class: "chat-lens-card-action",
      "data-lens-card-details": record.id,
      "data-tooltip-text": t("CHATLENS.Card.Inspect"),
      "aria-label": t("CHATLENS.Card.Inspect")
    }, [icon(doc, "fa-solid fa-circle-info")]) : null
  ]) : null;

  const endCluster = build(doc, "span", {class: "chat-lens-meta-end"}, [
    quickActions,
    build(doc, "time", {
      class: "chat-lens-time",
      datetime: clock.iso(record.timestamp),
      "data-tooltip-text": clock.full(record.timestamp),
      text: clock.clock(record.timestamp)
    })
  ]);

  return build(doc, "div", {class: "chat-lens-meta"}, [kindNode, audienceNode, repeatNode, endCluster]);
}

/**
 * Add or refresh the meta line of one card; rebuilt only when its facts change.
 * @param {HTMLElement} li
 * @param {MessageRecord} record
 * @param {{group: RepeatGroup|null, collapsed: boolean}|null} entry
 * @param {ViewContext} context
 * @param {{ interactive?: boolean }} [options]
 */
export function decorateMessage(li, record, entry, context, {interactive = true} = {}) {
  setAttribute(li, "data-chat-lens-kind", record.kind);
  setAttribute(li, "data-chat-lens-audience", record.audience.mode);
  const group = entry?.group ?? null;
  const stacked = Boolean(interactive && entry && group && entry.collapsed);
  setAttribute(li, STACKED, stacked ? "true" : false);
  const index = group ? group.ids.indexOf(record.id) + 1 : 0;
  const key = [
    interactive ? "1" : "0", record.kind, record.audience.mode, recipientNames(record, context),
    record.alias, record.timestamp, context.onOpenDetails ? "1" : "0",
    entry && group ? `${index}:${group.ids.length}:${group.first}:${group.last}:${entry.collapsed}` : ""
  ].join("|");
  const existing = /** @type {HTMLElement | null} */ (li.querySelector(":scope > .chat-lens-meta"));
  if (existing?.dataset.key === key) return;
  const meta = buildMeta(li.ownerDocument, record, entry, context, {interactive});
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
 * @param {HTMLElement} li
 * @param {string | null} label
 */
export function setSection(li, label) {
  setAttribute(li, SECTION, label !== null);
  const existing = li.querySelector(":scope > .chat-lens-section");
  if (label === null) {
    existing?.remove();
    return;
  }
  const existingSpan = existing?.querySelector(":scope > .chat-lens-section-label");
  if (existingSpan?.textContent === label) return;
  const node = existing ?? li.appendChild(build(li.ownerDocument, "div", {class: "chat-lens-section", "aria-hidden": "true"}, [
    build(li.ownerDocument, "span", {class: "chat-lens-section-label"})
  ]));
  const span = node.querySelector(":scope > .chat-lens-section-label");
  if (span) span.textContent = label;
}

/**
 * Returned only to Foundry's synchronous `#onScrollLog` call so its `.then()`
 * does not snap `scrollTop = top.offsetTop` on hidden or section-margined cards.
 * Does not retain callbacks.
 * @type {{ then(): unknown }}
 */
const NOOP_THENABLE = {
  then() {
    return NOOP_THENABLE;
  }
};

/**
 * Anchor card's border-box top in scroll-content coordinates (invariant to user scrolling).
 * @param {HTMLElement} anchor
 * @param {HTMLElement} scroll
 * @returns {number}
 */
function anchorContentTop(anchor, scroll) {
  return anchor.getBoundingClientRect().top - scroll.getBoundingClientRect().top + scroll.scrollTop;
}

export class LogView {
  /**
   * @param {import("./controller.mjs").ChatLens} lens
   * @param {object} options
   * @param {HTMLElement} options.root             Element containing the `.chat-log` list.
   * @param {{ renderBatch?: (size: number) => Promise<unknown> | unknown } | null} [options.app]            The ChatLog application, for loading earlier batches.
   * @param {boolean} [options.notifications]      Decorate only: no bar, hiding, or sections.
   * @param {ViewContext} options.context
   */
  constructor(lens, {root, app = null, notifications = false, context}) {
    this.lens = lens;
    this.root = root;
    this.app = app;
    this.notifications = notifications;
    this.context = context;
    /** @type {HTMLElement | null} */
    this.log = root.querySelector(".chat-log");
    /** @type {HTMLElement | null} */
    this.scroll = root.querySelector(".chat-scroll");
    /** @type {HTMLElement | null} */
    this.bar = null;
    const Observer = root.ownerDocument.defaultView?.MutationObserver ?? MutationObserver;
    this.observer = new Observer(() => this.apply());
  }

  /** @type {ReturnType<typeof setTimeout> | undefined} */
  #searchTimer;
  #loading = false;
  #scrollBatchLoading = false;
  #drawerOpen = false;
  #lastShownCount = 0;
  /** @type {number | null} */
  #lastScrollTop = null;
  /** @type {{ scrollingUp: boolean, scrollTop: number } | null} */
  #scrollDispatch = null;
  /** @type {ReturnType<typeof setTimeout> | undefined} */
  #scrollResetTimer;
  /** @type {((size: number) => Promise<unknown> | unknown) | null} */
  #originalRenderBatch = null;
  /** @type {((size: number) => Promise<unknown> | unknown) | null} */
  #wrappedRenderBatch = null;
  #hadOwnRenderBatch = false;
  /** @type {ResizeObserver | null} */
  #resizeObserver = null;

  get connected() {
    return this.lens.views.has(this);
  }

  connect() {
    if (!this.log) return false;
    if (!this.notifications) {
      this.bar = this.#insertBar();
      this.log.addEventListener("click", this.#onClickLog);
      this.#lastScrollTop = this.scroll?.scrollTop ?? null;
      this.#installScrollGuard();
      this.#observeResize();
    }
    this.observer.observe(this.log, {childList: true});
    this.lens.views.add(this);
    this.apply();
    return true;
  }

  disconnect() {
    this.observer.disconnect();
    this.log?.removeEventListener("click", this.#onClickLog);
    this.#uninstallScrollGuard();
    this.#resizeObserver?.disconnect();
    this.#resizeObserver = null;
    this.#lastScrollTop = null;
    clearTimeout(this.#searchTimer);
    this.lens.views.delete(this);
  }

  /**
   * Bring the rendered cards and the bar in line with the lens.
   * @param {object} [options]
   * @param {"bottom"|"top"} [options.scroll]  Scroll the log after applying a new filter.
   */
  apply({scroll} = {}) {
    if (!this.log) return;
    const model = this.lens.model();
    /** @type {Array<[HTMLElement, MessageRecord]>} */
    const shown = [];
    for (const child of this.log.children) {
      const li = /** @type {HTMLElement} */ (child);
      const messageId = li.dataset?.messageId;
      const record = messageId ? model.records.get(messageId) : undefined;
      if (!record) continue;
      const entry = model.lens.entries.get(record.id) ?? null;
      decorateMessage(li, record, entry, this.context, {interactive: !this.notifications});
      if (this.notifications) continue;
      setAttribute(li, HIDDEN, !entry?.shown);
      if (entry?.shown) shown.push([li, record]);
      else setSection(li, null);
    }
    if (this.notifications) return;

    const {clock} = this.context;
    const starts = sectionStarts(shown.map(([, record]) => record), clock.day);
    for (const [li, record] of shown) setSection(li, starts.has(record.id) ? clock.section(record.timestamp) : null);
    this.#lastShownCount = shown.length;
    this.#updateBar(model, shown.length);
    if (scroll && this.scroll) {
      this.scroll.scrollTop = scroll === "top" ? 0 : this.scroll.scrollHeight;
      this.#lastScrollTop = this.scroll.scrollTop;
    }
    this.#syncOverflow();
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
    const renderBatch = (this.app?.renderBatch === this.#wrappedRenderBatch)
      ? this.#originalRenderBatch
      : this.app?.renderBatch;
    if (this.#loading || !this.app || !renderBatch) return;
    this.#loading = true;
    this.#updateBar(this.lens.model(), this.#lastShownCount);
    try {
      let idle = 0;
      while (this.connected && this.unloadedCount() && (idle < LOAD_IDLE_LIMIT)) {
        const before = this.#earliestRenderedIndex();
        await renderBatch.call(this.app, this.context.batchSize());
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

  /**
   * Intercept synchronous scroll-triggered `renderBatch` calls from Foundry's `#onScrollLog`
   * so `pct < 0.01` does not snap `scrollTop = top.offsetTop` on hidden or section-margined cards,
   * and anchor upward scroll batches on the first visible card instead.
   */
  #installScrollGuard() {
    if (!this.scroll) return;
    // `#onScrollStart` runs in root capture phase (strictly before `.chat-scroll` target phase)
    // and `#onScrollEnd` is registered after `ChatLog#_attachLogListeners` in target phase.
    this.root.addEventListener("scroll", this.#onScrollStart, {capture: true, passive: true});
    this.scroll.addEventListener("scroll", this.#onScrollEnd, {passive: true});
    if (this.app && (typeof this.app.renderBatch === "function") && !this.#wrappedRenderBatch) {
      this.#hadOwnRenderBatch = Object.prototype.hasOwnProperty.call(this.app, "renderBatch");
      this.#originalRenderBatch = this.app.renderBatch;
      this.#wrappedRenderBatch = size => this.#onRenderBatch(size);
      this.app.renderBatch = this.#wrappedRenderBatch;
    }
  }

  #uninstallScrollGuard() {
    this.root.removeEventListener("scroll", this.#onScrollStart, true);
    this.scroll?.removeEventListener("scroll", this.#onScrollEnd);
    this.#clearScrollDispatch();
    if (this.app && this.#originalRenderBatch && (this.app.renderBatch === this.#wrappedRenderBatch)) {
      if (this.#hadOwnRenderBatch) this.app.renderBatch = this.#originalRenderBatch;
      else delete this.app.renderBatch;
    }
    this.#originalRenderBatch = null;
    this.#wrappedRenderBatch = null;
    this.#hadOwnRenderBatch = false;
  }

  #observeResize() {
    this.#resizeObserver?.disconnect();
    this.#resizeObserver = null;
    if (!this.scroll || this.notifications) return;
    const Observer = this.root.ownerDocument.defaultView?.ResizeObserver
      ?? (typeof ResizeObserver !== "undefined" ? ResizeObserver : null);
    if (!Observer) return;
    this.#resizeObserver = new Observer(() => this.#syncOverflow());
    this.#resizeObserver.observe(this.scroll);
    if (this.log) this.#resizeObserver.observe(this.log);
  }

  #syncOverflow() {
    if (!this.scroll || this.notifications) return;
    this.scroll.classList.toggle("overflowed", this.scroll.scrollHeight > this.scroll.offsetHeight);
  }

  #clearScrollDispatch() {
    clearTimeout(this.#scrollResetTimer);
    this.#scrollResetTimer = undefined;
    this.#scrollDispatch = null;
  }

  /** @param {Event} event */
  #onScrollStart = event => {
    if ((event.target !== this.scroll) || !this.scroll) return;
    const scrollTop = this.scroll.scrollTop;
    const scrollingUp = (this.#lastScrollTop !== null) && (scrollTop < this.#lastScrollTop);
    this.#lastScrollTop = scrollTop;
    this.#scrollDispatch = {scrollingUp, scrollTop};
    // Native browser scroll dispatch drains microtasks between listeners, so clear in
    // `#onScrollEnd` (after Foundry's target listener) with a macrotask safety net.
    clearTimeout(this.#scrollResetTimer);
    this.#scrollResetTimer = setTimeout(() => {
      this.#scrollResetTimer = undefined;
      this.#scrollDispatch = null;
    }, 0);
  };

  /** @param {Event} event */
  #onScrollEnd = event => {
    if (event.target !== this.scroll) return;
    this.#clearScrollDispatch();
  };

  /** @param {number} size */
  #onRenderBatch(size) {
    if (!this.#scrollDispatch) return this.#originalRenderBatch?.call(this.app, size);
    const {scrollingUp} = this.#scrollDispatch;
    if (scrollingUp && !this.#loading && !this.#scrollBatchLoading && (this.unloadedCount() > 0)) {
      void this.#loadScrollBatch(size || this.context.batchSize());
    }
    return NOOP_THENABLE;
  }

  /** @param {number} size */
  async #loadScrollBatch(size) {
    if (this.#scrollBatchLoading || this.#loading || !this.app || !this.#originalRenderBatch || !this.scroll || !this.log) return;
    this.#scrollBatchLoading = true;
    const anchor = /** @type {HTMLElement | null} */ (this.log.querySelector(`:scope > .message:not([${HIDDEN}])`));
    const beforeTop = anchor ? anchorContentTop(anchor, this.scroll) : null;
    try {
      for (let step = 0; step < LOAD_IDLE_LIMIT; step++) {
        if (!this.connected || !this.unloadedCount()) break;
        const beforeEarliest = this.#earliestRenderedIndex();
        const beforeShown = this.#lastShownCount;
        await this.#originalRenderBatch.call(this.app, size);
        if (!this.connected) break;
        this.apply();
        if (this.#lastShownCount > beforeShown) break;
        if (this.#earliestRenderedIndex() >= beforeEarliest) break;
      }
      if (this.connected && anchor && (beforeTop !== null) && anchor.isConnected && !anchor.hasAttribute(HIDDEN)) {
        const delta = anchorContentTop(anchor, this.scroll) - beforeTop;
        if (Math.abs(delta) >= 1) {
          this.scroll.scrollTop = Math.max(0, this.scroll.scrollTop + delta);
          this.#lastScrollTop = this.scroll.scrollTop;
        }
      }
    } finally {
      this.#scrollBatchLoading = false;
      if (this.connected) this.#syncOverflow();
    }
  }

  /** Collection index of the earliest rendered card, or the collection length when none is rendered. */
  #earliestRenderedIndex(model = this.lens.model()) {
    if (!this.log) return model.list.length;
    for (const child of this.log.children) {
      const li = /** @type {HTMLElement} */ (child);
      const messageId = li.dataset?.messageId;
      const index = messageId ? model.index.get(messageId) : undefined;
      if (index !== undefined) return index;
    }
    return model.list.length;
  }

  /** Insert the bar just before the log's scroll area, whose parent differs between the sidebar and a popout window. */
  #insertBar() {
    const anchor = this.scroll ?? this.log;
    if (!anchor) return null;
    anchor.parentElement?.querySelector(":scope > .chat-lens-bar")?.remove();
    const doc = this.root.ownerDocument;
    const {t} = this.context;

    const search = build(doc, "input", {
      type: "text",
      role: "searchbox",
      class: "chat-lens-search",
      placeholder: t("CHATLENS.Filter.Search"),
      "aria-label": t("CHATLENS.Filter.Search"),
      autocomplete: "off",
      spellcheck: "false"
    });
    const clearSearch = build(doc, "button", {
      type: "button",
      class: "chat-lens-search-clear",
      "data-lens-command": "clearSearch",
      "aria-label": t("CHATLENS.Filter.ClearSearch"),
      "data-tooltip-text": t("CHATLENS.Filter.ClearSearch"),
      hidden: true
    }, [icon(doc, "fa-solid fa-xmark")]);

    const commandRow = build(doc, "div", {class: "chat-lens-command-row"}, [
      build(doc, "div", {class: "chat-lens-search-wrap"}, [
        icon(doc, "fa-solid fa-magnifying-glass"),
        search,
        clearSearch
      ]),
      build(doc, "button", {
        type: "button",
        class: "chat-lens-drawer-toggle",
        "data-lens-command": "toggleDrawer",
        "aria-expanded": "false",
        "data-tooltip-text": t("CHATLENS.Bar.DrawerTooltip")
      }, [
        icon(doc, "fa-solid fa-sliders"),
        build(doc, "span", {text: t("CHATLENS.Bar.DrawerToggle")}),
        build(doc, "span", {class: "chat-lens-badge", hidden: true, text: "0"})
      ]),
      build(doc, "button", {
        type: "button",
        class: "chat-lens-private-btn",
        "data-lens-command": "togglePrivate",
        "aria-pressed": "false",
        "aria-label": t("CHATLENS.Filter.PrivateOnly"),
        "data-tooltip-text": t("CHATLENS.Filter.PrivateOnly")
      }, [icon(doc, "fa-solid fa-lock")])
    ]);

    const kindGrid = build(doc, "div", {class: "chat-lens-kind-grid", role: "group", "aria-label": t("CHATLENS.Bar.Kinds")},
      KINDS.map(kind => build(doc, "button", {
        type: "button",
        class: "chat-lens-chip",
        "data-lens-kind": kind,
        "data-kind": kind,
        "aria-pressed": "false"
      }, [
        build(doc, "span", {class: "chat-lens-chip-main"}, [
          icon(doc, KIND_ICONS[kind]),
          build(doc, "span", {class: "chat-lens-chip-label", text: t(`CHATLENS.Filter.${kind}`)})
        ]),
        build(doc, "span", {class: "chat-lens-chip-count", text: "0"})
      ]))
    );

    const excludeToggle = build(doc, "label", {class: "chat-lens-exclude-toggle"}, [
      build(doc, "input", {type: "checkbox", class: "chat-lens-exclude-checkbox", "data-lens-exclude": "notice"}),
      build(doc, "span", {text: t("CHATLENS.Filter.ExcludeNotice")})
    ]);

    const audiencePills = build(doc, "div", {class: "chat-lens-audience-pills", role: "group", "aria-label": t("CHATLENS.Bar.Audience")},
      AUDIENCE_FILTERS.map(filter => build(doc, "button", {
        type: "button",
        class: "chat-lens-aud-pill",
        "data-lens-audience": filter,
        "aria-pressed": String(filter === "all"),
        text: t(`CHATLENS.AudienceFilter.${filter}`)
      }))
    );

    const drawer = build(doc, "div", {class: "chat-lens-drawer", hidden: true}, [
      build(doc, "div", {class: "chat-lens-drawer-section"}, [
        build(doc, "div", {class: "chat-lens-drawer-head"}, [
          build(doc, "span", {class: "chat-lens-drawer-title", text: t("CHATLENS.Bar.Kinds")}),
          excludeToggle
        ]),
        kindGrid
      ]),
      build(doc, "div", {class: "chat-lens-drawer-section"}, [
        build(doc, "div", {class: "chat-lens-drawer-head"}, [
          build(doc, "span", {class: "chat-lens-drawer-title", text: t("CHATLENS.Bar.Audience")})
        ]),
        audiencePills
      ]),
      build(doc, "div", {class: "chat-lens-drawer-row"}, [
        build(doc, "span", {class: "chat-lens-drawer-row-label", text: t("CHATLENS.Filter.Merge")}),
        build(doc, "button", {
          type: "button",
          class: "chat-lens-merge-pill",
          "data-lens-toggle": "merge",
          "aria-pressed": "true",
          text: t("CHATLENS.Filter.MergeOn")
        })
      ])
    ]);

    const status = build(doc, "div", {class: "chat-lens-status", hidden: true}, [
      build(doc, "span", {class: "chat-lens-summary", role: "status", hidden: true}),
      build(doc, "button", {
        type: "button",
        class: "chat-lens-merged-pill",
        "data-lens-command": "toggleMerge",
        "data-tooltip-text": t("CHATLENS.Status.MergedTooltip"),
        hidden: true
      }, [
        icon(doc, "fa-solid fa-layer-group"),
        build(doc, "span", {class: "chat-lens-merged-text"})
      ]),
      build(doc, "button", {
        type: "button",
        class: "chat-lens-command chat-lens-load-pill",
        "data-lens-command": "loadEarlier",
        hidden: true
      }),
      build(doc, "button", {
        type: "button",
        class: "chat-lens-command chat-lens-reset-link",
        "data-lens-command": "reset",
        hidden: true,
        text: t("CHATLENS.Status.Reset")
      })
    ]);

    const emptyBanner = build(doc, "div", {class: "chat-lens-empty-banner", hidden: true}, [
      build(doc, "div", {class: "chat-lens-empty-title", text: t("CHATLENS.Empty.Title")}),
      build(doc, "div", {class: "chat-lens-empty-row"}, [
        build(doc, "span", {class: "chat-lens-empty-hint"}),
        build(doc, "button", {type: "button", class: "chat-lens-empty-action"})
      ])
    ]);

    const bar = build(doc, "div", {class: "chat-lens-bar", role: "toolbar", "aria-label": t("CHATLENS.Bar.Label")}, [
      commandRow,
      drawer,
      status,
      emptyBanner
    ]);
    bar.addEventListener("click", this.#onClickBar);
    bar.addEventListener("change", this.#onChangeBar);
    search.addEventListener("input", this.#onSearchInput);
    search.addEventListener("keydown", this.#onSearchKeydown);
    anchor.before(bar);
    return bar;
  }

  /** @param {ChatLensModel} model */
  #updateBar(model, shownRendered = this.#lastShownCount) {
    const bar = this.bar;
    if (!bar) return;
    const {state} = this.lens;
    const {t} = this.context;
    const {counts, shown, total, merged} = model.lens;

    const search = /** @type {HTMLInputElement | null} */ (bar.querySelector(".chat-lens-search"));
    if (search && (search.value !== state.query) && (search.ownerDocument.activeElement !== search)) search.value = state.query;
    const clearSearchBtn = /** @type {HTMLButtonElement | null} */ (bar.querySelector('[data-lens-command="clearSearch"]'));
    if (clearSearchBtn && search) clearSearchBtn.hidden = !search.value;

    const badgeCount = activeFilterCount(state);
    const drawer = /** @type {HTMLElement | null} */ (bar.querySelector(".chat-lens-drawer"));
    if (drawer) drawer.hidden = !this.#drawerOpen;
    const drawerToggle = /** @type {HTMLButtonElement | null} */ (bar.querySelector('[data-lens-command="toggleDrawer"]'));
    if (drawerToggle) {
      setAttribute(drawerToggle, "aria-expanded", String(this.#drawerOpen));
      drawerToggle.classList.toggle("is-active", this.#drawerOpen || badgeCount > 0);
      const badge = /** @type {HTMLElement | null} */ (drawerToggle.querySelector(".chat-lens-badge"));
      if (badge) {
        badge.hidden = !badgeCount;
        badge.textContent = String(badgeCount);
      }
    }

    const privateBtn = bar.querySelector('[data-lens-command="togglePrivate"]');
    if (privateBtn) setAttribute(privateBtn, "aria-pressed", String(state.audience !== "all"));

    const excludeBox = /** @type {HTMLInputElement | null} */ (bar.querySelector('[data-lens-exclude="notice"]'));
    if (excludeBox) excludeBox.checked = Boolean(state.excludeNotice);

    for (const node of bar.querySelectorAll("[data-lens-kind]")) {
      const chip = /** @type {HTMLElement} */ (node);
      const kind = chip.dataset.lensKind;
      if (!kind || !isMessageKind(kind)) continue;
      setAttribute(chip, "aria-pressed", String(state.kinds.has(kind)));
      const count = chip.querySelector(".chat-lens-chip-count");
      const text = String(counts[kind] ?? 0);
      if (count && (count.textContent !== text)) count.textContent = text;
      chip.classList.toggle("empty", !counts[kind]);
    }

    for (const node of bar.querySelectorAll("[data-lens-audience]")) {
      const pill = /** @type {HTMLElement} */ (node);
      setAttribute(pill, "aria-pressed", String(state.audience === pill.dataset.lensAudience));
    }

    const mergePill = /** @type {HTMLButtonElement | null} */ (bar.querySelector('[data-lens-toggle="merge"]'));
    if (mergePill) {
      setAttribute(mergePill, "aria-pressed", String(Boolean(state.merge)));
      const mergeLabel = state.merge ? t("CHATLENS.Filter.MergeOn") : t("CHATLENS.Filter.MergeOff");
      if (mergePill.textContent !== mergeLabel) mergePill.textContent = mergeLabel;
    }

    const filtering = isFiltering(state);
    bar.classList.toggle("filtering", filtering);
    const unloaded = this.unloadedCount(model);

    const summary = /** @type {HTMLElement | null} */ (bar.querySelector(".chat-lens-summary"));
    if (summary) {
      summary.hidden = !filtering;
      if (filtering) {
        const summaryText = (total && !shown) ? t("CHATLENS.Status.Empty", {total}) : t("CHATLENS.Status.Shown", {shown, total});
        if (summary.textContent !== summaryText) summary.textContent = summaryText;
      }
    }

    const mergedPill = /** @type {HTMLButtonElement | null} */ (bar.querySelector('[data-lens-command="toggleMerge"]'));
    if (mergedPill) {
      mergedPill.hidden = !merged;
      if (merged) {
        const mergedText = t("CHATLENS.Status.Merged", {count: merged});
        const span = mergedPill.querySelector(".chat-lens-merged-text");
        if (span && (span.textContent !== mergedText)) span.textContent = mergedText;
      }
    }

    const load = /** @type {HTMLButtonElement | null} */ (bar.querySelector('[data-lens-command="loadEarlier"]'));
    if (load) {
      load.hidden = !unloaded && !this.#loading;
      load.disabled = this.#loading;
      const loadText = this.#loading ? t("CHATLENS.Status.Loading") : t("CHATLENS.Status.LoadEarlier", {count: unloaded});
      if (load.textContent !== loadText) load.textContent = loadText;
    }

    const resetBtn = /** @type {HTMLButtonElement | null} */ (bar.querySelector('[data-lens-command="reset"]'));
    if (resetBtn) resetBtn.hidden = !filtering;
    const statusRow = /** @type {HTMLElement | null} */ (bar.querySelector(".chat-lens-status"));
    if (statusRow) statusRow.hidden = !filtering && !merged && !unloaded && !this.#loading;

    const banner = /** @type {HTMLElement | null} */ (bar.querySelector(".chat-lens-empty-banner"));
    const showBanner = (shownRendered === 0) && (total > 0);
    if (banner) {
      banner.hidden = !showBanner;
      if (showBanner) {
        const hint = banner.querySelector(".chat-lens-empty-hint");
        const action = /** @type {HTMLButtonElement | null} */ (banner.querySelector(".chat-lens-empty-action"));
        if (hint && action) {
          if (unloaded > 0) {
            hint.textContent = t("CHATLENS.Empty.Unloaded", {count: unloaded});
            action.dataset.lensCommand = "loadEarlier";
            action.disabled = this.#loading;
            action.classList.add("is-primary");
            action.textContent = this.#loading ? t("CHATLENS.Status.Loading") : t("CHATLENS.Empty.LoadNow");
          } else {
            hint.textContent = t("CHATLENS.Empty.Total", {total});
            action.dataset.lensCommand = "reset";
            action.disabled = false;
            action.classList.remove("is-primary");
            action.textContent = t("CHATLENS.Status.Reset");
          }
        }
      }
    }
  }

  /** @param {Event} event */
  #onClickBar = event => {
    const target = /** @type {Element | null} */ (event.target)?.closest?.("button");
    if (!target || !this.bar?.contains(target)) return;
    const {lensKind, lensAudience, lensToggle, lensCommand} = target.dataset;
    if (lensKind && isMessageKind(lensKind)) this.lens.update(state => toggleKind(state, lensKind), {scroll: "bottom"});
    else if (lensAudience && isAudienceFilter(lensAudience)) this.lens.update(state => setAudienceFilter(state, lensAudience), {scroll: "bottom"});
    else if (lensToggle === "merge") this.lens.update(state => {
      state.merge = !state.merge;
    }, {scroll: "bottom"});
    else if (lensCommand === "toggleDrawer") {
      this.#drawerOpen = !this.#drawerOpen;
      this.#updateBar(this.lens.model(), this.#lastShownCount);
      this.#syncOverflow();
    } else if (lensCommand === "togglePrivate") this.lens.update(togglePrivateQuick, {scroll: "bottom"});
    else if (lensCommand === "toggleMerge") this.lens.update(state => {
      state.merge = !state.merge;
    }, {scroll: "bottom"});
    else if (lensCommand === "clearSearch") {
      const search = /** @type {HTMLInputElement | null} */ (this.bar.querySelector(".chat-lens-search"));
      if (search) search.value = "";
      clearTimeout(this.#searchTimer);
      this.lens.update(state => {
        state.query = "";
      }, {scroll: "bottom"});
      search?.focus();
    } else if (lensCommand === "reset") this.lens.update(resetFilters, {scroll: "bottom"});
    else if (lensCommand === "loadEarlier") void this.loadEarlier();
  };

  /** @param {Event} event */
  #onChangeBar = event => {
    const input = /** @type {Element | null} */ (event.target)?.closest?.('[data-lens-exclude="notice"]');
    if (!input || !this.bar?.contains(input)) return;
    this.lens.update(toggleExcludeNotice, {scroll: "bottom"});
  };

  /** @param {Event} event */
  #onSearchInput = event => {
    const target = /** @type {HTMLInputElement | null} */ (event.target);
    if (!target) return;
    const query = target.value;
    const clear = /** @type {HTMLButtonElement | null} */ (this.bar?.querySelector('[data-lens-command="clearSearch"]'));
    if (clear) clear.hidden = !query;
    clearTimeout(this.#searchTimer);
    this.#searchTimer = setTimeout(() => this.lens.update(state => {
      state.query = query;
    }, {scroll: "bottom"}), SEARCH_DELAY);
  };

  /** @param {KeyboardEvent} event */
  #onSearchKeydown = event => {
    const target = /** @type {HTMLInputElement | null} */ (event.target);
    if (!target || (event.key !== "Escape") || !target.value) return;
    event.preventDefault();
    event.stopPropagation();
    target.value = "";
    const clear = /** @type {HTMLButtonElement | null} */ (this.bar?.querySelector('[data-lens-command="clearSearch"]'));
    if (clear) clear.hidden = true;
    clearTimeout(this.#searchTimer);
    this.lens.update(state => {
      state.query = "";
    }, {scroll: "bottom"});
  };

  /** @param {Event} event */
  #onClickLog = event => {
    const button = /** @type {Element | null} */ (event.target)?.closest?.("button");
    if (!button || !this.log?.contains(button)) return;

    if (button.classList.contains("chat-lens-repeat")) {
      event.preventDefault();
      event.stopImmediatePropagation();
      const card = /** @type {HTMLElement | null} */ (button.closest("[data-message-id]"));
      const msgId = card?.dataset?.messageId;
      const signature = msgId ? this.lens.model().records.get(msgId)?.signature : undefined;
      if (!signature) return;
      this.lens.update(state => {
        if (state.expanded.has(signature)) state.expanded.delete(signature);
        else state.expanded.add(signature);
      });
      return;
    }

    const {lensCardKind, lensCardAudience, lensCardSender, lensCardDetails} = button.dataset;
    if (lensCardKind && isMessageKind(lensCardKind)) {
      event.preventDefault();
      event.stopImmediatePropagation();
      this.lens.update(state => toggleKind(state, lensCardKind), {scroll: "bottom"});
    } else if (lensCardAudience && isAudienceFilter(lensCardAudience)) {
      event.preventDefault();
      event.stopImmediatePropagation();
      this.lens.update(state => setAudienceFilter(state, lensCardAudience), {scroll: "bottom"});
    } else if (lensCardSender) {
      event.preventDefault();
      event.stopImmediatePropagation();
      this.lens.update(state => toggleSenderQuery(state, lensCardSender), {scroll: "bottom"});
    } else if (lensCardDetails) {
      event.preventDefault();
      event.stopImmediatePropagation();
      this.context.onOpenDetails?.(lensCardDetails);
    }
  };
}
