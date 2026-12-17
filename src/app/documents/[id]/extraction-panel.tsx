"use client";

import { useRouter } from "next/navigation";
import { useEffect, useState, useTransition } from "react";
import type { ExtractionStatus } from "@/types/database";

const POLL_INTERVAL_MS = 2500;
const MAX_POLL_MS = 10 * 60 * 1000;

type Props = {
  documentId: string;
  status: ExtractionStatus;
  /** Processing for too long (the background run probably died): allow re-run. */
  isStale: boolean;
};

export function ExtractionPanel({ documentId, status, isStale }: Props) {
  const router = useRouter();
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [, startTransition] = useTransition();

  const processing = status === "processing" && !isStale;

  // While the background job runs, re-fetch the server component periodically
  // so the status badge, items and audit log update without a manual reload.
  useEffect(() => {
    if (!processing) return;
    const startedAt = Date.now();
    const timer = setInterval(() => {
      if (Date.now() - startedAt > MAX_POLL_MS) {
        clearInterval(timer);
        return;
      }
      startTransition(() => router.refresh());
    }, POLL_INTERVAL_MS);
    return () => clearInterval(timer);
  }, [processing, router]);

  async function handleClick() {
    if (submitting || processing) return; // guard against double clicks
    setSubmitting(true);
    setError(null);
    try {
      const res = await fetch(`/api/documents/${documentId}/extract`, { method: "POST" });
      if (res.status === 401) {
        router.push(`/login?next=/documents/${documentId}`);
        return;
      }
      if (!res.ok && res.status !== 409) {
        const body = (await res.json().catch(() => null)) as { error?: string } | null;
        setError(body?.error ?? "抽出を開始できませんでした。時間をおいて再度お試しください。");
      }
      // 202 (started) or 409 (already running): show the current server state.
      startTransition(() => router.refresh());
    } catch {
      setError("通信に失敗しました。ネットワーク接続を確認して再度お試しください。");
    } finally {
      setSubmitting(false);
    }
  }

  const busy = submitting || processing;
  const label = submitting
    ? "開始しています…"
    : processing
      ? "抽出中…"
      : status === "failed" || isStale
        ? "再抽出"
        : status === "completed"
          ? "再抽出"
          : "AI抽出を実行";

  return (
    <div className="flex flex-col items-end gap-2">
      <button
        type="button"
        onClick={handleClick}
        disabled={busy}
        aria-busy={busy}
        className="inline-flex items-center gap-2 rounded-md bg-slate-900 px-4 py-2 text-sm font-medium text-white transition hover:bg-slate-700 disabled:cursor-not-allowed disabled:opacity-60"
      >
        {busy && (
          <span
            aria-hidden
            className="h-3.5 w-3.5 animate-spin rounded-full border-2 border-white/40 border-t-white"
          />
        )}
        {label}
      </button>
      {processing && (
        <p role="status" className="text-xs text-slate-500">
          AIが議事録を解析しています。完了すると自動で表示が更新されます。
        </p>
      )}
      {isStale && (
        <p role="status" className="text-xs text-amber-700">
          処理が長時間完了していません。停止した可能性があるため再抽出できます。
        </p>
      )}
      {status === "completed" && !busy && (
        <p className="text-xs text-slate-500">
          再抽出すると、未レビュー・未編集の項目は新しい結果に置き換わります（承認・却下・編集済みの項目は残ります）。
        </p>
      )}
      {error && (
        <p role="alert" className="text-xs text-red-700">
          {error}
        </p>
      )}
    </div>
  );
}
