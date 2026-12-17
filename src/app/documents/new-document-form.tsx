"use client";

import { useActionState, useState } from "react";
import { createDocument, type CreateDocumentState } from "./actions";
import { RAW_TEXT_MAX_LENGTH, TITLE_MAX_LENGTH, charLength } from "@/lib/documents/validation";

const initialState: CreateDocumentState = {};

export function NewDocumentForm() {
  const [state, action, pending] = useActionState(createDocument, initialState);
  const [bodyLength, setBodyLength] = useState(0);
  // After each submit React resets the form to the returned values;
  // resync the counter (adjust-state-during-render pattern, no effect needed).
  const [syncedState, setSyncedState] = useState(state);
  if (syncedState !== state) {
    setSyncedState(state);
    setBodyLength(charLength(state.values?.rawText ?? ""));
  }
  const overLimit = bodyLength > RAW_TEXT_MAX_LENGTH;

  return (
    <form action={action} className="space-y-4" noValidate>
      <div>
        <label htmlFor="title" className="mb-1 block text-sm font-medium text-slate-700">
          タイトル
        </label>
        <input
          id="title"
          name="title"
          type="text"
          required
          maxLength={TITLE_MAX_LENGTH}
          defaultValue={state.values?.title ?? ""}
          aria-invalid={Boolean(state.fieldErrors?.title)}
          aria-describedby={state.fieldErrors?.title ? "title-error" : undefined}
          placeholder="例: 12/11 定例ミーティング"
          className="w-full rounded-md border border-slate-300 px-3 py-2 text-sm outline-none focus:border-slate-500 focus:ring-2 focus:ring-slate-200 aria-invalid:border-red-400"
        />
        {state.fieldErrors?.title && (
          <p id="title-error" className="mt-1 text-xs text-red-700">
            {state.fieldErrors.title}
          </p>
        )}
      </div>

      <div>
        <div className="mb-1 flex items-baseline justify-between">
          <label htmlFor="raw_text" className="block text-sm font-medium text-slate-700">
            議事録本文
          </label>
          <span className={`text-xs tabular-nums ${overLimit ? "font-medium text-red-700" : "text-slate-500"}`}>
            {bodyLength.toLocaleString()} / {RAW_TEXT_MAX_LENGTH.toLocaleString()} 文字
          </span>
        </div>
        <textarea
          id="raw_text"
          name="raw_text"
          required
          rows={10}
          defaultValue={state.values?.rawText ?? ""}
          onChange={(e) => setBodyLength(charLength(e.target.value))}
          aria-invalid={Boolean(state.fieldErrors?.rawText)}
          aria-describedby={state.fieldErrors?.rawText ? "raw-text-error" : undefined}
          placeholder="議事録やメモのテキストを貼り付けてください"
          className="w-full rounded-md border border-slate-300 px-3 py-2 font-mono text-sm leading-relaxed outline-none focus:border-slate-500 focus:ring-2 focus:ring-slate-200 aria-invalid:border-red-400"
        />
        {state.fieldErrors?.rawText && (
          <p id="raw-text-error" className="mt-1 text-xs text-red-700">
            {state.fieldErrors.rawText}
          </p>
        )}
      </div>

      {state.error && (
        <p role="alert" className="rounded-md bg-red-50 px-3 py-2 text-sm text-red-700">
          {state.error}
        </p>
      )}

      <div className="flex justify-end">
        <button
          type="submit"
          disabled={pending}
          className="rounded-md bg-slate-900 px-4 py-2 text-sm font-medium text-white transition hover:bg-slate-700 disabled:cursor-not-allowed disabled:opacity-50"
        >
          {pending ? "保存中…" : "保存"}
        </button>
      </div>
    </form>
  );
}
