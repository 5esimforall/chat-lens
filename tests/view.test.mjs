import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {JSDOM} from "jsdom";
import {ChatLens} from "../module/scripts/controller.mjs";
import {LOAD_IDLE_LIMIT, LogView} from "../module/scripts/view.mjs";
import {bindDetailsInteractions, detailModel, peerJumpActions, renderDetails} from "../module/scripts/details.mjs";
import {environment, message, notice, viewContext} from "./helpers.mjs";

const card = (doc, id) => {
  const li = doc.createElement("li");
  li.className = "chat-message message flexcol";
  li.dataset.messageId = id;
  li.innerHTML = `<header class="message-header flexrow"><h4 class="message-sender">${id}</h4></header><div class="message-content">${id}</div>`;
  return li;
};

const flush = () => new Promise(resolve => setTimeout(resolve, 0));

/**
 * A chat log fixture: `messages` is the collection, `rendered` the ids initially in the DOM.
 * The fake app renders earlier batches the way ChatLog#renderBatch prepends them.
 */
function fixture(t, {messages, rendered = messages.map(m => m.id), onOpenDetails} = {}) {
  const dom = new JSDOM(`<!doctype html><section id="chat" class="flexcol"><div class="chat-scroll"><ol class="chat-log"></ol></div><form class="chat-form"></form></section>
    <div id="chat-notifications"><div class="overflow"><ol class="chat-log"></ol></div></div>`);
  t.after(() => dom.window.close());
  const doc = dom.window.document;
  const root = doc.getElementById("chat");
  const log = root.querySelector(".chat-log");
  for (const id of rendered) log.append(card(doc, id));
  const collection = [...messages];
  const lens = new ChatLens({messages: () => collection, environment: () => environment, schedule: callback => callback()});
  const app = {
    batches: 0,
    async renderBatch(size) {
      this.batches++;
      const first = log.querySelector("[data-message-id]")?.dataset.messageId;
      const end = first ? collection.findIndex(m => m.id === first) : collection.length;
      const batch = collection.slice(Math.max(0, end - size), end).map(m => card(doc, m.id));
      log.prepend(...batch);
    }
  };
  const context = {...viewContext(), ...(onOpenDetails ? {onOpenDetails} : {})};
  const view = new LogView(lens, {root, app, context});
  view.connect();
  return {dom, doc, root, log, lens, view, app, collection, context};
}

const visibleIds = log => [...log.children].filter(li => !li.hasAttribute("data-chat-lens-hidden")).map(li => li.dataset.messageId);
const summary = root => root.querySelector(".chat-lens-summary").textContent;

const history = () => [
  notice("n1", 0),
  message({id: "c1", at: 1, content: "Ready?"}),
  notice("n2", 2),
  message({id: "r1", at: 3, author: "p1", rolls: [{formula: "1d20", total: 12}], flavor: "Dexterity save"}),
  notice("n3", 4),
  message({id: "w1", at: 5, whisper: ["p2"], content: "The trap is on the left."})
];

test("the bar stays calm at rest, drawer opens on demand, and cards gain quiet micro-ribbons", t => {
  const {root, log} = fixture(t, {messages: history()});
  assert.equal(root.firstElementChild.className, "chat-lens-bar");
  assert.equal(log.children.length, 6, "no elements are inserted into the log list");

  const drawer = root.querySelector(".chat-lens-drawer");
  const drawerToggle = root.querySelector('[data-lens-command="toggleDrawer"]');
  assert.equal(drawer.hidden, true, "drawer is collapsed at rest");
  assert.equal(drawerToggle.getAttribute("aria-expanded"), "false");
  assert.equal(root.querySelector(".chat-lens-badge").hidden, true);
  assert.equal(root.querySelector(".chat-lens-summary").hidden, true, "summary hides when not filtering");
  assert.equal(root.querySelector(".chat-lens-status").hidden, false, "merged repeat pill surfaces in status");
  assert.equal(root.querySelector(".chat-lens-merged-text").textContent, 'CHATLENS.Status.Merged{"count":2}');

  drawerToggle.click();
  assert.equal(drawer.hidden, false);
  assert.equal(drawerToggle.getAttribute("aria-expanded"), "true");

  const meta = log.querySelector('[data-message-id="w1"] > .message-header + .chat-lens-meta');
  assert.ok(meta);
  assert.equal(meta.querySelector(".chat-lens-kind").dataset.kind, "chat");
  const audience = meta.querySelector(".chat-lens-audience");
  assert.equal(audience.dataset.audience, "whisper");
  assert.equal(audience.textContent, "Player2");
  assert.match(meta.querySelector(".chat-lens-time").getAttribute("datetime"), /^2026-11-27T12:05/);
  assert.equal(log.querySelector('[data-message-id="c1"] .chat-lens-audience'), null, "public cards stay free of audience badges");
  assert.equal(log.querySelector('[data-message-id="c1"]').dataset.chatLensAudience, "public");
});

