import { formatDateTime } from "@/lib/format";
import { AUDIT_ACTION_LABELS } from "@/lib/labels";
import { SAFE_EXPORT_ERROR_MESSAGES, type ExportErrorKind } from "@/lib/export/types";
import { SAFE_ERROR_MESSAGES, type ExtractionErrorKind } from "@/lib/extraction/messages";
import type { AuditLog } from "@/types/database";

const FIELD_LABELS: Record<string, string> = {
  item_type: "種別",
  title: "タイトル",
  description: "説明",
  assignee_hint: "担当",
  due_date_hint: "期限",
  priority: "優先度",
  review_status: "レビュー状態",
};

function str(meta: AuditLog["metadata"], key: string): string | undefined {
  if (meta && typeof meta === "object" && !Array.isArray(meta)) {
    const v = meta[key];
    if (typeof v === "string") return v;
    if (typeof v === "number") return String(v);
  }
  return undefined;
}

/**
 * One-line summary per entry. Internal error details stay in metadata
 * (server-side investigation); the UI shows only the safe message.
 */
function describe(log: AuditLog): string | null {
  const m = log.metadata;
  switch (log.action) {
    case "extraction_started":
      return [str(m, "provider"), str(m, "model")].filter(Boolean).join(" / ") || null;
    case "extraction_succeeded": {
      const inserted = str(m, "inserted_count");
      const replaced = str(m, "replaced_pending_count");
      const ms = str(m, "duration_ms");
      return [
        inserted !== undefined ? `${inserted}件を追加` : null,
        replaced && replaced !== "0" ? `未レビュー${replaced}件を置換` : null,
        ms ? `${(Number(ms) / 1000).toFixed(1)}秒` : null,
      ].filter(Boolean).join("・") || null;
    }
    case "extraction_failed": {
      const kind = str(m, "error_kind") as ExtractionErrorKind | undefined;
      return kind && kind in SAFE_ERROR_MESSAGES ? SAFE_ERROR_MESSAGES[kind] : null;
    }
    case "task_approved":
    case "task_rejected":
      return str(m, "title") ? `「${str(m, "title")}」` : null;
    case "task_edited": {
      const title = str(m, "title");
      const changes = m && typeof m === "object" && !Array.isArray(m) ? m.changes : null;
      const fields =
        changes && typeof changes === "object" && !Array.isArray(changes)
          ? Object.keys(changes).map((k) => FIELD_LABELS[k] ?? k)
          : [];
      return [title ? `「${title}」` : null, fields.length ? `${fields.join("・")}を変更` : null]
        .filter(Boolean)
        .join(" ") || null;
    }
    case "export_succeeded":
    case "export_failed": {
      const provider = str(m, "provider") === "slack" ? "Slack" : "GitHub";
      const dryRun = m && typeof m === "object" && !Array.isArray(m) && m.dry_run === true;
      const title = str(m, "title");
      const count = str(m, "item_count");
      const target = title ? `「${title}」` : count ? `${count}件` : "";
      if (log.action === "export_failed") {
        const kind = str(m, "error_kind") as ExportErrorKind | undefined;
        const reason = kind && kind in SAFE_EXPORT_ERROR_MESSAGES ? SAFE_EXPORT_ERROR_MESSAGES[kind] : "";
        return `${provider} ${target} ${reason}`.trim();
      }
      if (dryRun) return `${provider}（ドライラン・未送信） ${target}`.trim();
      const extId = str(m, "external_id");
      return provider === "GitHub" && extId ? `GitHub Issue #${extId} ${target}`.trim() : `${provider} ${target}`.trim();
    }
    default:
      return null;
  }
}

export function AuditLogList({ logs }: { logs: AuditLog[] }) {
  if (logs.length === 0) {
    return <p className="text-sm text-slate-500">まだ履歴はありません。</p>;
  }
  return (
    <ol className="space-y-2 text-sm">
      {logs.map((log) => {
        const detail = describe(log);
        const failed = log.action.endsWith("_failed");
        return (
          <li key={log.id} className="flex flex-wrap items-baseline gap-x-3 gap-y-0.5">
            <time dateTime={log.created_at} className="shrink-0 tabular-nums text-xs text-slate-500">
              {formatDateTime(log.created_at)}
            </time>
            <span className={`font-medium ${failed ? "text-red-700" : "text-slate-800"}`}>
              {AUDIT_ACTION_LABELS[log.action]}
            </span>
            {detail && <span className="text-xs text-slate-500">{detail}</span>}
          </li>
        );
      })}
    </ol>
  );
}
