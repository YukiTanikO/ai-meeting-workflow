"use client";

import { useState, useTransition } from "react";
import { exportApprovedToGitHubAction, notifySlackAction } from "@/app/documents/[id]/export-actions";
import type { ExportModes, SlackMessagePayload } from "@/lib/export/types";

type Props = {
  documentId: string;
  modes: ExportModes;
  approvedCount: number;
  /** Approved and not yet exported (not_exported / export_failed). */
  exportableCount: number;
};

type Feedback = { tone: "ok" | "error"; text: string; slackPreview?: SlackMessagePayload | null } | null;

export function ExportPanel({ documentId, modes, approvedCount, exportableCount }: Props) {
  const [pending, startTransition] = useTransition();
  const [feedback, setFeedback] = useState<Feedback>(null);

  function bulkGitHub() {
    setFeedback(null);
    startTransition(async () => {
      const r = await exportApprovedToGitHubAction(documentId);
      if (!r.ok) return setFeedback({ tone: "error", text: r.error });
      const parts = [
        r.exported ? `${r.exported}件を起票` : null,
        r.dryRuns ? `${r.dryRuns}件をドライラン` : null,
        r.skipped ? `${r.skipped}件は処理中・起票済みのためスキップ` : null,
        r.failed ? `${r.failed}件が失敗` : null,
        r.remaining ? `残り${r.remaining}件（もう一度実行してください）` : null,
      ].filter(Boolean);
      setFeedback({
        tone: r.failed ? "error" : "ok",
        text: `${parts.join("・")}しました。${r.firstError ? ` ${r.firstError}` : ""}`,
      });
    });
  }

  function slackSummary() {
    setFeedback(null);
    startTransition(async () => {
      const r = await notifySlackAction(documentId);
      if (!r.ok) return setFeedback({ tone: "error", text: r.error });
      setFeedback(
        r.dryRun
          ? { tone: "ok", text: `承認済み${r.count}件の Slack 通知をドライランしました（送信していません）。`, slackPreview: r.preview }
          : { tone: "ok", text: `承認済み${r.count}件を Slack に通知しました。` },
      );
    });
  }

  return (
    <div className="rounded-lg border border-slate-200 bg-white p-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h3 className="text-sm font-semibold text-slate-800">外部ツールへの起票・通知</h3>
          <ul className="mt-1 space-y-0.5 text-xs text-slate-500">
            <li>
              GitHub Issues:{" "}
              {modes.github.live ? (
                <span className="font-medium text-slate-700">{modes.github.repo} に起票</span>
              ) : (
                <span className="font-medium text-sky-700">未設定（ドライラン：送信せず内容を確認）</span>
              )}
              {modes.github.note && <span className="ml-1 text-amber-700">{modes.github.note}</span>}
            </li>
            <li>
              Slack:{" "}
              {modes.slack.live ? (
                <span className="font-medium text-slate-700">Incoming Webhook に通知</span>
              ) : (
                <span className="font-medium text-sky-700">未設定（ドライラン）</span>
              )}
              {modes.slack.note && <span className="ml-1 text-amber-700">{modes.slack.note}</span>}
            </li>
          </ul>
        </div>
        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            onClick={slackSummary}
            disabled={pending || approvedCount === 0}
            className="rounded-md border border-slate-300 px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-50"
          >
            承認済み{approvedCount}件を Slack に通知
          </button>
          <button
            type="button"
            onClick={bulkGitHub}
            disabled={pending || exportableCount === 0}
            className="rounded-md bg-slate-900 px-3 py-1.5 text-xs font-medium text-white hover:bg-slate-700 disabled:cursor-not-allowed disabled:opacity-50"
          >
            {pending ? "処理中…" : `未起票${exportableCount}件をまとめて GitHub に起票`}
          </button>
        </div>
      </div>
      {feedback && (
        <p role={feedback.tone === "error" ? "alert" : "status"} className={`mt-3 text-xs ${feedback.tone === "error" ? "text-red-700" : "text-emerald-800"}`}>
          {feedback.text}
        </p>
      )}
      {feedback?.slackPreview && (
        <details open className="mt-2 text-xs">
          <summary className="cursor-pointer text-slate-500 hover:text-slate-800">Slack 送信内容のプレビュー（ドライラン）</summary>
          <pre className="mt-2 max-h-72 overflow-auto whitespace-pre-wrap rounded bg-slate-50 p-2 font-mono text-[11px] leading-relaxed text-slate-700 ring-1 ring-slate-200">
            {JSON.stringify(feedback.slackPreview, null, 2)}
          </pre>
        </details>
      )}
    </div>
  );
}
