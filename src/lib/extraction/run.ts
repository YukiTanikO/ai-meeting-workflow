import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { sha256Hex } from "@/lib/hash";
import type { Database, Json } from "@/types/database";
import {
  ExtractionError,
  extractWithLlm,
  SAFE_ERROR_MESSAGES,
  type LlmConfig,
} from "./llm";
import type { ExtractionItem } from "./schema";

type Client = SupabaseClient<Database>;

export type ExtractionJob = {
  documentId: string;
  userId: string;
  rawText: string;
  contentHash: string;
  /** documents.updated_at returned when the "processing" claim was taken. */
  claimedAt: string;
  config: LlmConfig;
};

/**
 * idempotency_key = sha256(document_id : content_hash : item_type : normalized title).
 * The same item extracted again from the same content maps to the same key,
 * so re-runs and double submissions cannot create duplicate rows
 * (enforced by the UNIQUE constraint). Step 4 reuses it for exports.
 */
export function buildIdempotencyKey(documentId: string, contentHash: string, item: ExtractionItem): string {
  const normalizedTitle = item.title.normalize("NFKC").toLowerCase().replace(/\s+/g, " ").trim();
  return sha256Hex(`${documentId}:${contentHash}:${item.item_type}:${normalizedTitle}`);
}

/**
 * Background part of an extraction (runs in `after()`).
 * Never throws: every failure is recorded on the document and in audit_logs.
 */
export async function runExtraction(supabase: Client, job: ExtractionJob): Promise<void> {
  const startedAt = Date.now();
  const base = {
    provider: job.config.provider,
    model: job.config.model,
    content_hash: job.contentHash,
  };

  try {
    const result = await extractWithLlm(job.rawText, job.config);

    // Dedupe within one response, then attach idempotency keys.
    const seen = new Set<string>();
    const items = [];
    for (const item of result.items) {
      const key = buildIdempotencyKey(job.documentId, job.contentHash, item);
      if (seen.has(key)) continue;
      seen.add(key);
      items.push({ ...item, idempotency_key: key });
    }

    const { error } = await supabase.rpc("apply_extraction_result", {
      p_document_id: job.documentId,
      p_claimed_at: job.claimedAt,
      p_items: items as unknown as Json,
      p_log_metadata: {
        ...base,
        summary: result.summary,
        duration_ms: Date.now() - startedAt,
      },
    });
    if (error) {
      throw new ExtractionError("save_failed", `${error.code ?? ""} ${error.message}`.trim());
    }
  } catch (error) {
    const err = error instanceof ExtractionError
      ? error
      : new ExtractionError("unknown", error instanceof Error ? error.message : String(error));
    await recordFailure(supabase, job, err, { ...base, duration_ms: Date.now() - startedAt });
  }
}

async function recordFailure(
  supabase: Client,
  job: ExtractionJob,
  err: ExtractionError,
  meta: Record<string, Json>,
): Promise<void> {
  // Internal detail: server log + audit_logs. UI / last_error: safe message only.
  console.error("[extraction] failed", {
    documentId: job.documentId,
    kind: err.kind,
    httpStatus: err.httpStatus,
    detail: err.detail,
  });

  try {
    const { data, error } = await supabase
      .from("documents")
      .update({ extraction_status: "failed", last_error: SAFE_ERROR_MESSAGES[err.kind] })
      .eq("id", job.documentId)
      .eq("user_id", job.userId)
      .eq("extraction_status", "processing")
      .eq("updated_at", job.claimedAt) // only if this run still owns the claim
      .select("id");
    if (error) console.error("[extraction] could not mark document as failed", error);
    else if (!data?.length) console.warn("[extraction] claim was taken over; failure not applied", job.documentId);

    const { error: logError } = await supabase.from("audit_logs").insert({
      user_id: job.userId,
      document_id: job.documentId,
      action: "extraction_failed",
      metadata: {
        ...meta,
        error_kind: err.kind,
        http_status: err.httpStatus ?? null,
        error_detail: err.detail,
      },
    });
    if (logError) console.error("[extraction] could not write audit log", logError);
  } catch (e) {
    console.error("[extraction] failure handling crashed", e);
  }
}
