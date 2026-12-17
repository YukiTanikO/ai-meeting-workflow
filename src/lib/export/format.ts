import { PRIORITY_LABELS } from "@/lib/labels";
import type { ItemType, Priority } from "@/types/database";
import type { GitHubIssuePayload, SlackMessagePayload } from "./types";

export type ExportableItem = {
  item_type: ItemType;
  title: string;
  description: string;
  assignee_hint: string | null;
  due_date_hint: string | null;
  priority: Priority;
};

const ITEM_TYPE_LABELS: Record<ItemType, string> = { task: "タスク", risk: "懸念点・リスク" };

export const ISSUE_MARKER_PREFIX = "ai-meeting-workflow:";

/** Hidden marker in the issue body, used to detect an already-created issue on retry. */
export function issueMarker(idempotencyKey: string): string {
  return `${ISSUE_MARKER_PREFIX}${idempotencyKey}`;
}

/** Prevent accidental @mentions (pings) of GitHub users from user/AI text. */
function noMentions(s: string): string {
  return s.replace(/@(?=[A-Za-z0-9_-])/g, "@​");
}

function tableCell(s: string): string {
  return noMentions(s).replace(/\r?\n/g, " ").replace(/\|/g, "\\|").trim();
}

/** Labels: type (task / risk) + priority. Missing labels are handled by the adapter. */
export function issueLabels(item: ExportableItem): string[] {
  return [item.item_type, `priority:${item.priority}`];
}

/** GitHub Issue title / body / labels for one approved item. */
export function buildGitHubIssue(
  item: ExportableItem,
  documentTitle: string,
  idempotencyKey: string,
): GitHubIssuePayload {
  const rows: [string, string][] = [
    ["種別", ITEM_TYPE_LABELS[item.item_type]],
    ["優先度", PRIORITY_LABELS[item.priority].label],
    ["担当（ヒント）", item.assignee_hint ?? "未定"],
    ["期限（ヒント）", item.due_date_hint ?? "未定"],
    ["元議事録", documentTitle],
  ];

  const body = [
    `<!-- ${issueMarker(idempotencyKey)} -->`,
    "| 項目 | 内容 |",
    "| --- | --- |",
    ...rows.map(([k, v]) => `| ${k} | ${tableCell(v)} |`),
    "",
    "## 詳細",
    "",
    item.description.trim() ? noMentions(item.description.trim()) : "_（詳細なし）_",
    "",
    "---",
    "_この Issue は、AI が議事録から抽出し人間が承認した項目から作成されました。_",
  ].join("\n");

  return {
    title: item.title.replace(/\s*\r?\n\s*/g, " ").trim().slice(0, 256),
    body,
    labels: issueLabels(item),
  };
}

/** Slack mrkdwn escaping: blocks <!channel>, <url|text> and similar injection. */
export function slackEscape(s: string): string {
  return s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

const SLACK_MAX_ITEMS = 20;

export type SlackItem = ExportableItem & { external_ref_url: string | null; external_id: string | null };

/** Slack Block Kit message summarising approved items. */
export function buildSlackMessage(documentTitle: string, items: SlackItem[]): SlackMessagePayload {
  const shown = items.slice(0, SLACK_MAX_ITEMS);
  const header = `承認済みアイテム（${items.length}件）: ${documentTitle}`;

  const blocks: Record<string, unknown>[] = [
    { type: "header", text: { type: "plain_text", text: header.slice(0, 150), emoji: false } },
  ];

  for (const item of shown) {
    const meta = [
      `優先度: ${PRIORITY_LABELS[item.priority].label}`,
      `担当: ${slackEscape(item.assignee_hint ?? "未定")}`,
      `期限: ${slackEscape(item.due_date_hint ?? "未定")}`,
    ].join(" ・ ");
    const issue =
      item.external_ref_url && item.external_ref_url.startsWith("https://github.com/")
        ? ` <${item.external_ref_url}|#${slackEscape(item.external_id ?? "Issue")}>`
        : "";
    blocks.push({
      type: "section",
      text: {
        type: "mrkdwn",
        text: `*[${ITEM_TYPE_LABELS[item.item_type]}] ${slackEscape(item.title)}*${issue}\n${meta}`.slice(0, 3000),
      },
    });
  }

  if (items.length > shown.length) {
    blocks.push({
      type: "context",
      elements: [{ type: "mrkdwn", text: `ほか ${items.length - shown.length} 件` }],
    });
  }

  const text = [
    header,
    ...shown.map((i) => `・[${ITEM_TYPE_LABELS[i.item_type]}] ${i.title}`),
  ].join("\n");

  return { text: slackEscape(text).slice(0, 3000), blocks };
}
