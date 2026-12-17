import "server-only";
import type { PostgrestError, SupabaseClient } from "@supabase/supabase-js";
import { z } from "zod";
import { ITEM_TYPES, PRIORITIES, type Database, type Json } from "@/types/database";
import { getGitHubConfig } from "./config";
import { ExportError } from "./errors";
import { buildGitHubIssue, buildSlackMessage, type SlackItem } from "./format";
import { githubAdapter } from "./github";
import { slackAdapter } from "./slack";
import {
  SAFE_EXPORT_ERROR_MESSAGES,
  type ExportErrorKind,
  type ExportResult,
  type GitHubIssuePreview,
  type SlackMessagePayload,
} from "./types";

type Client = SupabaseClient<Database>;

export type GitHubExportOutcome =
  | { ok: true; documentId: string; result: ExportResult<GitHubIssuePreview> }
  | { ok: false; documentId: string | null; kind: ExportErrorKind; message: string };

const claimSchema = z.object({
  claimed_at: z.string(),
  previous_status: z.enum(["not_exported", "export_failed", "exporting"]),
  document_title: z.string().nullable(),
  task: z.object({
    id: z.string(),
    document_id: z.string(),
    item_type: z.enum(ITEM_TYPES),
    title: z.string(),
    description: z.string(),
    assignee_hint: z.string().nullable(),
    due_date_hint: z.string().nullable(),
    priority: z.enum(PRIORITIES),
    idempotency_key: z.string(),
  }),
});

function claimErrorKind(error: PostgrestError): ExportErrorKind {
  switch (error.code) {
    case "P0004":
    case "P0002":
      return "not_eligible";
    case "P0003":
      return "already_exported";
    case "55P03":
      return "in_progress";
    default:
      return "unknown";
  }
}

/**
 * Files one approved item as a GitHub issue (or dry-runs it).
 * 1. claim (atomic lock in DB)  2. call GitHub  3. finish (state + audit log in one tx)
 */
export async function exportTaskToGitHub(supabase: Client, taskId: string): Promise<GitHubExportOutcome> {
  const { data: claimData, error: claimError } = await supabase.rpc("claim_task_export", { p_task_id: taskId });
  if (claimError) {
    const kind = claimErrorKind(claimError);
    if (kind === "unknown") console.error("[export:github] claim failed", claimError);
    const message =
      claimError.code === "P0002" ? "項目が見つかりません。" : SAFE_EXPORT_ERROR_MESSAGES[kind];
    return { ok: false, documentId: null, kind, message };
  }

  const claim = claimSchema.safeParse(claimData);
  if (!claim.success) {
    console.error("[export:github] unexpected claim payload", claim.error.issues);
    return { ok: false, documentId: null, kind: "unknown", message: SAFE_EXPORT_ERROR_MESSAGES.unknown };
  }
  const { task, claimed_at, previous_status, document_title } = claim.data;
  const issue = buildGitHubIssue(task, document_title ?? "（無題）", task.idempotency_key);
  const config = getGitHubConfig();
  const repo = config.live ? config.fullName : null;
  const startedAt = Date.now();

  let result: ExportResult<GitHubIssuePreview>;
  try {
    result = await githubAdapter.send({
      issue,
      idempotencyKey: task.idempotency_key,
      checkExisting: previous_status !== "not_exported",
    });
  } catch (error) {
    const err = error instanceof ExportError ? error : new ExportError("unknown", String(error));
    console.error("[export:github] failed", { taskId, kind: err.kind, httpStatus: err.httpStatus, detail: err.detail });
    const message = SAFE_EXPORT_ERROR_MESSAGES[err.kind];
    await finish(supabase, taskId, claimed_at, "failed", {
      error: message,
      metadata: {
        repo,
        error_kind: err.kind,
        http_status: err.httpStatus ?? null,
        error_detail: err.detail, // already redacted
        duration_ms: Date.now() - startedAt,
      },
    });
    return { ok: false, documentId: task.document_id, kind: err.kind, message };
  }

  const saved = await finish(supabase, taskId, claimed_at, result.dryRun ? "dry_run" : "exported", {
    externalId: result.externalId,
    externalUrl: result.externalUrl,
    metadata: {
      repo,
      duration_ms: Date.now() - startedAt,
      labels: result.previewPayload.labels,
      labels_dropped: result.previewPayload.labelsDropped ?? false,
      reused_existing: result.previewPayload.reusedExisting ?? false,
      // Dry-run keeps the would-be payload for review in the UI.
      ...(result.dryRun ? { preview: { title: issue.title, body: issue.body, labels: issue.labels } } : {}),
    },
  });
  if (!saved) {
    // The issue may exist on GitHub but is not recorded. The claim stays
    // "exporting"; a later retry searches for the marker before creating again.
    return { ok: false, documentId: task.document_id, kind: "save_failed", message: SAFE_EXPORT_ERROR_MESSAGES.save_failed };
  }
  return { ok: true, documentId: task.document_id, result };
}

