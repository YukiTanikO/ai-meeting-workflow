"use server";

import type { PostgrestError } from "@supabase/supabase-js";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { getCurrentUser } from "@/lib/auth";
import { isUuid } from "@/lib/documents/validation";
import { createClient } from "@/lib/supabase/server";
import { taskEditSchema, type TaskEditField } from "@/lib/tasks/validation";
import { REVIEW_STATUSES, type ReviewStatus } from "@/types/database";

export type TaskActionResult =
  | { ok: true; changed: boolean }
  | { ok: false; error: string; fieldErrors?: Partial<Record<TaskEditField, string>> };

const rpcResultSchema = z.object({
  document_id: z.string(),
  updated_at: z.string(),
  changed: z.boolean(),
});

/** updated_at the client rendered (optimistic concurrency token). */
const expectedSchema = z.iso.datetime({ offset: true }).optional();

/** Maps SQLSTATE codes raised by the review functions to safe messages. */
function toUserError(error: PostgrestError): string {
  switch (error.code) {
    case "P0002":
      return "項目が見つかりません。削除されたか、アクセス権がありません。";
    case "40001":
      return "この項目は他の画面で更新されています。最新の内容を表示しました。もう一度操作してください。";
    case "P0003":
      return "起票済みの項目は編集できません。";
    case "22023":
    case "23514":
      return "入力内容が正しくありません。";
    case "42501":
      return "ログインが必要です。";
    default:
      return "更新に失敗しました。時間をおいて再度お試しください。";
  }
}

async function afterRpc(data: unknown, error: PostgrestError | null): Promise<TaskActionResult> {
  if (error) {
    console.error("[task-review] rpc failed", { code: error.code, message: error.message });
    return { ok: false, error: toUserError(error) };
  }
  const parsed = rpcResultSchema.safeParse(data);
  if (!parsed.success) {
    console.error("[task-review] unexpected rpc result", data);
    return { ok: false, error: "更新に失敗しました。ページを再読み込みしてください。" };
  }
  revalidatePath(`/documents/${parsed.data.document_id}`);
  return { ok: true, changed: parsed.data.changed };
}

/**
 * Approve / reject / reset an extracted item.
 * Ownership: requireUser here, auth.uid() check inside the DB function, and RLS.
 */
export async function setTaskReviewStatus(
  taskId: string,
  status: ReviewStatus,
  expectedUpdatedAt?: string,
): Promise<TaskActionResult> {
  const user = await getCurrentUser();
  if (!user) return { ok: false, error: "ログインが必要です。" };
  if (!isUuid(taskId)) return { ok: false, error: "不正なIDです。" };
  if (!(REVIEW_STATUSES as readonly string[]).includes(status)) {
    return { ok: false, error: "不正な操作です。" };
  }
  const expected = expectedSchema.safeParse(expectedUpdatedAt);
  if (!expected.success) return { ok: false, error: "不正なリクエストです。" };

  const supabase = await createClient();
  const { data, error } = await supabase.rpc("set_task_review_status", {
    p_task_id: taskId,
    p_review_status: status,
    p_expected_updated_at: expected.data,
  });
  return afterRpc(data, error);
}

/** Edit an extracted item (type, title, description, priority, assignee, due date). */
export async function updateTask(
  taskId: string,
  input: unknown,
  expectedUpdatedAt?: string,
): Promise<TaskActionResult> {
  const user = await getCurrentUser();
  if (!user) return { ok: false, error: "ログインが必要です。" };
  if (!isUuid(taskId)) return { ok: false, error: "不正なIDです。" };
  const expected = expectedSchema.safeParse(expectedUpdatedAt);
  if (!expected.success) return { ok: false, error: "不正なリクエストです。" };

  const parsed = taskEditSchema.safeParse(input);
  if (!parsed.success) {
    const fieldErrors: Partial<Record<TaskEditField, string>> = {};
    for (const issue of parsed.error.issues) {
      const field = issue.path[0] as TaskEditField | undefined;
      if (field && !fieldErrors[field]) fieldErrors[field] = issue.message;
    }
    return { ok: false, error: "入力内容を確認してください。", fieldErrors };
  }

  const supabase = await createClient();
  const { data, error } = await supabase.rpc("update_extracted_task", {
    p_task_id: taskId,
    p_patch: parsed.data,
    p_expected_updated_at: expected.data,
  });
  return afterRpc(data, error);
}
