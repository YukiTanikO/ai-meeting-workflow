"use server";

import { revalidatePath } from "next/cache";
import { getCurrentUser } from "@/lib/auth";
import { isUuid } from "@/lib/documents/validation";
import { exportTaskToGitHub, notifySlack } from "@/lib/export/service";
import type { GitHubIssuePreview, SlackMessagePayload } from "@/lib/export/types";
import { createClient } from "@/lib/supabase/server";

/** Max items per bulk GitHub run (sequential, to stay friendly to rate limits). */
const BULK_LIMIT = 20;

export type GitHubExportActionResult =
  | { ok: true; dryRun: boolean; externalUrl: string | null; externalId: string | null; preview: GitHubIssuePreview }
  | { ok: false; error: string };

export type BulkExportActionResult =
  | { ok: true; dryRun: boolean; exported: number; dryRuns: number; failed: number; skipped: number; remaining: number; firstError: string | null }
  | { ok: false; error: string };

export type SlackActionResult =
  | { ok: true; dryRun: boolean; count: number; preview: SlackMessagePayload | null }
  | { ok: false; error: string };

const NOT_LOGGED_IN = "ログインが必要です。";

/** File one approved item to GitHub (dry-run when not configured). */
export async function exportTaskToGitHubAction(taskId: string): Promise<GitHubExportActionResult> {
  const user = await getCurrentUser();
  if (!user) return { ok: false, error: NOT_LOGGED_IN };
  if (!isUuid(taskId)) return { ok: false, error: "不正なIDです。" };

  const supabase = await createClient();
  const outcome = await exportTaskToGitHub(supabase, taskId);
  if (outcome.documentId) revalidatePath(`/documents/${outcome.documentId}`);
  if (!outcome.ok) return { ok: false, error: outcome.message };

  const { result } = outcome;
  return {
    ok: true,
    dryRun: result.dryRun,
    externalUrl: result.externalUrl,
    externalId: result.externalId,
    preview: result.previewPayload,
  };
}

/** File every approved, not-yet-exported item of a document. */
export async function exportApprovedToGitHubAction(documentId: string): Promise<BulkExportActionResult> {
  const user = await getCurrentUser();
  if (!user) return { ok: false, error: NOT_LOGGED_IN };
  if (!isUuid(documentId)) return { ok: false, error: "不正なIDです。" };

  const supabase = await createClient();
  const { data: tasks, error } = await supabase
    .from("extracted_tasks")
    .select("id")
    .eq("document_id", documentId)
    .eq("user_id", user.id)
    .eq("review_status", "approved")
    .in("export_status", ["not_exported", "export_failed"])
    .order("created_at", { ascending: true });
  if (error) {
    console.error("[export:github] bulk load failed", error);
    return { ok: false, error: "起票対象の読み込みに失敗しました。" };
  }
  if (!tasks || tasks.length === 0) return { ok: false, error: "起票できる承認済み項目がありません。" };

  const batch = tasks.slice(0, BULK_LIMIT);
  let exported = 0, dryRuns = 0, failed = 0, skipped = 0;
  let firstError: string | null = null;
  let dryRun = false;
  let processed = 0;

  for (const { id } of batch) {
    processed++;
    const outcome = await exportTaskToGitHub(supabase, id);
    if (outcome.ok) {
      if (outcome.result.dryRun) {
        dryRuns++;
        dryRun = true;
      } else {
        exported++;
      }
    } else if (outcome.kind === "in_progress" || outcome.kind === "already_exported" || outcome.kind === "not_eligible") {
      skipped++; // changed concurrently (another tab / click): not an error
    } else {
      failed++;
      firstError ??= outcome.message;
      // Stop on errors that will affect every item (auth, repo, rate limit).
      if (["auth", "not_found", "rate_limit"].includes(outcome.kind)) break;
    }
  }

  revalidatePath(`/documents/${documentId}`);
  return {
    ok: true,
    dryRun,
    exported,
    dryRuns,
    failed,
    skipped,
    remaining: tasks.length - processed,
    firstError,
  };
}

/** Send approved items to Slack: all approved, or only `taskIds`. */
export async function notifySlackAction(documentId: string, taskIds?: string[]): Promise<SlackActionResult> {
  const user = await getCurrentUser();
  if (!user) return { ok: false, error: NOT_LOGGED_IN };
  if (!isUuid(documentId)) return { ok: false, error: "不正なIDです。" };
  if (taskIds && (taskIds.length === 0 || taskIds.length > 50 || !taskIds.every(isUuid))) {
    return { ok: false, error: "不正なリクエストです。" };
  }

  const supabase = await createClient();
  const outcome = await notifySlack(supabase, user.id, documentId, taskIds);
  revalidatePath(`/documents/${documentId}`);
  if (!outcome.ok) return { ok: false, error: outcome.message };
  return {
    ok: true,
    dryRun: outcome.result.dryRun,
    count: outcome.count,
    preview: outcome.result.dryRun ? outcome.result.previewPayload : null,
  };
}
