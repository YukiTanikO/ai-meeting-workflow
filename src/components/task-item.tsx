"use client";

import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { setTaskReviewStatus, updateTask, type TaskActionResult } from "@/app/documents/[id]/task-actions";
import { TaskExportControls } from "@/components/task-export-controls";
import type { ExportModes, GitHubIssuePreview } from "@/lib/export/types";
import { EXPORT_STATUS_LABELS, PRIORITY_LABELS, REVIEW_STATUS_LABELS } from "@/lib/labels";
import {
  TASK_DESCRIPTION_MAX,
  TASK_HINT_MAX,
  TASK_TITLE_MAX,
  type TaskEditField,
  type TaskEditInput,
} from "@/lib/tasks/validation";
import { ITEM_TYPES, PRIORITIES, type ExtractedTask, type ReviewStatus } from "@/types/database";

const ITEM_TYPE_LABELS = { task: "タスク", risk: "懸念点・リスク" } as const;

function Pill({ label, className }: { label: string; className: string }) {
  return (
    <span className={`inline-flex shrink-0 items-center rounded-full px-2 py-0.5 text-xs font-medium ring-1 ring-inset ${className}`}>
      {label}
    </span>
  );
}

const inputClass =
  "w-full rounded-md border border-slate-300 px-2.5 py-1.5 text-sm outline-none focus:border-slate-500 focus:ring-2 focus:ring-slate-200 aria-invalid:border-red-400";

type TaskItemProps = {
  item: ExtractedTask;
  exportModes: ExportModes;
  lastDryRun: GitHubIssuePreview | null;
};