test("a popout window, whose log sits inside .window-content, gets its own bar and shares the state", t => {
  const {doc, lens, log} = fixture(t, {messages: history()});
  const popout = doc.createElement("div");
  popout.id = "chat-popout";
  popout.innerHTML = `<header class="window-header"></header><section class="window-content"><div class="chat-scroll"><ol class="chat-log"></ol></div><form class="chat-form"></form></section>`;
  doc.body.append(popout);
  const popoutLog = popout.querySelector(".chat-log");
  for (const id of ["r1", "n3", "w1"]) popoutLog.append(card(doc, id));
  const view = new LogView(lens, {root: popout, app: {renderBatch: async () => {}}, context: viewContext()});
  assert.equal(view.connect(), true);
  assert.equal(popout.querySelector(".window-content").firstElementChild.className, "chat-lens-bar");
  popout.querySelector('[data-lens-kind="roll"]').click();
  assert.deepEqual(visibleIds(popoutLog), ["r1"]);
  assert.deepEqual(visibleIds(log), ["r1"], "the sidebar log follows the same state");
  view.connect();
  assert.equal(popout.querySelectorAll(".chat-lens-bar").length, 1, "reconnecting replaces the bar");
});

test("repeated notices stack on screen, expand with occurrence index, and refresh on delete", t => {
  const {root, log, lens, collection} = fixture(t, {messages: history()});
  assert.deepEqual(visibleIds(log), ["c1", "r1", "n3", "w1"]);
  const n3 = log.querySelector('[data-message-id="n3"]');
  assert.equal(n3.getAttribute("data-chat-lens-stacked"), "true");
  const repeat = n3.querySelector(".chat-lens-repeat");
  assert.equal(repeat.textContent, 'CHATLENS.Repeat.Collapsed{"count":3}');
  assert.equal(repeat.getAttribute("aria-pressed"), "false");

  repeat.click();
  assert.deepEqual(visibleIds(log), ["n1", "c1", "n2", "r1", "n3", "w1"]);
  assert.equal(n3.hasAttribute("data-chat-lens-stacked"), false);
  assert.equal(log.querySelector('[data-message-id="n1"] .chat-lens-repeat').getAttribute("aria-pressed"), "true");
  assert.equal(log.querySelector('[data-message-id="n1"] .chat-lens-repeat').textContent, 'CHATLENS.Repeat.Expanded{"index":1,"count":3}');
  assert.equal(log.querySelector('[data-message-id="n3"] .chat-lens-repeat').textContent, 'CHATLENS.Repeat.Expanded{"index":3,"count":3}');
  assert.equal(lens.state.expanded.size, 1);

  collection.shift();
  log.querySelector('[data-message-id="n1"]').remove();
  lens.invalidate();
  assert.equal(log.querySelector('[data-message-id="n2"] .chat-lens-repeat').textContent, 'CHATLENS.Repeat.Expanded{"index":1,"count":2}');

  root.querySelector('[data-lens-command="toggleMerge"]').click();
  assert.equal(lens.state.merge, false);
});

test("drawer kind chips, notice exclusion, audience pills, and private toggle filter and update badges", t => {
  const {doc, root, log} = fixture(t, {messages: history()});
  const chip = kind => root.querySelector(`[data-lens-kind="${kind}"]`);
  assert.equal(chip("notice").querySelector(".chat-lens-chip-count").textContent, "3");

  chip("roll").click();
  assert.deepEqual(visibleIds(log), ["r1"]);
  assert.equal(chip("roll").getAttribute("aria-pressed"), "true");
  assert.equal(root.querySelector(".chat-lens-badge").hidden, false);
  assert.equal(root.querySelector(".chat-lens-badge").textContent, "1");
  assert.equal(summary(root), 'CHATLENS.Status.Shown{"shown":1,"total":6}');
  assert.equal(root.querySelector('[data-lens-command="reset"]').hidden, false);

  const exclude = root.querySelector('[data-lens-exclude="notice"]');
  exclude.checked = true;
  exclude.dispatchEvent(new doc.defaultView.Event("change", {bubbles: true}));
  assert.equal(root.querySelector(".chat-lens-badge").textContent, "2");

  root.querySelector('[data-lens-command="reset"]').click();
  assert.deepEqual(visibleIds(log), ["c1", "r1", "n3", "w1"]);
  assert.equal(root.querySelector(".chat-lens-badge").hidden, true);

  root.querySelector('[data-lens-command="togglePrivate"]').click();
  assert.deepEqual(visibleIds(log), ["n3", "w1"]);
  assert.equal(chip("usage").classList.contains("empty"), true);

  root.querySelector('[data-lens-audience="whisper"]').click();
  assert.deepEqual(visibleIds(log), ["w1"]);
});

