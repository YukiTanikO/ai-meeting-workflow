import { after, NextResponse } from "next/server";
import { getCurrentUser } from "@/lib/auth";
import { isUuid } from "@/lib/documents/validation";
import { getLlmConfig, SAFE_ERROR_MESSAGES } from "@/lib/extraction/llm";
import { runExtraction } from "@/lib/extraction/run";
import { staleProcessingCutoff } from "@/lib/extraction/stale";
import { createClient } from "@/lib/supabase/server";

/**
 * The LLM call runs in after() within this function's lifetime, so this must
 * exceed LLM_TIMEOUT_MS (max 100s) plus DB work.
 */
export const maxDuration = 120;


function json(status: number, body: Record<string, unknown>) {
  return NextResponse.json(body, { status });
}

/**
 * POST /api/documents/:id/extract
 * 202 accepted (runs in background) / 401 / 404 / 409 already processing / 503 not configured
 */
export async function POST(_request: Request, ctx: RouteContext<"/api/documents/[id]/extract">) {
  const user = await getCurrentUser();
  if (!user) return json(401, { error: "ログインが必要です。" });

  const { id } = await ctx.params;
  if (!isUuid(id)) return json(404, { error: "議事録が見つかりません。" });

  const llm = getLlmConfig();
  if (!llm.ok) {
    console.error("[extraction] not configured:", llm.reason);
    return json(503, { error: SAFE_ERROR_MESSAGES.not_configured });
  }

  const supabase = await createClient();

  // Atomic claim: a single conditional UPDATE, so concurrent requests cannot
  // both win. Allowed when not processing, or when a previous run is stale.
  const staleBefore = staleProcessingCutoff().toISOString();
  const { data: claimed, error: claimError } = await supabase
    .from("documents")
    .update({ extraction_status: "processing", last_error: null })
    .eq("id", id)
    .eq("user_id", user.id)
    .or(`extraction_status.neq.processing,updated_at.lt."${staleBefore}"`)
    .select("id, raw_text, content_hash, updated_at")
    .maybeSingle();

  if (claimError) {
    console.error("[extraction] claim failed", claimError);
    return json(500, { error: "抽出を開始できませんでした。時間をおいて再度お試しください。" });
  }

  if (!claimed) {
    // Distinguish "not yours / missing" (404) from "already running" (409).
    const { data: existing } = await supabase
      .from("documents")
      .select("extraction_status")
      .eq("id", id)
      .eq("user_id", user.id)
      .maybeSingle();
    if (!existing) return json(404, { error: "議事録が見つかりません。" });
    return json(409, { error: "この議事録はすでに抽出処理中です。完了までお待ちください。" });
  }

  const { error: logError } = await supabase.from("audit_logs").insert({
    user_id: user.id,
    document_id: claimed.id,
    action: "extraction_started",
    metadata: {
      provider: llm.config.provider,
      model: llm.config.model,
      content_hash: claimed.content_hash,
    },
  });
  if (logError) console.error("[extraction] could not write audit log", logError);

  after(() =>
    runExtraction(supabase, {
      documentId: claimed.id,
      userId: user.id,
      rawText: claimed.raw_text,
      contentHash: claimed.content_hash,
      claimedAt: claimed.updated_at,
      config: llm.config,
    }),
  );

  return json(202, { status: "processing" });
}
