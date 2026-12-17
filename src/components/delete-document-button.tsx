"use client";

import { useActionState } from "react";
import { deleteDocument, type DeleteDocumentState } from "@/app/documents/actions";

type Props = {
  documentId: string;
  title: string;
  /** Where to go after deleting (e.g. "/documents" from the detail page). null = stay. */
  redirectTo?: string | null;
  size?: "sm" | "md";
};

const initialState: DeleteDocumentState = {};

export function DeleteDocumentButton({ documentId, title, redirectTo = null, size = "sm" }: Props) {
  const [state, action, pending] = useActionState(
    deleteDocument.bind(null, documentId, redirectTo),
    initialState,
  );

  return (
    <form
      action={action}
      onSubmit={(e) => {
        if (!window.confirm(`「${title}」を削除しますか？\n抽出済みのタスクも削除されます。この操作は取り消せません。`)) {
          e.preventDefault();
        }
      }}
      className="inline-flex flex-col items-end gap-1"
    >
      <button
        type="submit"
        disabled={pending}
        className={`rounded-md border border-red-200 font-medium text-red-700 transition hover:bg-red-50 disabled:cursor-not-allowed disabled:opacity-50 ${
          size === "sm" ? "px-2.5 py-1 text-xs" : "px-3 py-1.5 text-sm"
        }`}
      >
        {pending ? "削除中…" : "削除"}
      </button>
      {state.error && (
        <span role="alert" className="text-xs text-red-700">
          {state.error}
        </span>
      )}
    </form>
  );
}