test("card quick pivots and inspect button filter or open details without bubbling to the log card", t => {
  const opened = [];
  const {root, log, lens} = fixture(t, {messages: history(), onOpenDetails: id => opened.push(id)});
  let bubbled = 0;
  log.addEventListener("click", () => bubbled++);

  log.querySelector('[data-message-id="r1"] [data-lens-card-kind="roll"]').click();
  assert.deepEqual(visibleIds(log), ["r1"]);
  assert.equal(bubbled, 0);

  root.querySelector('[data-lens-command="reset"]').click();
  log.querySelector('[data-message-id="w1"] [data-lens-card-audience="whisper"]').click();
  assert.deepEqual(visibleIds(log), ["w1"]);
  assert.equal(bubbled, 0);

  root.querySelector('[data-lens-command="reset"]').click();
  log.querySelector('[data-message-id="w1"] [data-lens-card-sender]').click();
  assert.equal(lens.state.query, "Gamemaster");
  log.querySelector('[data-message-id="w1"] [data-lens-card-sender]').click();
  assert.equal(lens.state.query, "");

  log.querySelector('[data-message-id="w1"] [data-lens-card-details="w1"]').click();
  assert.deepEqual(opened, ["w1"]);
  assert.equal(bubbled, 0);
});

test("search applies after typing, clear button and Escape clear it, and empty banner offers reset or loadEarlier", async t => {
  const {root, log, doc} = fixture(t, {messages: history()});
  const search = root.querySelector(".chat-lens-search");
  const clearBtn = root.querySelector('[data-lens-command="clearSearch"]');
  assert.equal(clearBtn.hidden, true);

  search.value = "zzz";
  search.dispatchEvent(new doc.defaultView.Event("input", {bubbles: true}));
  assert.equal(clearBtn.hidden, false, "clear button appears immediately while typing");
  assert.equal(visibleIds(log).length, 4, "search waits for typing to pause");
  await new Promise(resolve => setTimeout(resolve, 200));

  assert.deepEqual(visibleIds(log), []);
  assert.equal(summary(root), 'CHATLENS.Status.Empty{"total":6}');
  const banner = root.querySelector(".chat-lens-empty-banner");
  assert.equal(banner.hidden, false);
  assert.equal(banner.querySelector(".chat-lens-empty-hint").textContent, 'CHATLENS.Empty.Total{"total":6}');
  assert.equal(banner.querySelector(".chat-lens-empty-action").dataset.lensCommand, "reset");

  const escape = new doc.defaultView.KeyboardEvent("keydown", {key: "Escape", bubbles: true, cancelable: true});
  let escaped = false;
  root.addEventListener("keydown", () => escaped = true);
  search.dispatchEvent(escape);
  assert.equal(escaped, false, "Escape that clears the search does not reach Foundry");
  assert.equal(search.value, "");
  assert.equal(clearBtn.hidden, true);
  assert.equal(banner.hidden, true);
  assert.equal(visibleIds(log).length, 4);

  search.value = "trap";
  search.dispatchEvent(new doc.defaultView.Event("input", {bubbles: true}));
  clearBtn.click();
  assert.equal(search.value, "");
  assert.equal(clearBtn.hidden, true);
});

test("merging can be turned off from the drawer and status hides when calm", t => {
  const {root, log} = fixture(t, {messages: history()});
  const toggle = root.querySelector('[data-lens-toggle="merge"]');
  assert.equal(toggle.getAttribute("aria-pressed"), "true");
  assert.equal(toggle.textContent, "CHATLENS.Filter.MergeOn");
  toggle.click();
  assert.equal(visibleIds(log).length, 6);
  assert.equal(toggle.getAttribute("aria-pressed"), "false");
  assert.equal(toggle.textContent, "CHATLENS.Filter.MergeOff");
  assert.equal(root.querySelector(".chat-lens-status").hidden, true, "status hides completely when nothing is filtered, merged, or unloaded");
  assert.equal(log.querySelector('[data-message-id="n1"] .chat-lens-repeat').getAttribute("aria-pressed"), "true");
});

test("new cards are decorated and merged as the chat log appends them", async t => {
  const {log, lens, collection, doc} = fixture(t, {messages: history()});
  collection.push(notice("n4", 6));
  lens.invalidate();
  log.append(card(doc, "n4"));
  await flush();
  assert.deepEqual(visibleIds(log), ["c1", "r1", "w1", "n4"]);
  assert.equal(log.querySelector('[data-message-id="n4"] .chat-lens-repeat').textContent, 'CHATLENS.Repeat.Collapsed{"count":4}');
  assert.equal(log.querySelector('[data-message-id="n3"]').hasAttribute("data-chat-lens-hidden"), true);
});

test("a rerendered card is decorated again", async t => {
  const {log, doc} = fixture(t, {messages: history()});
  const replacement = card(doc, "r1");
  log.querySelector('[data-message-id="r1"]').replaceWith(replacement);
  await flush();
  assert.ok(replacement.querySelector(".chat-lens-meta"));
  assert.equal(replacement.dataset.chatLensKind, "roll");
});

