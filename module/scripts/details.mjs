/**
 * Message details: every observable fact of one message, listed for the context menu entry.
 */
import {audienceDescription} from "./view.mjs";

const TEXT_EXCERPT = 300;

/**
 * List the facts of a record as label/value rows.
 * @param {import("./record.mjs").MessageRecord} record
 * @param {object|undefined} group   The record's repeat group across the whole log.
 * @param {import("./view.mjs").ViewContext} context
 * @returns {[string, string][]}
 */
export function detailRows(record, group, context) {
  const {t, clock} = context;
  const none = t("CHATLENS.Details.None");
  const speakerRefs = [
    record.speaker.actor && `Actor ${record.speaker.actor}`,
    record.speaker.token && `Token ${record.speaker.token}`,
    record.speaker.scene && `Scene ${record.speaker.scene}`
  ].filter(Boolean).join(" · ");
  const rows = [
    [t("CHATLENS.Details.Id"), record.id],
    [t("CHATLENS.Details.Time"), clock.full(record.timestamp)],
    [t("CHATLENS.Details.Kind"), `${t(`CHATLENS.Kind.${record.kind}`)} · ${t(`CHATLENS.Style.${record.style}`)}`],
    [t("CHATLENS.Details.Alias"), record.alias],
    [t("CHATLENS.Details.Author"), record.author.id ? `${record.author.name} (${record.author.id})` : record.author.name],
    [t("CHATLENS.Details.Speaker"), [record.actorName, speakerRefs].filter(Boolean).join(" · ") || none],
    [t("CHATLENS.Details.Audience"), audienceDescription(record, context)],
    [t("CHATLENS.Details.Rolls"), record.contentVisible
      ? (record.rolls.map(roll => `${roll.formula} = ${roll.total ?? "?"}`).join("\n") || none)
      : t("CHATLENS.Details.Concealed")],
    [t("CHATLENS.Details.Flags"), record.flagScopes.join(", ") || none]
  ];
  if (group && (group.ids.length > 1)) {
    rows.push([t("CHATLENS.Details.Repeat"), t("CHATLENS.Details.RepeatValue", {
      index: group.ids.indexOf(record.id) + 1, count: group.ids.length,
      first: clock.full(group.first), last: clock.full(group.last)
    })]);
  }
  const text = record.contentVisible ? record.text : t("CHATLENS.Details.Concealed");
  rows.push([t("CHATLENS.Details.Text"), text.length > TEXT_EXCERPT ? `${text.slice(0, TEXT_EXCERPT)}…` : (text || none)]);
  return rows;
}

/** Render detail rows as a definition list; values are text, never markup. */
export function renderDetails(doc, rows) {
  const list = doc.createElement("dl");
  list.className = "chat-lens-details";
  for (const [label, value] of rows) {
    const term = doc.createElement("dt");
    term.textContent = label;
    const description = doc.createElement("dd");
    description.textContent = value;
    list.append(term, description);
  }
  return list;
}

/**
 * Open the details dialog for a message.
 * @param {import("./controller.mjs").ChatLens} lens
 * @param {string} messageId
 * @param {import("./view.mjs").ViewContext} context
 */
export async function openDetails(lens, messageId, context) {
  const model = lens.model();
  const record = model.records.get(messageId);
  if (!record) return;
  const rows = detailRows(record, record.signature ? model.repeats.get(record.signature) : undefined, context);
  const content = renderDetails(document, rows).outerHTML;
  await foundry.applications.api.DialogV2.prompt({
    window: {title: context.t("CHATLENS.Details.Title", {name: record.alias}), icon: "fa-solid fa-circle-info"},
    classes: ["chat-lens-details-dialog"],
    position: {width: 440},
    content,
    ok: {label: context.t("CHATLENS.Details.Close"), icon: "fa-solid fa-check"},
    rejectClose: false
  });
}
