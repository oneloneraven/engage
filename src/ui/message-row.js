import { h, icon } from "./dom.js";
import { kindLabel, mailTime, senderName } from "./format.js";

export const STAR_ICON = ["M12 3.5l2.6 5.4 5.9.8-4.3 4.1 1 5.8L12 16.8l-5.2 2.8 1-5.8-4.3-4.1 5.9-.8z"];
const REPLY_ICON = ["M9 14 4 9l5-5", "M4 9h10a6 6 0 0 1 6 6v5"];

/**
 * A message in a list: who it's from and when, its subject, a line of it, and what it is or needs when that applies.
 * @param {import("./api.js").ItemSummary} item
 * @param {{ href: string, isCurrent?: boolean }} options
 */
export function messageRow(item, { href, isCurrent = false }) {
  const isUnread = item.readAt === null && item.archivedAt === null;
  return h(
    "a",
    {
      class: `row-link${isUnread ? " unread" : ""}`,
      href,
      "data-link": "",
      ...(isCurrent && { "aria-current": "true" }),
    },
    h("span", { class: "unread-mark", "aria-hidden": "true" }),
    h(
      "span",
      { class: "row-body" },
      h(
        "span",
        { class: "row-top" },
        h(
          "span",
          { class: "row-who" },
          isUnread && h("span", { class: "visually-hidden" }, "Unread: "),
          senderName(item),
        ),
        h(
          "span",
          { class: "row-time" },
          item.starred && [icon(...STAR_ICON), h("span", { class: "visually-hidden" }, "Starred, ")],
          h("time", { datetime: item.lastActivityAt }, mailTime(item.lastActivityAt)),
        ),
      ),
      item.subject?.trim() && h("span", { class: "row-title" }, item.subject.trim()),
      item.preview && h("span", { class: "row-preview" }, item.preview),
      h(
        "span",
        { class: "row-tags" },
        item.replyOwedAt && h("span", { class: "owed" }, icon(...REPLY_ICON), "Reply owed"),
        item.kind !== "email" && h("span", null, kindLabel(item.kind)),
        item.archivedAt && h("span", null, "Archived"),
      ),
    ),
  );
}