test("counts cover the whole collection and earlier matches load from status or empty banner", async t => {
  const messages = Array.from({length: 7}, (_, index) => message({
    id: `m${index}`, at: index, content: index === 1 ? "needle" : (index % 2 ? "odd" : "even")
  }));
  const {root, log, view, app} = fixture(t, {messages, rendered: ["m5", "m6"]});
  const load = root.querySelector('[data-lens-command="loadEarlier"]');
  assert.equal(load.hidden, false);
  assert.equal(load.textContent, 'CHATLENS.Status.LoadEarlier{"count":5}');

  view.lens.update(state => {
    state.query = "needle";
  });
  assert.equal(view.unloadedCount(), 1, "only matches count as unloaded");
  const banner = root.querySelector(".chat-lens-empty-banner");
  assert.equal(banner.hidden, false);
  assert.equal(banner.querySelector(".chat-lens-empty-hint").textContent, 'CHATLENS.Empty.Unloaded{"count":1}');
  const bannerBtn = banner.querySelector(".chat-lens-empty-action");
  assert.equal(bannerBtn.dataset.lensCommand, "loadEarlier");

  bannerBtn.click();
  await flush();
  await flush();
  assert.deepEqual(visibleIds(log), ["m1"]);
  assert.ok(app.batches >= 2);
  assert.equal(load.hidden, true);
  assert.equal(banner.hidden, true);
});

test("loading stops when the chat log makes no progress", async t => {
  const {view, app} = fixture(t, {messages: history(), rendered: ["w1"]});
  app.renderBatch = async () => {
    app.batches++;
  };
  await view.loadEarlier();
  assert.equal(app.batches, LOAD_IDLE_LIMIT);
  assert.equal(view.unloadedCount(), 3);
});

test("section labels mark the first shown card of each sitting", t => {
  const messages = [message({id: "a", at: 0}), message({id: "b", at: 1}), message({id: "c", at: 200})];
  const {log, root} = fixture(t, {messages});
  const sections = () => [...log.children].map(li => li.querySelector(":scope > .chat-lens-section")?.textContent ?? null);
  const clock = viewContext().clock;
  assert.deepEqual(sections(), [clock.section(messages[0].timestamp), null, clock.section(messages[2].timestamp)]);
  assert.deepEqual([...log.children].map(li => li.hasAttribute("data-chat-lens-section")), [true, false, true]);
  root.querySelector('[data-lens-kind="roll"]').click();
  assert.deepEqual(sections(), [null, null, null], "hidden cards drop their labels");
  root.querySelector('[data-lens-command="reset"]').click();
  assert.equal(log.querySelectorAll(".chat-lens-section").length, 2, "labels are not duplicated on reapply");
});

test("the notification stack is decorated without interactive controls and never filtered", t => {
  const {doc, lens} = fixture(t, {messages: history()});
  const root = doc.getElementById("chat-notifications");
  root.querySelector(".chat-log").append(card(doc, "n1"));
  const view = new LogView(lens, {root, notifications: true, context: viewContext()});
  view.connect();
  const li = root.querySelector('[data-message-id="n1"]');
  assert.ok(li.querySelector(".chat-lens-meta"));
  assert.equal(li.hasAttribute("data-chat-lens-hidden"), false);
  assert.equal(li.hasAttribute("data-chat-lens-stacked"), false);
  assert.equal(li.querySelector(".chat-lens-card-actions"), null);
  assert.equal(li.querySelector("button.chat-lens-kind"), null);
  assert.equal(root.querySelector(".chat-lens-bar"), null);
  view.disconnect();
  assert.equal(lens.views.has(view), false);
});

test("only later occurrences of a notice count as repeats for notification", t => {
  const {lens} = fixture(t, {messages: history()});
  assert.equal(lens.isRepeatedNotice({id: "n1"}), false);
  assert.equal(lens.isRepeatedNotice({id: "n3"}), true);
  assert.equal(lens.isRepeatedNotice({id: "c1"}), false);
  assert.equal(lens.isRepeatedNotice({id: "missing"}), false);
  lens.update(state => {
    state.merge = false;
  });
  assert.equal(lens.isRepeatedNotice({id: "n3"}), false, "without merging every notice notifies");
});

test("records are cached until a message changes", t => {
  const {lens, collection} = fixture(t, {messages: history()});
  const before = lens.model().records.get("c1");
  lens.invalidate();
  assert.equal(lens.model().records.get("c1"), before);
  collection[1] = {...collection[1], content: "Changed", _stats: {modifiedTime: 99}};
  lens.invalidate();
  assert.equal(lens.model().records.get("c1").text, "Changed");
  collection.splice(1, 1);
  lens.invalidate();
  assert.equal(lens.model().records.has("c1"), false);
});

