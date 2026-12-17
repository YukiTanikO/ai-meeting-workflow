import type { AuditAction, ExportStatus, Priority, ReviewStatus } from "@/types/database";

export const PRIORITY_LABELS: Record<Priority, { label: string; className: string }> = {
  high: { label: "高", className: "bg-red-50 text-red-800 ring-red-300" },
  medium: { label: "中", className: "bg-amber-50 text-amber-800 ring-amber-300" },
  low: { label: "低", className: "bg-slate-100 text-slate-700 ring-slate-300" },
};

export const REVIEW_STATUS_LABELS: Record<ReviewStatus, { label: string; className: string }> = {
  pending_review: { label: "レビュー待ち", className: "bg-sky-50 text-sky-800 ring-sky-300" },
  approved: { label: "承認済み", className: "bg-emerald-50 text-emerald-800 ring-emerald-300" },
  rejected: { label: "却下", className: "bg-slate-100 text-slate-500 ring-slate-300" },
};

export const EXPORT_STATUS_LABELS: Record<ExportStatus, string> = {
  not_exported: "未起票",
  exporting: "起票中",
  exported: "起票済み",
  export_failed: "起票失敗",
};

export const AUDIT_ACTION_LABELS: Record<AuditAction, string> = {
  extraction_started: "AI抽出を開始",
  extraction_succeeded: "AI抽出が完了",
  extraction_failed: "AI抽出が失敗",
  task_approved: "タスクを承認",
  task_rejected: "タスクを却下",
  task_edited: "タスクを編集",
  export_succeeded: "外部連携を実行",
  export_failed: "外部連携が失敗",
};
