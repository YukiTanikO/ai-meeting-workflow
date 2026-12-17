"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { requireUser } from "@/lib/auth";
import { sha256Hex } from "@/lib/hash";
import { createClient } from "@/lib/supabase/server";
import {
  isUuid,
  validateDocumentInput,
  type DocumentFieldErrors,
} from "@/lib/documents/validation";

export type CreateDocumentState = {
  fieldErrors?: DocumentFieldErrors;
  error?: string;
  values?: { title: string; rawText: string };
};

export async function createDocument(
  _prev: CreateDocumentState,
  formData: FormData,
): Promise<CreateDocumentState> {
  const user = await requireUser();

  const rawTitle = formData.get("title");
  const rawBody = formData.get("raw_text");
  const values = {
    title: typeof rawTitle === "string" ? rawTitle : "",
    rawText: typeof rawBody === "string" ? rawBody : "",
  };

  const result = validateDocumentInput({ title: rawTitle, rawText: rawBody });
  if (!result.ok) return { fieldErrors: result.errors, values };

  const { title, rawText } = result.value;
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("documents")
    .insert({
      user_id: user.id,
      title,
      raw_text: rawText,
      content_hash: sha256Hex(rawText),
    })
    .select("id")
    .single();

  if (error || !data) {
    console.error("createDocument failed", error);
    return { error: "保存に失敗しました。時間をおいて再度お試しください。", values };
  }

  revalidatePath("/documents");
  redirect(`/documents/${data.id}`);
}

export type DeleteDocumentState = { error?: string };

/**
 * Deletes a document owned by the current user. Related extracted_tasks are
 * removed by ON DELETE CASCADE; audit_logs keep the row with document_id = NULL.
 */
export async function deleteDocument(
  documentId: string,
  redirectTo: string | null,
): Promise<DeleteDocumentState> {
  const user = await requireUser();
  if (!isUuid(documentId)) return { error: "不正なIDです。" };

  const supabase = await createClient();
  const { data, error } = await supabase
    .from("documents")
    .delete()
    .eq("id", documentId)
    .eq("user_id", user.id) // ownership check in addition to RLS
    .select("id");

  if (error) {
    console.error("deleteDocument failed", error);
    return { error: "削除に失敗しました。時間をおいて再度お試しください。" };
  }
  if (!data || data.length === 0) {
    return { error: "議事録が見つかりません。すでに削除された可能性があります。" };
  }

  revalidatePath("/documents");
  if (redirectTo) redirect(redirectTo);
  return {};
}