test("structured details inspector renders facts as safe text, supports copy-id, and hides concealed rolls", async t => {
  const {dom, lens, doc, context} = fixture(t, {messages: history()});
  const model = lens.model();
  const n2 = model.records.get("n2");
  const m2 = detailModel(n2, model.repeats.get(n2.signature), context);
  assert.equal(m2.id, "n2");
  assert.equal(m2.author, "Gamemaster (gm)");
  assert.match(m2.repeat, /"index":2,"count":3/);
  const inspector = renderDetails(doc, m2, context);
  assert.equal(inspector.querySelector(".chat-lens-copy-id").dataset.copyId, "n2");
  assert.equal(inspector.querySelector(".chat-lens-detail-repeat .chat-lens-detail-v").textContent, m2.repeat);

  const copied = [];
  Object.defineProperty(dom.window.navigator, "clipboard", {
    configurable: true,
    value: {writeText: async text => copied.push(text)}
  });
  doc.body.append(inspector);
  bindDetailsInteractions(inspector, m2, context);
  inspector.querySelector(".chat-lens-copy-id").click();
  await flush();
  assert.deepEqual(copied, ["n2"]);
  assert.equal(inspector.querySelector(".chat-lens-copy-id span").textContent, "CHATLENS.Details.Copied");

  const xss = detailModel({...n2, alias: "<b>bad</b>", text: "<script>x</script>"}, undefined, context);
  const safeNode = renderDetails(doc, xss, context);
  assert.equal(safeNode.querySelector(".chat-lens-detail-alias").textContent, "<b>bad</b>");
  assert.equal(safeNode.querySelector(".chat-lens-detail-text").textContent, "<script>x</script>");
  assert.equal(safeNode.querySelector("script"), null);

  const concealedMsg = message({id: "h", whisper: ["gm"], author: "gm", rolls: [{formula: "1d20", total: 17}], contentVisible: false});
  const {lens: hiddenLens} = fixture(t, {messages: [concealedMsg]});
  const hiddenRecord = hiddenLens.model().records.get("h");
  const hiddenModel = detailModel(hiddenRecord, undefined, context);
  assert.deepEqual(hiddenModel.rolls, []);
  assert.equal(hiddenModel.text, "CHATLENS.Details.ConcealedText");
  const hiddenNode = renderDetails(doc, hiddenModel, context);
  assert.ok(hiddenNode.querySelector(".chat-lens-detail-concealed"));
  assert.equal(hiddenNode.querySelector(".chat-lens-detail-roll"), null);
});

test("peerJumpActions probes active modules safely and never exposes rule-lens on concealed rolls", t => {
  const {doc, lens, context} = fixture(t, {messages: [
    message({id: "r1", author: "p1", rolls: [{formula: "1d20", total: 12}], flags: {core: {}, dnd5e: {}, "midi-qol": {}}}),
    message({id: "h1", whisper: ["gm"], author: "gm", rolls: [{formula: "1d20", total: 19}], contentVisible: false, flags: {core: {}, dnd5e: {}, "midi-qol": {}}})
  ]});
  const calls = [];
  const peers = {
    systemId: "dnd5e",
    isModuleActive: id => ["rule-lens", "event-trace", "runtime-monitor"].includes(id),
    hasModule: id => id === "midi-qol",
    getPeerApi: id => ({open: payload => calls.push([id, payload])})
  };

  const r1 = lens.model().records.get("r1");
  const actions = peerJumpActions(r1, peers, context);
  assert.deepEqual(actions.map(a => [a.peerId, a.payload]), [
    ["rule-lens", {type: "roll", messageId: "r1"}],
    ["event-trace", {messageId: "r1"}],
    ["runtime-monitor", {moduleId: "midi-qol"}]
  ]);

  const h1 = lens.model().records.get("h1");
  const hiddenActions = peerJumpActions(h1, peers, context);
  assert.deepEqual(hiddenActions.map(a => a.peerId), ["event-trace", "runtime-monitor"], "rule-lens is omitted for concealed rolls");

  assert.deepEqual(peerJumpActions(r1, {systemId: "dnd5e", isModuleActive: () => false, hasModule: () => false, getPeerApi: () => null}, context), []);

  const vm = detailModel(r1, undefined, context, peers);
  const el = renderDetails(doc, vm, context);
  bindDetailsInteractions(el, vm, context, peers);
  el.querySelector('[data-lens-peer="rule-lens"]').click();
  el.querySelector('[data-lens-peer="event-trace"]').click();
  el.querySelector('[data-lens-peer="runtime-monitor"]').click();
  assert.deepEqual(calls, [
    ["rule-lens", {type: "roll", messageId: "r1"}],
    ["event-trace", {messageId: "r1"}],
    ["runtime-monitor", {moduleId: "midi-qol"}]
  ]);
});

