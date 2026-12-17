"use client";

import { useState, useTransition } from "react";
import { exportTaskToGitHubAction, notifySlackAction } from "@/app/documents/[id]/export-actions";
import type { ExportModes, GitHubIssuePreview, SlackMessagePayload } from "@/lib/export/types";
import type { ExtractedTask } from "@/types/database";

type Props = {
  item: ExtractedTask;
  modes: ExportModes;
  /** Latest GitHub dry-run preview for this item (from audit_logs), if any. */
  lastDryRun: GitHubIssuePreview | null;
};

type Feedback =
  | { tone: "ok" | "error"; text: string; slackPreview?: SlackMessagePayload | null }
  | null;

export function TaskExportControls({ item, modes, lastDryRun }: Props) {
  const [pending, startTransition] = useTransition();
  const [feedback, setFeedback] = useState<Feedback>(null);

  if (item.review_status !== "approved") return null;

  const exportable = item.export_status === "not_exported" || item.export_status === "export_failed";
  const githubLabel = modes.github.live
    ? item.export_status === "export_failed" ? "GitHub に再起票" : "GitHub に起票"
    : "GitHub 起票（ドライラン）";

  function exportToGitHub() {
    setFeedback(null);
    startTransition(async () => {
      const r = await exportTaskToGitHubAction(item.id);
      if (!r.ok) setFeedback({ tone: "error", text: r.error });
      else if (r.dryRun) setFeedback({ tone: "ok", text: "ドライランを実行しました（GitHub には送信していません）。" });
      else setFeedback({ tone: "ok", text: `GitHub Issue #${r.externalId} を作成しました。` });
    });
  }

  function notify() {
    setFeedback(null);
    startTransition(async () => {
      const r = await notifySlackAction(item.document_id, [item.id]);
      if (!r.ok) setFeedback({ tone: "error", text: r.error });
      else if (r.dryRun) setFeedback({ tone: "ok", text: "Slack 通知のドライランを実行しました（送信していません）。", slackPreview: r.preview });
      else setFeedback({ tone: "ok", text: "Slack に通知しました。" });
    });
  }

  const issueUrl =
    item.external_ref_url && item.external_ref_url.startsWith("https://github.com/") ? item.external_ref_url : null;

  return (
    <div className="mt-3 space-y-2 rounded-md bg-slate-50 p-3 text-xs">
      <div className="flex flex-wrap items-center gap-2">
        <span className="font-semibold text-slate-600">外部連携</span>

        {item.export_status === "exported" && (
          <span className="inline-flex items-center gap-1 rounded-full bg-emerald-50 px-2 py-0.5 font-medium text-emerald-800 ring-1 ring-inset ring-emerald-300">
            起票済み
            {issueUrl ? (
              <a href={issueUrl} target="_blank" rel="noopener noreferrer" className="underline hover:text-emerald-950">
                GitHub Issue #{item.external_id}
              </a>
            ) : (
              <span>#{item.external_id}</span>
            )}
          </span>
        )}
        {item.export_status === "exporting" && (
          <span className="rounded-full bg-amber-50 px-2 py-0.5 font-medium text-amber-800 ring-1 ring-inset ring-amber-300">
            起票処理中…
          </span>
        )}
        {exportable && lastDryRun && (
          <span className="rounded-full bg-sky-50 px-2 py-0.5 font-medium text-sky-800 ring-1 ring-inset ring-sky-300">
            ドライラン済
          </span>
        )}

        <div className="ml-auto flex flex-wrap gap-2">
          <button
            type="button"
            onClick={notify}
            disabled={pending || item.export_status === "exporting"}
            className="rounded-md border border-slate-300 bg-white px-2.5 py-1 font-medium text-slate-700 hover:bg-slate-100 disabled:cursor-not-allowed disabled:opacity-50"
          >
            {modes.slack.live ? "Slack に通知" : "Slack 通知（ドライラン）"}
          </button>
          {exportable && (
            <button
              type="button"
              onClick={exportToGitHub}
              disabled={pending}
              className="rounded-md bg-slate-900 px-2.5 py-1 font-medium text-white hover:bg-slate-700 disabled:cursor-not-allowed disabled:opacity-50"
            >
              {pending ? "処理中…" : githubLabel}
            </button>
          )}
        </div>
      </div>

      {item.export_status === "export_failed" && item.export_error && (
        <p role="alert" className="text-red-700">前回の起票に失敗しました: {item.export_error}</p>
      )}
      {feedback && (
        <p role={feedback.tone === "error" ? "alert" : "status"} className={feedback.tone === "error" ? "text-red-700" : "text-emerald-800"}>
          {feedback.text}
        </p>
      )}

      {exportable && lastDryRun && (
        <details>
          <summary className="cursor-pointer text-slate-500 hover:text-slate-800">GitHub 起票内容のプレビュー（ドライラン）</summary>
          <div className="mt-2 space-y-1 rounded bg-white p-2 ring-1 ring-slate-200">
            <p><span className="text-slate-500">タイトル:</span> {lastDryRun.title}</p>
            <p><span className="text-slate-500">ラベル:</span> {lastDryRun.labels.join(", ") || "なし"}</p>
            <pre className="max-h-60 overflow-auto whitespace-pre-wrap font-mono text-[11px] leading-relaxed text-slate-700">{lastDryRun.body}</pre>
          </div>
        </details>
      )}
      {feedback?.slackPreview && (
        <details open>
          <summary className="cursor-pointer text-slate-500 hover:text-slate-800">Slack 送信内容のプレビュー（ドライラン）</summary>
          <pre className="mt-2 max-h-60 overflow-auto whitespace-pre-wrap rounded bg-white p-2 font-mono text-[11px] leading-relaxed text-slate-700 ring-1 ring-slate-200">
            {JSON.stringify(feedback.slackPreview, null, 2)}
          </pre>
        </details>
      )}
    </div>
  );
}
