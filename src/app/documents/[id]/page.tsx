import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { cache } from "react";
import { DeleteDocumentButton } from "@/components/delete-document-button";
import { ApprovedMarkdownExport } from "@/components/approved-markdown-export";
import { AuditLogList } from "@/components/audit-log-list";
import { ExportPanel } from "@/components/export-panel";
import { ExtractedItemList } from "@/components/extracted-item-list";
import { ExtractionStatusBadge } from "@/components/status-badge";
import { requireUser } from "@/lib/auth";
import { isUuid } from "@/lib/documents/validation";
import { getExportModes } from "@/lib/export/config";
import type { GitHubIssuePreview } from "@/lib/export/types";
import { isProcessingStale } from "@/lib/extraction/stale";
import { formatDateTime } from "@/lib/format";
import { createClient } from "@/lib/supabase/server";
import { ExtractionPanel } from "./extraction-panel";
const AUDIT_LOG_LIMIT = 20;

/**
 * Blocking route (opt out of instant-navigation validation): the whole page
 * depends on the per-user document, and rendering before the response starts
 * lets notFound() return a real HTTP 404 instead of a streamed 200.
 */
export const instant = false;

/**
 * Loads a document owned by the current user, or null.
 * Non-UUID ids, missing rows and other users' rows (hidden by RLS and the
 * explicit user_id filter) all resolve to null -> 404, so the response never
 * reveals whether someone else's document exists.
 */
const getOwnDocument = cache(async (id: string) => {
  if (!isUuid(id)) return null;
  const user = await requireUser();
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("documents")
    .select("*")
    .eq("id", id)
    .eq("user_id", user.id)
    .maybeSingle();
  if (error) throw new Error(`Failed to load document: ${error.message}`);
  return data;
});

export async function generateMetadata({ params }: PageProps<"/documents/[id]">): Promise<Metadata> {
  const { id } = await params;
  const doc = await getOwnDocument(id);
  return { title: `${doc?.title ?? "議事録"} | AI議事録ワークフロー` };
}