test("filter bar CSS stretches across docked #chat and aligns flush at the top", () => {
  const css = readFileSync(new URL("../module/styles/chat-lens.css", import.meta.url), "utf8");
  const barBlock = css.match(/^\.chat-lens-bar\s*\{([^}]+)\}/m)?.[1] ?? "";
  assert.match(barBlock, /align-self:\s*stretch;/);
  assert.match(barBlock, /width:\s*100%;/);
  assert.match(barBlock, /box-sizing:\s*border-box;/);

  const chatOverrideBlock = css.match(/#sidebar-content\s+#chat:has\(>\s*\.chat-lens-bar\)\s*\{([^}]+)\}/)?.[1] ?? "";
  assert.match(chatOverrideBlock, /padding-top:\s*0;/);

  const checkboxBlock = css.match(/^\.chat-lens-exclude-checkbox\s*\{([^}]+)\}/m)?.[1] ?? "";
  assert.match(checkboxBlock, /--checkbox-size:\s*14px;/);

  const pointerBlock = css.match(/#sidebar-content\.expanded\s+#chat:has\(>\s*\.chat-lens-bar\)[\s\S]*?\{([^}]+)\}/)?.[1] ?? "";
  assert.match(pointerBlock, /pointer-events:\s*auto;/);

  const scrollRuleMatch = css.match(/^#chat:has\(>\s*\.chat-lens-bar\)\s*>\s*\.chat-scroll[\s\S]*?\{([^}]+)\}/m)?.[1] ?? "";
  assert.match(scrollRuleMatch, /overscroll-behavior:\s*contain;/);
  assert.match(scrollRuleMatch, /overflow-anchor:\s*none;/);
});

function installScrollGeometry(doc, scroll, log, {viewportHeight = 200, cardHeight = 100, sectionMargin = 28} = {}) {
  let scrollTopValue = 0;
  const computeOffsets = () => {
    const offsets = new Map();
    let y = 0;
    for (const child of log.children) {
      if (child.hasAttribute("data-chat-lens-hidden")) {
        offsets.set(child, {top: 0, height: 0});
        continue;
      }
      if (child.hasAttribute("data-chat-lens-section")) y += sectionMargin;
      offsets.set(child, {top: y, height: cardHeight});
      y += cardHeight;
    }
    return {offsets, totalHeight: y};
  };

  Object.defineProperties(scroll, {
    scrollTop: {configurable: true, get: () => scrollTopValue, set: v => { scrollTopValue = Math.max(0, Number(v) || 0); }},
    clientHeight: {configurable: true, get: () => viewportHeight},
    offsetHeight: {configurable: true, get: () => viewportHeight},
    scrollHeight: {configurable: true, get: () => computeOffsets().totalHeight}
  });
  scroll.getBoundingClientRect = () => ({
    top: 0, left: 0, width: 300, height: viewportHeight, bottom: viewportHeight, right: 300, x: 0, y: 0, toJSON() {}
  });

  const wireCard = li => {
    Object.defineProperty(li, "offsetTop", {configurable: true, get: () => computeOffsets().offsets.get(li)?.top ?? 0});
    li.getBoundingClientRect = () => {
      const entry = computeOffsets().offsets.get(li);
      const top = entry ? entry.top - scrollTopValue : 0;
      const height = entry?.height ?? 0;
      return {top, left: 0, width: 300, height, bottom: top + height, right: 300, x: 0, y: top, toJSON() {}};
    };
    return li;
  };
  for (const child of log.children) wireCard(child);
  return wireCard;
}

function attachNativeScrollHandler(scroll, log, app, batchSize = 2) {
  scroll.addEventListener("scroll", () => {
    const pct = scroll.scrollTop / (scroll.scrollHeight - scroll.clientHeight);
    const top = log.querySelector("li.message");
    if (pct < 0.01) {
      return app.renderBatch(batchSize).then(() => {
        if (top) scroll.scrollTop = top.offsetTop;
      });
    }
  }, {passive: true});
}

test("scroll guard prevents pct < 0.01 snap-back when scrolling down or fully loaded", async t => {
  const messages = Array.from({length: 25}, (_, index) => message({id: `m${index}`, at: index, content: `Line ${index}`}));
  const dom = new JSDOM(`<!doctype html><section id="chat" class="flexcol"><div class="chat-scroll"><ol class="chat-log"></ol></div><form class="chat-form"></form></section>`);
  t.after(() => dom.window.close());
  const doc = dom.window.document;
  const root = doc.getElementById("chat");
  const scroll = root.querySelector(".chat-scroll");
  const log = root.querySelector(".chat-log");
  for (const m of messages) log.append(card(doc, m.id));
  installScrollGeometry(doc, scroll, log);

  let underlyingBatches = 0;
  const app = {
    async renderBatch() {
      underlyingBatches++;
    }
  };
  const lens = new ChatLens({messages: () => messages, environment: () => environment, schedule: cb => cb()});
  const view = new LogView(lens, {root, app, context: {...viewContext(), batchSize: () => 5}});
  attachNativeScrollHandler(scroll, log, app, 5);
  view.connect();

  scroll.scrollTop = 20;
  scroll.dispatchEvent(new doc.defaultView.Event("scroll"));
  await flush();
  scroll.scrollTop = 0;
  scroll.dispatchEvent(new doc.defaultView.Event("scroll"));
  await flush();
  assert.equal(underlyingBatches, 0);
  assert.equal(scroll.scrollTop, 0);

  // Scrolling downward inside the 1% threshold (23px for 2528px log) must not snap back to section offsetTop (28).
  scroll.scrollTop = 15;
  scroll.dispatchEvent(new doc.defaultView.Event("scroll"));
  await flush();
  assert.equal(underlyingBatches, 0);
  assert.equal(scroll.scrollTop, 15);
});

test("upward scroll batches skip all-hidden batches and anchor on the first visible card", async t => {
  const messages = [
    notice("n1", 0),
    message({id: "c0", at: 1, content: "Earlier visible"}),
    notice("n2", 2),
    notice("n3", 3),
    notice("n4", 4),
    message({id: "c1", at: 5, content: "Anchor card"}),
    message({id: "c2", at: 6, content: "Later 1"}),
    message({id: "c3", at: 7, content: "Later 2"}),
    notice("n5", 8)
  ];
  const dom = new JSDOM(`<!doctype html><section id="chat" class="flexcol"><div class="chat-scroll"><ol class="chat-log"></ol></div><form class="chat-form"></form></section>`);
  t.after(() => dom.window.close());
  const doc = dom.window.document;
  const root = doc.getElementById("chat");
  const scroll = root.querySelector(".chat-scroll");
  const log = root.querySelector(".chat-log");
  for (const id of ["n4", "c1", "c2", "c3", "n5"]) log.append(card(doc, id));
  const wireCard = installScrollGeometry(doc, scroll, log);

  let underlyingBatches = 0;
  const app = {
    async renderBatch(size) {
      underlyingBatches++;
      const first = log.querySelector("[data-message-id]")?.dataset.messageId;
      const end = first ? messages.findIndex(m => m.id === first) : messages.length;
      const batch = messages.slice(Math.max(0, end - size), end).map(m => wireCard(card(doc, m.id)));
      log.prepend(...batch);
    }
  };
  const lens = new ChatLens({messages: () => messages, environment: () => environment, schedule: cb => cb()});
  const view = new LogView(lens, {root, app, context: {...viewContext(), batchSize: () => 2}});
  attachNativeScrollHandler(scroll, log, app, 2);
  view.connect();

  // c1 starts as the first visible card (section margin 28); n4 is collapsed & hidden (offsetTop 0).
  const anchor = log.querySelector('[data-message-id="c1"]');
  const initialAnchorTop = anchor.offsetTop;
  assert.equal(initialAnchorTop, 28);

  scroll.scrollTop = 40;
  scroll.dispatchEvent(new doc.defaultView.Event("scroll"));
  await flush();

  // Scroll upward into pct < 0.01: batch 1 loads [n2, n3] (all hidden), batch 2 loads [n1, c0] (visible).
  scroll.scrollTop = 1;
  scroll.dispatchEvent(new doc.defaultView.Event("scroll"));
  await flush();
  await flush();

  assert.equal(underlyingBatches, 2, "skipped all-hidden batch until visible message c0 appeared");
  assert.equal(visibleIds(log)[0], "c0");
  // c0 sits at y=28..128, c1 sits at y=128..228; delta = 128 - 28 = 100, so scrollTop is anchored at 101 (not snapped to 0).
  assert.equal(scroll.scrollTop, 101);
  assert.equal(anchor.getBoundingClientRect().top, initialAnchorTop - 1);
});

test("programmatic renderBatch stays intact, disconnect restores app, and .overflowed stays synced", async t => {
  class FakeChatLog {
    calls = 0;
    async renderBatch(size) {
      this.calls += size;
      return `ok:${size}`;
    }
  }
  const messages = [
    message({id: "a", at: 0, content: "Alpha"}),
    message({id: "b", at: 1, content: "Beta"}),
    message({id: "c", at: 2, content: "Gamma"})
  ];
  const dom = new JSDOM(`<!doctype html><section id="chat" class="flexcol"><div class="chat-scroll"><ol class="chat-log"></ol></div><form class="chat-form"></form></section>`);
  t.after(() => dom.window.close());
  const doc = dom.window.document;
  const root = doc.getElementById("chat");
  const scroll = root.querySelector(".chat-scroll");
  const log = root.querySelector(".chat-log");
  for (const m of messages) log.append(card(doc, m.id));
  installScrollGeometry(doc, scroll, log, {viewportHeight: 200, cardHeight: 100});

  const app = new FakeChatLog();
  const lens = new ChatLens({messages: () => messages, environment: () => environment, schedule: cb => cb()});
  const view = new LogView(lens, {root, app, context: viewContext()});
  view.connect();

  assert.equal(scroll.classList.contains("overflowed"), true);
  assert.equal(await app.renderBatch(3), "ok:3", "programmatic renderBatch resolves original return value");
  assert.equal(app.calls, 3);

  lens.update(state => {
    state.query = "Alpha";
  });
  assert.equal(scroll.classList.contains("overflowed"), false, ".overflowed clears when filtered log shrinks below viewport");

  lens.update(state => {
    state.query = "";
  });
  assert.equal(scroll.classList.contains("overflowed"), true, ".overflowed restores when filter resets");

  view.disconnect();
  assert.equal(Object.prototype.hasOwnProperty.call(app, "renderBatch"), false);
  assert.equal(app.renderBatch, FakeChatLog.prototype.renderBatch);
});

test("scroll guard survives per-listener microtask checkpoints and recovers if end listener is skipped", async t => {
  const messages = Array.from({length: 25}, (_, index) => message({id: `m${index}`, at: index, content: `Line ${index}`}));
  const dom = new JSDOM(`<!doctype html><section id="chat" class="flexcol"><div class="chat-scroll"><ol class="chat-log"></ol></div><form class="chat-form"></form></section>`);
  t.after(() => dom.window.close());
  const doc = dom.window.document;
  const root = doc.getElementById("chat");
  const scroll = root.querySelector(".chat-scroll");
  const log = root.querySelector(".chat-log");
  for (const m of messages) log.append(card(doc, m.id));
  installScrollGeometry(doc, scroll, log);

  /** @type {EventListener[]} */
  const rootCapture = [];
  /** @type {EventListener[]} */
  const scrollTarget = [];
  const origRootAdd = root.addEventListener.bind(root);
  const origScrollAdd = scroll.addEventListener.bind(scroll);
  root.addEventListener = (type, fn, opts) => {
    const capture = typeof opts === "boolean" ? opts : Boolean(opts?.capture);
    if ((type === "scroll") && capture && (typeof fn === "function")) rootCapture.push(fn);
    return origRootAdd(type, fn, opts);
  };
  scroll.addEventListener = (type, fn, opts) => {
    const capture = typeof opts === "boolean" ? opts : Boolean(opts?.capture);
    if ((type === "scroll") && !capture && (typeof fn === "function")) scrollTarget.push(fn);
    return origScrollAdd(type, fn, opts);
  };

  let underlyingBatches = 0;
  const app = {
    async renderBatch(size) {
      underlyingBatches++;
      return `ok:${size}`;
    }
  };
  const lens = new ChatLens({messages: () => messages, environment: () => environment, schedule: cb => cb()});
  const view = new LogView(lens, {root, app, context: {...viewContext(), batchSize: () => 5}});
  attachNativeScrollHandler(scroll, log, app, 5);
  view.connect();
  assert.equal(rootCapture.length, 1);
  assert.equal(scrollTarget.length, 2);

  const drainMicrotasks = async () => {
    await Promise.resolve();
    await Promise.resolve();
  };
  const dispatchWithPerListenerCheckpoints = async ({skipEnd = false} = {}) => {
    const startEvent = /** @type {Event} */ ({type: "scroll", target: scroll, currentTarget: root});
    for (const fn of rootCapture) {
      fn.call(root, startEvent);
      await drainMicrotasks();
    }
    const targetEvent = /** @type {Event} */ ({type: "scroll", target: scroll, currentTarget: scroll});
    const targets = skipEnd ? scrollTarget.slice(0, -1) : scrollTarget;
    for (const fn of targets) {
      fn.call(scroll, targetEvent);
      await drainMicrotasks();
    }
  };

  scroll.scrollTop = 0;
  await dispatchWithPerListenerCheckpoints();
  scroll.scrollTop = 15;
  await dispatchWithPerListenerCheckpoints();
  assert.equal(underlyingBatches, 0, "guard must survive microtask checkpoint between #onScrollStart and #onScrollLog");
  assert.equal(scroll.scrollTop, 15, "downward scroll inside pct < 0.01 must not snap back");

  assert.equal(await app.renderBatch(3), "ok:3", "#onScrollEnd synchronously clears scroll dispatch before any macrotask");
  assert.equal(underlyingBatches, 1);

  scroll.scrollTop = 10;
  await dispatchWithPerListenerCheckpoints({skipEnd: true});
  assert.equal(underlyingBatches, 1);
  await new Promise(resolve => setTimeout(resolve, 0));
  assert.equal(await app.renderBatch(4), "ok:4", "macrotask safety net clears dispatch when #onScrollEnd is skipped");
  assert.equal(underlyingBatches, 2);
});