async function finish(
  supabase: Client,
  taskId: string,
  claimedAt: string,
  outcome: "exported" | "dry_run" | "failed",
  opts: { externalId?: string | null; externalUrl?: string | null; error?: string; metadata: Record<string, Json> },
): Promise<boolean> {
  const { error } = await supabase.rpc("finish_task_export", {
    p_task_id: taskId,
    p_claimed_at: claimedAt,
    p_outcome: outcome,
    p_external_id: opts.externalId ?? undefined,
    p_external_url: opts.externalUrl ?? undefined,
    p_error: opts.error,
    p_log_metadata: opts.metadata,
  });
  if (error) {
    console.error("[export:github] finish failed", { taskId, outcome, code: error.code, message: error.message });
    return false;
  }
  return true;
}

export type SlackNotifyOutcome =
  | { ok: true; result: ExportResult<SlackMessagePayload>; count: number }
  | { ok: false; kind: ExportErrorKind; message: string };

/**
 * Sends approved items of one document to Slack (all approved, or the given
 * subset). Notification only: item state is not changed; the run is logged.
 */
export async function notifySlack(
  supabase: Client,
  userId: string,
  documentId: string,
  taskIds?: string[],
): Promise<SlackNotifyOutcome> {
  const { data: doc } = await supabase
    .from("documents")
    .select("id, title")
    .eq("id", documentId)
    .eq("user_id", userId)
    .maybeSingle();
  if (!doc) return { ok: false, kind: "not_eligible", message: "議事録が見つかりません。" };

  let query = supabase
    .from("extracted_tasks")
    .select("id, item_type, title, description, assignee_hint, due_date_hint, priority, external_ref_url, external_id")
    .eq("document_id", documentId)
    .eq("user_id", userId)
    .eq("review_status", "approved")
    .order("created_at", { ascending: true });
  if (taskIds) query = query.in("id", taskIds);
  const { data: items, error } = await query;
  if (error) {
    console.error("[export:slack] load items failed", error);
    return { ok: false, kind: "unknown", message: SAFE_EXPORT_ERROR_MESSAGES.unknown };
  }
  if (!items || items.length === 0 || (taskIds && items.length !== taskIds.length)) {
    return { ok: false, kind: "not_eligible", message: "承認済みの項目だけ Slack に通知できます。" };
  }

  const message = buildSlackMessage(doc.title, items as SlackItem[]);
  const base = {
    provider: "slack",
    item_count: items.length,
    task_ids: items.map((i) => i.id),
  };
  const singleTaskId = items.length === 1 ? items[0].id : null;

  try {
    const result = await slackAdapter.send(message);
    await supabase.from("audit_logs").insert({
      user_id: userId,
      document_id: documentId,
      task_id: singleTaskId,
      action: "export_succeeded",
      metadata: {
        ...base,
        dry_run: result.dryRun,
        title: singleTaskId ? items[0].title : null,
        ...(result.dryRun ? { preview: message as unknown as Json } : {}),
      },
    });
    return { ok: true, result, count: items.length };
  } catch (error) {
    const err = error instanceof ExportError ? error : new ExportError("unknown", String(error));
    console.error("[export:slack] failed", { documentId, kind: err.kind, httpStatus: err.httpStatus, detail: err.detail });
    await supabase.from("audit_logs").insert({
      user_id: userId,
      document_id: documentId,
      task_id: singleTaskId,
      action: "export_failed",
      metadata: {
        ...base,
        dry_run: false,
        title: singleTaskId ? items[0].title : null,
        error_kind: err.kind,
        http_status: err.httpStatus ?? null,
        error_detail: err.detail,
      },
    });
    return { ok: false, kind: err.kind, message: SAFE_EXPORT_ERROR_MESSAGES[err.kind] };
  }
}
