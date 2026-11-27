import test from "node:test";
import assert from "node:assert/strict";
import {JSDOM} from "jsdom";
import {ChatLens} from "../module/scripts/controller.mjs";
import {LOAD_IDLE_LIMIT, LogView} from "../module/scripts/view.mjs";
import {detailRows, renderDetails} from "../module/scripts/details.mjs";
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
function fixture(t, {messages, rendered = messages.map(m => m.id)}) {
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
  const view = new LogView(lens, {root, app, context: viewContext()});
  view.connect();
  return {doc, root, log, lens, view, app, collection};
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

test("the bar sits before the scroll area and the cards gain meta lines without structural change", t => {
  const {root, log} = fixture(t, {messages: history()});
  assert.equal(root.firstElementChild.className, "chat-lens-bar");
  assert.equal(log.children.length, 6, "no elements are inserted into the log list");
  const meta = log.querySelector('[data-message-id="w1"] > .message-header + .chat-lens-meta');
  assert.ok(meta);
  assert.equal(meta.querySelector(".chat-lens-kind").dataset.kind, "chat");
  const audience = meta.querySelector(".chat-lens-audience");
  assert.equal(audience.dataset.audience, "whisper");
  assert.equal(audience.textContent, "Player2");
  assert.match(meta.querySelector(".chat-lens-time").getAttribute("datetime"), /^2026-11-27T12:05/);
  const publicAudience = log.querySelector('[data-message-id="c1"] .chat-lens-audience');
  assert.equal(publicAudience.querySelector("span"), null, "public shows an icon only");
  assert.equal(publicAudience.getAttribute("aria-label"), "CHATLENS.Audience.public");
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

test("repeated notices hide behind their latest occurrence and expand on click", t => {
  const {root, log, lens} = fixture(t, {messages: history()});
  assert.deepEqual(visibleIds(log), ["c1", "r1", "n3", "w1"]);
  assert.equal(summary(root), 'CHATLENS.Status.Shown{"shown":4,"total":6} · CHATLENS.Status.Merged{"count":2}');
  const repeat = log.querySelector('[data-message-id="n3"] .chat-lens-repeat');
  assert.equal(repeat.textContent, 'CHATLENS.Repeat.Count{"count":3}');
  assert.equal(repeat.getAttribute("aria-pressed"), "false");
  repeat.click();
  assert.deepEqual(visibleIds(log), ["n1", "c1", "n2", "r1", "n3", "w1"]);
  assert.equal(log.querySelector('[data-message-id="n1"] .chat-lens-repeat').getAttribute("aria-pressed"), "true");
  assert.equal(lens.state.expanded.size, 1);
  log.querySelector('[data-message-id="n1"] .chat-lens-repeat').click();
  assert.deepEqual(visibleIds(log), ["c1", "r1", "n3", "w1"]);
});

test("kind chips and the private toggle filter the log and report counts", t => {
  const {root, log} = fixture(t, {messages: history()});
  const chip = kind => root.querySelector(`[data-lens-kind="${kind}"]`);
  assert.equal(chip("notice").querySelector(".chat-lens-chip-count").textContent, "3");
  assert.equal(chip("all").getAttribute("aria-pressed"), "true");
  chip("roll").click();
  assert.deepEqual(visibleIds(log), ["r1"]);
  assert.equal(chip("roll").getAttribute("aria-pressed"), "true");
  assert.equal(chip("all").getAttribute("aria-pressed"), "false");
  assert.ok(root.querySelector(".chat-lens-bar").classList.contains("filtering"));
  assert.equal(root.querySelector('[data-lens-command="reset"]').hidden, false);
  root.querySelector('[data-lens-command="reset"]').click();
  assert.deepEqual(visibleIds(log), ["c1", "r1", "n3", "w1"]);
  root.querySelector('[data-lens-toggle="privateOnly"]').click();
  assert.deepEqual(visibleIds(log), ["n3", "w1"]);
  assert.equal(chip("usage").classList.contains("empty"), true);
});

test("search applies after typing, Escape clears it, and an empty result says so", async t => {
  const {root, log, doc} = fixture(t, {messages: history()});
  const search = root.querySelector(".chat-lens-search");
  search.value = "zzz";
  search.dispatchEvent(new doc.defaultView.Event("input", {bubbles: true}));
  assert.equal(visibleIds(log).length, 4, "search waits for typing to pause");
  await new Promise(resolve => setTimeout(resolve, 200));
  assert.deepEqual(visibleIds(log), []);
  assert.equal(summary(root), 'CHATLENS.Status.Empty{"total":6}');
  const escape = new doc.defaultView.KeyboardEvent("keydown", {key: "Escape", bubbles: true, cancelable: true});
  let escaped = false;
  root.addEventListener("keydown", () => escaped = true);
  search.dispatchEvent(escape);
  assert.equal(escaped, false, "Escape that clears the search does not reach Foundry");
  assert.equal(search.value, "");
  assert.equal(visibleIds(log).length, 4);
});

test("merging can be turned off from the bar", t => {
  const {root, log} = fixture(t, {messages: history()});
  const toggle = root.querySelector('[data-lens-toggle="merge"]');
  assert.equal(toggle.getAttribute("aria-pressed"), "true");
  toggle.click();
  assert.equal(visibleIds(log).length, 6);
  assert.equal(log.querySelector('[data-message-id="n1"] .chat-lens-repeat').getAttribute("aria-pressed"), "true");
});

test("new cards are decorated and merged as the chat log appends them", async t => {
  const {log, lens, collection, doc} = fixture(t, {messages: history()});
  collection.push(notice("n4", 6));
  lens.invalidate();
  log.append(card(doc, "n4"));
  await flush();
  assert.deepEqual(visibleIds(log), ["c1", "r1", "w1", "n4"]);
  assert.equal(log.querySelector('[data-message-id="n4"] .chat-lens-repeat').textContent, 'CHATLENS.Repeat.Count{"count":4}');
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

test("counts cover the whole collection and earlier matches load through the chat log", async t => {
  const messages = Array.from({length: 7}, (_, index) => message({id: `m${index}`, at: index, content: index % 2 ? "odd" : "even"}));
  const {root, log, view, app} = fixture(t, {messages, rendered: ["m5", "m6"]});
  assert.equal(summary(root), 'CHATLENS.Status.Shown{"shown":7,"total":7}');
  const load = root.querySelector('[data-lens-command="loadEarlier"]');
  assert.equal(load.hidden, false);
  assert.equal(load.textContent, 'CHATLENS.Status.LoadEarlier{"count":5}');
  root.querySelector(".chat-lens-search").value = "";
  view.lens.update(state => {
    state.query = "odd";
  });
  assert.equal(view.unloadedCount(), 2, "only matches count as unloaded");
  await view.loadEarlier();
  assert.deepEqual(visibleIds(log), ["m1", "m3", "m5"]);
  assert.equal(app.batches, 2, "loading stops once the earliest match is on screen");
  assert.equal(load.hidden, true);
  assert.equal(load.disabled, false);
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
  root.querySelector('[data-lens-kind="all"]').click();
  assert.equal(log.querySelectorAll(".chat-lens-section").length, 2, "labels are not duplicated on reapply");
});

test("the notification stack is decorated but never filtered", t => {
  const {doc, lens} = fixture(t, {messages: history()});
  const root = doc.getElementById("chat-notifications");
  root.querySelector(".chat-log").append(card(doc, "n1"));
  const view = new LogView(lens, {root, notifications: true, context: viewContext()});
  view.connect();
  const li = root.querySelector('[data-message-id="n1"]');
  assert.ok(li.querySelector(".chat-lens-meta"));
  assert.equal(li.hasAttribute("data-chat-lens-hidden"), false);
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

test("details list the observable facts as text", t => {
  const {lens, doc} = fixture(t, {messages: history()});
  const model = lens.model();
  const n2 = model.records.get("n2");
  const rows = Object.fromEntries(detailRows(n2, model.repeats.get(n2.signature), viewContext()));
  assert.equal(rows["CHATLENS.Details.Id"], "n2");
  assert.equal(rows["CHATLENS.Details.Author"], "Gamemaster (gm)");
  assert.equal(rows["CHATLENS.Details.Audience"], 'CHATLENS.Audience.With{"label":"CHATLENS.Audience.gm","names":"Gamemaster, Assistant"}');
  assert.match(rows["CHATLENS.Details.Repeat"], /"index":2,"count":3/);
  assert.equal(rows["CHATLENS.Details.Rolls"], "CHATLENS.Details.None");
  const roll = Object.fromEntries(detailRows(model.records.get("r1"), undefined, viewContext()));
  assert.equal(roll["CHATLENS.Details.Rolls"], "1d20 = 12");
  assert.equal(roll["CHATLENS.Details.Repeat"], undefined);
  const list = renderDetails(doc, [["<b>", "<script>x</script>"]]);
  assert.equal(list.querySelector("dd").textContent, "<script>x</script>");
  assert.equal(list.querySelector("script"), null);
});

test("concealed rolls show no results in details", t => {
  const hidden = message({id: "h", whisper: ["gm"], author: "gm", rolls: [{formula: "1d20", total: 17}], contentVisible: false});
  const {lens} = fixture(t, {messages: [hidden]});
  const rows = Object.fromEntries(detailRows(lens.model().records.get("h"), undefined, viewContext()));
  assert.equal(rows["CHATLENS.Details.Rolls"], "CHATLENS.Details.Concealed");
  assert.equal(rows["CHATLENS.Details.Text"], "CHATLENS.Details.Concealed");
});