export default async function DocumentDetailPage({ params }: PageProps<"/documents/[id]">) {
  const { id } = await params;
  const doc = await getOwnDocument(id);
  if (!doc) notFound();

  const supabase = await createClient();
  const [itemsRes, logsRes, summaryRes, githubLogsRes] = await Promise.all([
    supabase
      .from("extracted_tasks")
      .select("*")
      .eq("document_id", doc.id)
      .order("created_at", { ascending: true }),
    supabase
      .from("audit_logs")
      .select("*")
      .eq("document_id", doc.id)
      .order("created_at", { ascending: false })
      .limit(AUDIT_LOG_LIMIT),
    supabase
      .from("audit_logs")
      .select("metadata, created_at")
      .eq("document_id", doc.id)
      .eq("action", "extraction_succeeded")
      .order("created_at", { ascending: false })
      .limit(1)
      .maybeSingle(),
    supabase
      .from("audit_logs")
      .select("task_id, action, metadata")
      .eq("document_id", doc.id)
      .in("action", ["export_succeeded", "export_failed"])
      .eq("metadata->>provider", "github")
      .order("created_at", { ascending: false })
      .limit(200),
  ]);
  if (itemsRes.error) console.error("load extracted_tasks failed", itemsRes.error);
  if (logsRes.error) console.error("load audit_logs failed", logsRes.error);

  const items = itemsRes.data ?? [];
  const logs = logsRes.data ?? [];
  const exportModes = getExportModes();
  const dryRuns = latestGitHubDryRuns(githubLogsRes.data ?? []);
  const approved = items.filter((i) => i.review_status === "approved");
  const exportableCount = approved.filter(
    (i) => i.export_status === "not_exported" || i.export_status === "export_failed",
  ).length;
  const summaryMeta = summaryRes.data?.metadata;
  const summary =
    summaryMeta && typeof summaryMeta === "object" && !Array.isArray(summaryMeta) && typeof summaryMeta.summary === "string"
      ? summaryMeta.summary
      : null;
  const isStale = doc.extraction_status === "processing" && isProcessingStale(doc.updated_at);

  return (
    <div className="space-y-8">
      <nav>
        <Link href="/documents" className="text-sm text-slate-500 hover:text-slate-800">
          ← 議事録一覧
        </Link>
      </nav>

      <header className="flex flex-wrap items-start justify-between gap-4">
        <div className="min-w-0">
          <h1 className="break-words text-2xl font-bold tracking-tight">{doc.title}</h1>
          <div className="mt-2 flex flex-wrap items-center gap-3 text-sm text-slate-500">
            <ExtractionStatusBadge status={doc.extraction_status} />
            <span>
              作成: <time dateTime={doc.created_at}>{formatDateTime(doc.created_at)}</time>
            </span>
            {doc.processed_at && (
              <span>
                最終抽出: <time dateTime={doc.processed_at}>{formatDateTime(doc.processed_at)}</time>
              </span>
            )}
          </div>
        </div>
        <DeleteDocumentButton documentId={doc.id} title={doc.title} redirectTo="/documents" size="md" />
      </header>

      {doc.extraction_status === "failed" && doc.last_error && (
        <p role="alert" className="rounded-md bg-red-50 px-3 py-2 text-sm text-red-700">
          前回の抽出に失敗しました: {doc.last_error}
        </p>
      )}

      <section aria-labelledby="raw-text-heading" className="rounded-xl border border-slate-200 bg-white p-6 shadow-sm">
        <h2 id="raw-text-heading" className="mb-3 text-sm font-semibold text-slate-500">
          議事録本文
        </h2>
        <div className="max-h-[32rem] overflow-y-auto whitespace-pre-wrap break-words text-sm leading-relaxed text-slate-800">
          {doc.raw_text}
        </div>
      </section>

      <section
        aria-labelledby="extraction-heading"
        className="rounded-xl border border-slate-200 bg-white p-6 shadow-sm"
      >
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div>
            <h2 id="extraction-heading" className="text-lg font-semibold">
              抽出されたタスク・懸念点
            </h2>
            <p className="mt-1 text-xs text-slate-500">
              AIの抽出結果は自動では確定しません。内容を確認して承認・却下してください。
            </p>
          </div>
          <ExtractionPanel documentId={doc.id} status={doc.extraction_status} isStale={isStale} />
        </div>

        {summary && (
          <div className="mt-5 rounded-lg bg-slate-50 p-4">
            <h3 className="mb-1 text-xs font-semibold text-slate-500">AIによる要約</h3>
            <p className="whitespace-pre-wrap text-sm leading-relaxed text-slate-800">{summary}</p>
          </div>
        )}

        <div className="mt-6">
          {itemsRes.error ? (
            <p role="alert" className="text-sm text-red-700">
              抽出結果の読み込みに失敗しました。ページを再読み込みしてください。
            </p>
          ) : items.length === 0 ? (
            <p className="text-sm text-slate-500">
              {doc.extraction_status === "idle"
                ? "まだAI抽出を実行していません。「AI抽出を実行」を押すと、タスクと懸念点を抽出します。"
                : doc.extraction_status === "processing"
                  ? "抽出中です…"
                  : "抽出された項目はありません。"}
            </p>
          ) : (
            <div className="space-y-6">
              <ExtractedItemList items={items} exportModes={exportModes} dryRuns={dryRuns} />
              <ExportPanel
                documentId={doc.id}
                modes={exportModes}
                approvedCount={approved.length}
                exportableCount={exportableCount}
              />
              <ApprovedMarkdownExport
                documentTitle={doc.title}
                items={items
                  .filter((i) => i.review_status === "approved")
                  .map(({ id, item_type, title, description, assignee_hint, due_date_hint, priority }) => ({
                    id, item_type, title, description, assignee_hint, due_date_hint, priority,
                  }))}
              />
            </div>
          )}
        </div>
      </section>

      <section aria-labelledby="audit-heading" className="rounded-xl border border-slate-200 bg-white p-6 shadow-sm">
        <h2 id="audit-heading" className="mb-3 text-sm font-semibold text-slate-500">
          操作履歴（直近{AUDIT_LOG_LIMIT}件）
        </h2>
        {logsRes.error ? (
          <p role="alert" className="text-sm text-red-700">
            履歴の読み込みに失敗しました。
          </p>
        ) : (
          <AuditLogList logs={logs} />
        )}
      </section>
    </div>
  );
}

type ExportLog = { task_id: string | null; action: string; metadata: unknown };

/**
 * For each task, the newest GitHub export log decides what to show: if it is
 * a dry run, return its preview (rendered as the "ドライラン済" badge).
 */
function latestGitHubDryRuns(logs: ExportLog[]): Record<string, GitHubIssuePreview> {
  const seen = new Set<string>();
  const out: Record<string, GitHubIssuePreview> = {};
  for (const log of logs) {
    if (!log.task_id || seen.has(log.task_id)) continue;
    seen.add(log.task_id);
    const m = log.metadata as { dry_run?: unknown; preview?: unknown } | null;
    const p = m?.preview as Partial<GitHubIssuePreview> | undefined;
    if (
      log.action === "export_succeeded" &&
      m?.dry_run === true &&
      p &&
      typeof p.title === "string" &&
      typeof p.body === "string" &&
      Array.isArray(p.labels)
    ) {
      out[log.task_id] = { title: p.title, body: p.body, labels: p.labels.filter((l) => typeof l === "string"), repo: null };
    }
  }
  return out;
}
