"use client";

import { useMemo, useState } from "react";
import { buildApprovedMarkdown, type MarkdownTask } from "@/lib/tasks/markdown";

type Props = { documentTitle: string; items: MarkdownTask[] };

export function ApprovedMarkdownExport({ documentTitle, items }: Props) {
  const markdown = useMemo(() => buildApprovedMarkdown(documentTitle, items), [documentTitle, items]);
  const [copyState, setCopyState] = useState<"idle" | "copied" | "failed">("idle");
  const empty = items.length === 0;

  async function copy() {
    try {
      await navigator.clipboard.writeText(markdown);
      setCopyState("copied");
    } catch {
      setCopyState("failed");
    }
    setTimeout(() => setCopyState("idle"), 2500);
  }

  function download() {
    const blob = new Blob([markdown], { type: "text/markdown;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `${safeFileName(documentTitle)}-approved.md`;
    a.click();
    URL.revokeObjectURL(url);
  }

  return (
    <div className="rounded-lg border border-emerald-200 bg-emerald-50/40 p-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h3 className="text-sm font-semibold text-slate-800">承認済みアイテムを Markdown で出力</h3>
          <p className="mt-0.5 text-xs text-slate-500">
            {empty ? "承認するとここから出力できます。" : `承認済み ${items.length} 件（GitHub Issue・Slack・Notion などに貼り付けできます）`}
          </p>
        </div>
        <div className="flex gap-2">
          <button
            type="button"
            onClick={download}
            disabled={empty}
            className="rounded-md border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-50"
          >
            .md をダウンロード
          </button>
          <button
            type="button"
            onClick={copy}
            disabled={empty}
            className="rounded-md bg-slate-900 px-3 py-1.5 text-xs font-medium text-white hover:bg-slate-700 disabled:cursor-not-allowed disabled:opacity-50"
          >
            {copyState === "copied" ? "コピーしました" : copyState === "failed" ? "コピーに失敗" : "Markdown をコピー"}
          </button>
        </div>
      </div>
      <span role="status" aria-live="polite" className="sr-only">
        {copyState === "copied" ? "クリップボードにコピーしました" : copyState === "failed" ? "コピーに失敗しました" : ""}
      </span>
      {!empty && (
        <details className="mt-3">
          <summary className="cursor-pointer text-xs text-slate-500 hover:text-slate-700">プレビュー</summary>
          <pre className="mt-2 max-h-72 overflow-auto whitespace-pre-wrap rounded-md bg-white p-3 font-mono text-xs leading-relaxed text-slate-800 ring-1 ring-slate-200">
            {markdown}
          </pre>
        </details>
      )}
    </div>
  );
}

function safeFileName(s: string): string {
  return s.replace(/[\\/:*?"<>|\s]+/g, "_").slice(0, 60) || "document";
}
