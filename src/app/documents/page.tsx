import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { DeleteDocumentButton } from "@/components/delete-document-button";
import { ExtractionStatusBadge } from "@/components/status-badge";
import { requireUser } from "@/lib/auth";
import { formatDateTime } from "@/lib/format";
import { createClient } from "@/lib/supabase/server";
import { NewDocumentForm } from "./new-document-form";

export const metadata: Metadata = { title: "議事録一覧 | AI議事録ワークフロー" };

export default function DocumentsPage() {
  return (
    <div className="space-y-10">
      <section aria-labelledby="new-document-heading" className="rounded-xl border border-slate-200 bg-white p-6 shadow-sm">
        <h2 id="new-document-heading" className="mb-4 text-lg font-semibold">
          新しい議事録
        </h2>
        <NewDocumentForm />
      </section>

      <section aria-labelledby="documents-heading">
        <h2 id="documents-heading" className="mb-4 text-lg font-semibold">
          議事録一覧
        </h2>
        <Suspense fallback={<DocumentListSkeleton />}>
          <DocumentList />
        </Suspense>
      </section>
    </div>
  );
}

async function DocumentList() {
  const user = await requireUser();
  const supabase = await createClient();
  const { data: documents, error } = await supabase
    .from("documents")
    .select("id, title, extraction_status, created_at")
    .eq("user_id", user.id)
    .order("created_at", { ascending: false });

  return (
    <>
      {error ? (
        <p role="alert" className="rounded-md bg-red-50 px-3 py-2 text-sm text-red-700">
          議事録の読み込みに失敗しました。ページを再読み込みしてください。
        </p>
      ) : !documents || documents.length === 0 ? (
        <p className="rounded-xl border border-dashed border-slate-300 bg-white px-6 py-10 text-center text-sm text-slate-500">
          まだ議事録がありません。上のフォームから作成してください。
        </p>
      ) : (
        <ul className="divide-y divide-slate-200 overflow-hidden rounded-xl border border-slate-200 bg-white shadow-sm">
          {documents.map((doc) => (
            <li key={doc.id} className="flex items-center gap-4 px-4 py-3">
              <div className="min-w-0 flex-1">
                <Link
                  href={`/documents/${doc.id}`}
                  className="block truncate font-medium text-slate-900 hover:underline"
                >
                  {doc.title}
                </Link>
                <div className="mt-1 flex items-center gap-2 text-xs text-slate-500">
                  <ExtractionStatusBadge status={doc.extraction_status} />
                  <time dateTime={doc.created_at}>{formatDateTime(doc.created_at)}</time>
                </div>
              </div>
              <Link
                href={`/documents/${doc.id}`}
                className="rounded-md border border-slate-300 px-2.5 py-1 text-xs font-medium text-slate-700 transition hover:bg-slate-50"
              >
                詳細
              </Link>
              <DeleteDocumentButton documentId={doc.id} title={doc.title} />
            </li>
          ))}
        </ul>
      )}
    </>
  );
}

function DocumentListSkeleton() {
  return (
    <ul aria-busy="true" aria-label="読み込み中" className="divide-y divide-slate-200 overflow-hidden rounded-xl border border-slate-200 bg-white">
      {[0, 1, 2].map((i) => (
        <li key={i} className="px-4 py-4">
          <div className="h-4 w-1/3 animate-pulse rounded bg-slate-200" />
          <div className="mt-2 h-3 w-1/4 animate-pulse rounded bg-slate-100" />
        </li>
      ))}
    </ul>
  );
}
