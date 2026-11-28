import {MODULE_ID} from "./constants.mjs";
import {ChatLens} from "./controller.mjs";
import {openDetails} from "./details.mjs";
import {createClock} from "./format.mjs";
import {LogView} from "./view.mjs";

const textTemplate = document.createElement("template");

/** Plain text of message markup. Template content is inert: no images load and no scripts run. */
function textOf(html) {
  textTemplate.innerHTML = html;
  const text = textTemplate.content.textContent ?? "";
  textTemplate.innerHTML = "";
  return text;
}

const lens = new ChatLens({
  messages: () => game.messages?.contents ?? [],
  environment: () => ({
    systemId: game.system.id,
    user: id => game.users.get(id),
    gmIds: game.users.filter(user => user.isGM).map(user => user.id),
    textOf,
    unknownUser: game.i18n.localize("CHAT.UnknownUser")
  }),
  schedule: callback => requestAnimationFrame(callback)
});

let context = null;
function viewContext() {
  return context ??= {
    t: (key, data) => (data ? game.i18n.format(key, data) : game.i18n.localize(key)),
    clock: createClock(game.i18n.lang),
    batchSize: () => CONFIG.ChatMessage.batchSize,
    onOpenDetails: messageId => openDetails(lens, messageId, viewContext())
  };
}

/** @type {Map<object, LogView>} */
const logViews = new Map();
let notificationView = null;
let notifyGated = false;

function attachLog(app) {
  const root = app.element;
  if (!root) return;
  const current = logViews.get(app);
  if (current?.root === root && current.log?.isConnected) {
    current.apply();
    return;
  }
  current?.disconnect();
  const view = new LogView(lens, {root, app, context: viewContext()});
  if (view.connect()) logViews.set(app, view);
  if (!app.isPopout) {
    attachNotifications();
    gateNotifications(app);
  }
}

function attachNotifications() {
  const root = document.getElementById("chat-notifications");
  if (!root || (notificationView?.root === root)) return;
  notificationView?.disconnect();
  notificationView = new LogView(lens, {root, notifications: true, context: viewContext()});
  if (!notificationView.connect()) notificationView = null;
}

/**
 * Skip the chat notification for a notice that repeats an earlier one. This is the module's only
 * interception of chat log behavior: `ChatLog#notify` is public and covers the card, the tab pip,
 * and the sound together, so one check keeps all three quiet for repeats.
 */
function gateNotifications(app) {
  if (notifyGated || (typeof app.notify !== "function")) return;
  notifyGated = true;
  const notify = app.notify;
  app.notify = function(message, options) {
    if (lens.isRepeatedNotice(message)) return;
    return notify.call(this, message, options);
  };
}

Hooks.on("renderChatLog", attachLog);
Hooks.on("closeChatLog", app => {
  logViews.get(app)?.disconnect();
  logViews.delete(app);
});

for (const hook of ["createChatMessage", "updateChatMessage", "deleteChatMessage"]) Hooks.on(hook, () => lens.invalidate());
for (const hook of ["createUser", "updateUser", "deleteUser"]) Hooks.on(hook, () => lens.forgetRecords());

Hooks.on("getChatMessageContextOptions", (_app, options) => {
  options.push({
    name: "CHATLENS.Details.Menu",
    icon: '<i class="fa-solid fa-circle-info"></i>',
    condition: li => lens.model().records.has(li.dataset.messageId),
    callback: li => openDetails(lens, li.dataset.messageId, viewContext())
  });
});

Hooks.once("ready", () => {
  if (ui.chat?.rendered) attachLog(ui.chat);
  game.modules.get(MODULE_ID).api = {
    /** The current message model: records, repeat groups, and the applied lens. */
    model: () => lens.model(),
    /** The live view state; change it through `update`. */
    state: lens.state,
    update: change => lens.update(change)
  };
});