export function TaskItem({ item, exportModes, lastDryRun }: TaskItemProps) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [editing, setEditing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [fieldErrors, setFieldErrors] = useState<Partial<Record<TaskEditField, string>>>({});
  const [form, setForm] = useState<TaskEditInput>(() => toForm(item));

  const locked = item.export_status === "exporting" || item.export_status === "exported";

  function run(action: () => Promise<TaskActionResult>, onSuccess?: () => void) {
    setError(null);
    startTransition(async () => {
      const result = await action();
      if (result.ok) {
        setFieldErrors({});
        onSuccess?.();
      } else {
        setError(result.error);
        setFieldErrors(result.fieldErrors ?? {});
        router.refresh(); // show the latest server state (e.g. after a conflict)
      }
    });
  }

  function review(status: ReviewStatus) {
    run(() => setTaskReviewStatus(item.id, status, item.updated_at));
  }

  function startEdit() {
    setForm(toForm(item));
    setFieldErrors({});
    setError(null);
    setEditing(true);
  }

  function save(e: React.FormEvent) {
    e.preventDefault();
    run(() => updateTask(item.id, form, item.updated_at), () => setEditing(false));
  }

  const set = <K extends TaskEditField>(key: K, value: TaskEditInput[K]) =>
    setForm((f) => ({ ...f, [key]: value }));

  const priority = PRIORITY_LABELS[item.priority];
  const reviewLabel = REVIEW_STATUS_LABELS[item.review_status];
  const edited = item.updated_at !== item.created_at;

  if (editing) {
    return (
      <li className="rounded-lg border border-slate-300 bg-white p-4 ring-2 ring-slate-100">
        <form onSubmit={save} className="space-y-3" aria-label={`「${item.title}」を編集`}>
          <div className="grid gap-3 sm:grid-cols-[10rem_1fr]">
            <Field label="種別" id={`${item.id}-type`}>
              <select
                id={`${item.id}-type`}
                value={form.item_type}
                onChange={(e) => set("item_type", e.target.value as TaskEditInput["item_type"])}
                className={inputClass}
              >
                {ITEM_TYPES.map((t) => (
                  <option key={t} value={t}>{ITEM_TYPE_LABELS[t]}</option>
                ))}
              </select>
            </Field>
            <Field label="タイトル" id={`${item.id}-title`} error={fieldErrors.title}>
              <input
                id={`${item.id}-title`}
                value={form.title}
                maxLength={TASK_TITLE_MAX}
                required
                onChange={(e) => set("title", e.target.value)}
                aria-invalid={Boolean(fieldErrors.title)}
                className={inputClass}
              />
            </Field>
          </div>
          <Field label="説明" id={`${item.id}-desc`} error={fieldErrors.description}>
            <textarea
              id={`${item.id}-desc`}
              value={form.description}
              maxLength={TASK_DESCRIPTION_MAX}
              rows={3}
              onChange={(e) => set("description", e.target.value)}
              aria-invalid={Boolean(fieldErrors.description)}
              className={inputClass}
            />
          </Field>
          <div className="grid gap-3 sm:grid-cols-3">
            <Field label="優先度" id={`${item.id}-priority`}>
              <select
                id={`${item.id}-priority`}
                value={form.priority}
                onChange={(e) => set("priority", e.target.value as TaskEditInput["priority"])}
                className={inputClass}
              >
                {PRIORITIES.map((p) => (
                  <option key={p} value={p}>{PRIORITY_LABELS[p].label}</option>
                ))}
              </select>
            </Field>
            <Field label="担当" id={`${item.id}-assignee`} error={fieldErrors.assignee_hint}>
              <input
                id={`${item.id}-assignee`}
                value={form.assignee_hint}
                maxLength={TASK_HINT_MAX}
                placeholder="未定"
                onChange={(e) => set("assignee_hint", e.target.value)}
                aria-invalid={Boolean(fieldErrors.assignee_hint)}
                className={inputClass}
              />
            </Field>
            <Field label="期限" id={`${item.id}-due`} error={fieldErrors.due_date_hint}>
              <input
                id={`${item.id}-due`}
                value={form.due_date_hint}
                maxLength={TASK_HINT_MAX}
                placeholder="未定（例: 12/20、来週金曜）"
                onChange={(e) => set("due_date_hint", e.target.value)}
                aria-invalid={Boolean(fieldErrors.due_date_hint)}
                className={inputClass}
              />
            </Field>
          </div>
          {error && <p role="alert" className="text-xs text-red-700">{error}</p>}
          <div className="flex justify-end gap-2">
            <button
              type="button"
              onClick={() => setEditing(false)}
              disabled={pending}
              className="rounded-md border border-slate-300 px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50"
            >
              キャンセル
            </button>
            <button
              type="submit"
              disabled={pending}
              className="rounded-md bg-slate-900 px-3 py-1.5 text-xs font-medium text-white hover:bg-slate-700 disabled:opacity-50"
            >
              {pending ? "保存中…" : "保存"}
            </button>
          </div>
        </form>
      </li>
    );
  }

  return (
    <li
      aria-busy={pending}
      className={`rounded-lg border bg-white p-4 transition ${
        item.review_status === "approved"
          ? "border-emerald-200"
          : item.review_status === "rejected"
            ? "border-slate-200 opacity-60"
            : "border-slate-200"
      }`}
    >
      <div className="flex flex-wrap items-start gap-2">
        <Pill label={`優先度: ${priority.label}`} className={priority.className} />
        <h4 className={`min-w-0 flex-1 break-words font-medium text-slate-900 ${item.review_status === "rejected" ? "line-through" : ""}`}>
          {item.title}
        </h4>
        {edited && item.review_status === "pending_review" && (
          <Pill label="編集済み" className="bg-violet-50 text-violet-800 ring-violet-300" />
        )}
        <Pill label={reviewLabel.label} className={reviewLabel.className} />
      </div>
      {item.description && (
        <p className="mt-2 whitespace-pre-wrap break-words text-sm leading-relaxed text-slate-700">{item.description}</p>
      )}
      <dl className="mt-3 flex flex-wrap gap-x-6 gap-y-1 text-xs text-slate-500">
        <div className="flex gap-1">
          <dt>担当:</dt>
          <dd className="text-slate-700">{item.assignee_hint ?? "未定"}</dd>
        </div>
        <div className="flex gap-1">
          <dt>期限:</dt>
          <dd className="text-slate-700">{item.due_date_hint ?? "未定"}</dd>
        </div>
        <div className="flex gap-1">
          <dt>起票:</dt>
          <dd className="text-slate-700">{EXPORT_STATUS_LABELS[item.export_status]}</dd>
        </div>
      </dl>

      <TaskExportControls item={item} modes={exportModes} lastDryRun={lastDryRun} />

      <div className="mt-3 flex flex-wrap items-center justify-end gap-2 border-t border-slate-100 pt-3">
        {error && <p role="alert" className="mr-auto text-xs text-red-700">{error}</p>}
        {locked && (
          <span className="mr-auto text-xs text-slate-500">起票済みの項目は編集・レビュー変更できません。</span>
        )}
        {item.review_status !== "pending_review" && (
          <ActionButton onClick={() => review("pending_review")} disabled={pending || locked} variant="ghost">
            レビュー待ちに戻す
          </ActionButton>
        )}
        <ActionButton onClick={startEdit} disabled={pending || locked} variant="outline">
          編集
        </ActionButton>
        {item.review_status !== "rejected" && (
          <ActionButton onClick={() => review("rejected")} disabled={pending || locked} variant="danger">
            却下
          </ActionButton>
        )}
        {item.review_status !== "approved" && (
          <ActionButton onClick={() => review("approved")} disabled={pending || locked} variant="primary">
            {pending ? "処理中…" : "承認"}
          </ActionButton>
        )}
      </div>
    </li>
  );
}

function toForm(item: ExtractedTask): TaskEditInput {
  return {
    item_type: item.item_type,
    title: item.title,
    description: item.description,
    assignee_hint: item.assignee_hint ?? "",
    due_date_hint: item.due_date_hint ?? "",
    priority: item.priority,
  };
}

function Field({ label, id, error, children }: { label: string; id: string; error?: string; children: React.ReactNode }) {
  return (
    <div>
      <label htmlFor={id} className="mb-1 block text-xs font-medium text-slate-600">{label}</label>
      {children}
      {error && <p className="mt-1 text-xs text-red-700">{error}</p>}
    </div>
  );
}

const VARIANTS = {
  primary: "bg-emerald-700 text-white hover:bg-emerald-600",
  danger: "border border-red-200 text-red-700 hover:bg-red-50",
  outline: "border border-slate-300 text-slate-700 hover:bg-slate-50",
  ghost: "text-slate-500 hover:text-slate-800 hover:bg-slate-50",
} as const;

function ActionButton({
  variant,
  children,
  ...props
}: { variant: keyof typeof VARIANTS } & React.ButtonHTMLAttributes<HTMLButtonElement>) {
  return (
    <button
      type="button"
      {...props}
      className={`rounded-md px-3 py-1.5 text-xs font-medium transition disabled:cursor-not-allowed disabled:opacity-50 ${VARIANTS[variant]}`}
    >
      {children}
    </button>
  );
}
