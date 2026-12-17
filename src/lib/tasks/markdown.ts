import { PRIORITY_LABELS } from "@/lib/labels";
import type { ExtractedTask, ItemType } from "@/types/database";

export type MarkdownTask = Pick<
  ExtractedTask,
  "id" | "item_type" | "title" | "description" | "assignee_hint" | "due_date_hint" | "priority"
>;

const SECTIONS: { type: ItemType; heading: string; checkbox: boolean }[] = [
  { type: "task", heading: "アクションタスク", checkbox: true },
  { type: "risk", heading: "懸念点・リスク", checkbox: false },
];

const PRIORITY_ORDER = { high: 0, medium: 1, low: 2 } as const;

/** Single-line inline text: collapse newlines and escape Markdown syntax. */
function inline(s: string): string {
  return s
    .replace(/\s*\r?\n\s*/g, " ")
    .replace(/([\\`*_{}[\]<>#|!])/g, "\\$1")
    .trim();
}

/** Multi-line block text indented under a list item; escapes HTML-ish tags. */
function block(s: string, indent: string): string {
  return s
    .trim()
    .split(/\r?\n/)
    .map((line) => `${indent}${line.replace(/</g, "&lt;").replace(/>/g, "&gt;")}`)
    .join("\n");
}

/**
 * Markdown for approved items, e.g. for pasting into GitHub Issues / Slack /
 * Notion. Pure function (no clock), so server and client produce the same text.
 */
export function buildApprovedMarkdown(documentTitle: string, items: MarkdownTask[]): string {
  const lines: string[] = [`# ${inline(documentTitle)}：承認済みアイテム`, ""];

  for (const section of SECTIONS) {
    const list = items
      .filter((i) => i.item_type === section.type)
      .sort((a, b) => PRIORITY_ORDER[a.priority] - PRIORITY_ORDER[b.priority]);
    if (list.length === 0) continue;

    lines.push(`## ${section.heading}（${list.length}件）`, "");
    for (const item of list) {
      const meta = [
        `優先度: ${PRIORITY_LABELS[item.priority].label}`,
        `担当: ${item.assignee_hint ? inline(item.assignee_hint) : "未定"}`,
        `期限: ${item.due_date_hint ? inline(item.due_date_hint) : "未定"}`,
      ].join(" / ");
      const bullet = section.checkbox ? "- [ ]" : "-";
      lines.push(`${bullet} **${inline(item.title)}**（${meta}）`);
      if (item.description.trim()) lines.push(block(item.description, "  "));
    }
    lines.push("");
  }

  if (items.length === 0) lines.push("_承認済みのアイテムはありません。_", "");
  return lines.join("\n").trimEnd() + "\n";
}
