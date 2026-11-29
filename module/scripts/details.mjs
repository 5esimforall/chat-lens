// @ts-check
/**
 * Message details: structured inspector listing every observable fact of one message,
 * plus optional peer jump buttons when diagnostic modules are active.
 */
import {AUDIENCE_ICONS} from "./constants.mjs";
import {audienceDescription, recipientNames} from "./view.mjs";

const TEXT_EXCERPT = 300;
const COPY_FEEDBACK_MS = 1200;

/**
 * @template {keyof HTMLElementTagNameMap} K
 * @param {Document} doc
 * @param {K} tag
 * @param {Record<string, string | boolean | null | undefined>} [attributes]
 * @param {(Node | null | undefined)[]} [children]
 * @returns {HTMLElementTagNameMap[K]}
 */
function el(doc, tag, attributes = {}, children = []) {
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
const icon = (doc, classes) => el(doc, "i", {class: classes, inert: true});

/**
 * Default peer probe backed by Foundry's `game` globals.
 * @returns {import("../../types/chat-lens.d.ts").PeerEnvironment}
 */
export function defaultPeerEnvironment() {
  const runtimeGame = typeof game !== "undefined" ? game : undefined;
  return {
    systemId: runtimeGame?.system?.id ?? "",
    isModuleActive: id => Boolean(runtimeGame?.modules?.get(id)?.active),
    hasModule: id => Boolean(runtimeGame?.modules?.has(id)),
    getPeerApi: id => {
      const mod = /** @type {{ api?: { open?: (payload: Record<string, string>) => unknown } } | undefined} */ (
        runtimeGame?.modules?.get(id)
      );
      return mod?.api;
    }
  };
}

/**
 * Derive peer diagnostic jump actions for one message record.
 * Concealed rolls never expose `rule-lens` jumps.
 * @param {import("../../types/chat-lens.d.ts").MessageRecord} record
 * @param {import("../../types/chat-lens.d.ts").PeerEnvironment|null|undefined} peers
 * @param {import("./view.mjs").ViewContext} context
 * @returns {import("../../types/chat-lens.d.ts").PeerJumpAction[]}
 */
export function peerJumpActions(record, peers, context) {
  if (!peers) return [];
  const {t} = context;
  /** @type {import("../../types/chat-lens.d.ts").PeerJumpAction[]} */
  const actions = [];

  if (peers.isModuleActive("rule-lens") && (typeof peers.getPeerApi("rule-lens")?.open === "function") && record.contentVisible && record.rolls.length > 0) {
    actions.push({
      peerId: "rule-lens",
      label: t("CHATLENS.Details.PeerRuleLens"),
      icon: "fa-solid fa-scale-balanced",
      payload: {type: "roll", messageId: record.id}
    });
  }

  if (peers.isModuleActive("event-trace") && (typeof peers.getPeerApi("event-trace")?.open === "function")) {
    actions.push({
      peerId: "event-trace",
      label: t("CHATLENS.Details.PeerEventTrace"),
      icon: "fa-solid fa-timeline",
      payload: {messageId: record.id}
    });
  }

  if (peers.isModuleActive("runtime-monitor") && (typeof peers.getPeerApi("runtime-monitor")?.open === "function")) {
    for (const scope of record.flagScopes) {
      if ((scope === "core") || (scope === peers.systemId) || !peers.hasModule(scope)) continue;
      actions.push({
        peerId: "runtime-monitor",
        label: t("CHATLENS.Details.PeerRuntimeMonitor", {module: scope}),
        icon: "fa-solid fa-gauge-high",
        payload: {moduleId: scope}
      });
    }
  }

  return actions;
}

/**
 * Build the structured inspector view model for one record.
 * @param {import("../../types/chat-lens.d.ts").MessageRecord} record
 * @param {import("../../types/chat-lens.d.ts").RepeatGroup|undefined} group
 * @param {import("./view.mjs").ViewContext} context
 * @param {import("../../types/chat-lens.d.ts").PeerEnvironment|null} [peers]
 */
export function detailModel(record, group, context, peers = null) {
  const {t, clock} = context;
  const none = t("CHATLENS.Details.None");
  const speakerRefs = [
    record.speaker.actor && `Actor ${record.speaker.actor}`,
    record.speaker.token && `Token ${record.speaker.token}`,
    record.speaker.scene && `Scene ${record.speaker.scene}`
  ].filter(Boolean).join(" · ");

  const text = record.contentVisible
    ? (record.text.length > TEXT_EXCERPT ? `${record.text.slice(0, TEXT_EXCERPT)}…` : (record.text || none))
    : t("CHATLENS.Details.ConcealedText");

  return {
    id: record.id,
    alias: record.alias,
    kind: record.kind,
    kindLabel: t(`CHATLENS.Kind.${record.kind}`),
    styleLabel: t(`CHATLENS.Style.${record.style}`),
    time: clock.full(record.timestamp),
    audienceMode: record.audience.mode,
    audienceLabel: t(`CHATLENS.Audience.${record.audience.mode}`),
    audienceDescription: audienceDescription(record, context),
    recipients: recipientNames(record, context),
    author: record.author.id ? `${record.author.name} (${record.author.id})` : record.author.name,
    speaker: [record.actorName, speakerRefs].filter(Boolean).join(" · ") || none,
    contentVisible: record.contentVisible,
    rolls: record.contentVisible ? record.rolls : [],
    flagScopes: record.flagScopes,
    repeat: group && (group.ids.length > 1) ? t("CHATLENS.Details.RepeatValue", {
      index: group.ids.indexOf(record.id) + 1,
      count: group.ids.length,
      first: clock.full(group.first),
      last: clock.full(group.last)
    }) : null,
    text,
    peerActions: peerJumpActions(record, peers, context)
  };
}

/**
 * Render the structured details inspector; all dynamic values are set as plain text.
 * @param {Document} doc
 * @param {ReturnType<typeof detailModel>} model
 * @param {import("./view.mjs").ViewContext} context
 */
export function renderDetails(doc, model, context) {
  const {t} = context;
  const audienceBadgeText = (model.audienceMode === "whisper") && model.recipients
    ? `${model.audienceLabel} · ${model.recipients}`
    : model.audienceLabel;

  const hero = el(doc, "div", {class: "chat-lens-detail-hero", "data-kind": model.kind}, [
    el(doc, "div", {class: "chat-lens-detail-hero-top"}, [
      el(doc, "h3", {class: "chat-lens-detail-alias", text: model.alias}),
      el(doc, "span", {
        class: "chat-lens-detail-audience",
        "data-audience": model.audienceMode,
        "data-tooltip-text": model.audienceDescription,
        "aria-label": model.audienceDescription
      }, [
        icon(doc, AUDIENCE_ICONS[model.audienceMode]),
        el(doc, "span", {text: audienceBadgeText})
      ])
    ]),
    el(doc, "div", {class: "chat-lens-detail-hero-sub"}, [
      el(doc, "span", {text: `${model.time} · ${model.kindLabel} · ${model.styleLabel}`}),
      el(doc, "button", {
        type: "button",
        class: "chat-lens-copy-id",
        "data-copy-id": model.id,
        "data-tooltip-text": t("CHATLENS.Details.CopyId"),
        "aria-label": t("CHATLENS.Details.CopyId")
      }, [
        icon(doc, "fa-solid fa-copy"),
        el(doc, "span", {text: model.id})
      ])
    ])
  ]);

  const grid = el(doc, "div", {class: "chat-lens-detail-grid"}, [
    el(doc, "div", {class: "chat-lens-detail-kv"}, [
      el(doc, "span", {class: "chat-lens-detail-k", text: t("CHATLENS.Details.Author")}),
      el(doc, "span", {class: "chat-lens-detail-v", text: model.author})
    ]),
    el(doc, "div", {class: "chat-lens-detail-kv"}, [
      el(doc, "span", {class: "chat-lens-detail-k", text: t("CHATLENS.Details.Speaker")}),
      el(doc, "span", {class: "chat-lens-detail-v", text: model.speaker})
    ]),
    (model.recipients && (model.audienceMode !== "self")) ? el(doc, "div", {class: "chat-lens-detail-kv chat-lens-detail-kv--wide"}, [
      el(doc, "span", {class: "chat-lens-detail-k", text: t("CHATLENS.Details.Recipients")}),
      el(doc, "span", {class: "chat-lens-detail-v", text: model.recipients})
    ]) : null
  ]);

  let rollsNode = null;
  if (!model.contentVisible) {
    rollsNode = el(doc, "div", {class: "chat-lens-detail-concealed"}, [
      icon(doc, "fa-solid fa-eye-slash"),
      el(doc, "span", {text: `${t("CHATLENS.Details.Rolls")}: ${t("CHATLENS.Details.Concealed")}`})
    ]);
  } else if (model.rolls.length > 0) {
    rollsNode = el(doc, "div", {class: "chat-lens-detail-rolls"}, model.rolls.map(roll =>
      el(doc, "div", {class: "chat-lens-detail-roll"}, [
        el(doc, "div", {class: "chat-lens-detail-roll-meta"}, [
          el(doc, "span", {class: "chat-lens-detail-k", text: t("CHATLENS.Details.Rolls")}),
          el(doc, "code", {class: "chat-lens-detail-formula", text: roll.formula})
        ]),
        el(doc, "span", {class: "chat-lens-detail-total", text: String(roll.total ?? "?")})
      ])
    ));
  }

  const repeatNode = model.repeat ? el(doc, "div", {class: "chat-lens-detail-repeat"}, [
    el(doc, "span", {class: "chat-lens-detail-k", text: t("CHATLENS.Details.Repeat")}),
    el(doc, "span", {class: "chat-lens-detail-v", text: model.repeat})
  ]) : null;

  const excerptNode = el(doc, "div", {class: "chat-lens-detail-excerpt"}, [
    el(doc, "span", {class: "chat-lens-detail-k", text: t("CHATLENS.Details.Text")}),
    el(doc, "p", {class: "chat-lens-detail-text", text: model.text})
  ]);

  const flagPills = el(doc, "div", {class: "chat-lens-flag-pills"}, [
    el(doc, "span", {class: "chat-lens-detail-k", text: t("CHATLENS.Details.Flags")}),
    ...(model.flagScopes.length
      ? model.flagScopes.map(scope => el(doc, "span", {class: "chat-lens-flag-pill", "data-scope": scope, text: scope}))
      : [el(doc, "span", {class: "chat-lens-detail-empty", text: t("CHATLENS.Details.None")})])
  ]);

  const peerBar = model.peerActions.length ? el(doc, "div", {class: "chat-lens-details-peers"}, model.peerActions.map((action, index) =>
    el(doc, "button", {
      type: "button",
      class: "chat-lens-peer-btn",
      "data-lens-peer": action.peerId,
      "data-lens-peer-index": String(index)
    }, [
      icon(doc, action.icon),
      el(doc, "span", {text: action.label}),
      icon(doc, "fa-solid fa-arrow-up-right-from-square")
    ])
  )) : null;

  const footer = el(doc, "div", {class: "chat-lens-detail-footer"}, [flagPills, peerBar]);

  return el(doc, "div", {class: "chat-lens-inspector"}, [
    hero, grid, rollsNode, repeatNode, excerptNode, footer
  ]);
}

/**
 * Bind interactive listeners inside a rendered DialogV2 element.
 * Necessary because DialogV2 serializes initial content as HTML and strips listeners.
 * @param {HTMLElement|null|undefined} root
 * @param {ReturnType<typeof detailModel>} model
 * @param {import("./view.mjs").ViewContext} context
 * @param {import("../../types/chat-lens.d.ts").PeerEnvironment|null} [peers]
 */
export function bindDetailsInteractions(root, model, context, peers = null) {
  if (!root) return;
  const copyButton = /** @type {HTMLElement | null} */ (root.querySelector(".chat-lens-copy-id"));
  if (copyButton) {
    /** @type {ReturnType<typeof setTimeout> | undefined} */
    let resetTimer;
    copyButton.addEventListener("click", async () => {
      const id = copyButton.dataset.copyId ?? model.id;
      try {
        await root.ownerDocument?.defaultView?.navigator?.clipboard?.writeText?.(id);
      } catch {
        // Ignore clipboard denial in restricted contexts while still giving local confirmation.
      }
      const label = copyButton.querySelector("span");
      if (!label) return;
      label.textContent = context.t("CHATLENS.Details.Copied");
      clearTimeout(resetTimer);
      resetTimer = setTimeout(() => {
        label.textContent = id;
      }, COPY_FEEDBACK_MS);
    });
  }

  for (const node of root.querySelectorAll("[data-lens-peer-index]")) {
    const button = /** @type {HTMLElement} */ (node);
    button.addEventListener("click", () => {
      const index = Number(button.dataset.lensPeerIndex);
      const action = model.peerActions[index];
      if (!action) return;
      peers?.getPeerApi(action.peerId)?.open?.(action.payload);
    });
  }
}

/**
 * Open the details dialog for a message.
 * @param {import("./controller.mjs").ChatLens} lens
 * @param {string} messageId
 * @param {import("./view.mjs").ViewContext} context
 * @param {import("../../types/chat-lens.d.ts").PeerEnvironment} [peers]
 */
export async function openDetails(lens, messageId, context, peers = defaultPeerEnvironment()) {
  const model = lens.model();
  const record = model.records.get(messageId);
  if (!record) return false;
  const group = record.signature ? model.repeats.get(record.signature) : undefined;
  const viewModel = detailModel(record, group, context, peers);
  const content = renderDetails(document, viewModel, context).outerHTML;
  /** @type {foundry.applications.api.DialogV2.PromptConfig} */
  const promptConfig = {
    window: {title: context.t("CHATLENS.Details.Title", {name: record.alias}), icon: "fa-solid fa-circle-info"},
    classes: ["chat-lens-details-dialog"],
    position: {width: 480},
    content,
    render: (_event, dialog) => bindDetailsInteractions(dialog?.element, viewModel, context, peers),
    ok: {label: context.t("CHATLENS.Details.Close"), icon: "fa-solid fa-check"},
    rejectClose: false
  };
  await foundry.applications.api.DialogV2.prompt(promptConfig);
  return true;
}
