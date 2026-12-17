import type { Metadata } from "next";
import { Suspense } from "react";
import { safeNextPath } from "@/lib/safe-redirect";
import { LoginForm } from "./login-form";

export const metadata: Metadata = { title: "ログイン | AI議事録ワークフロー" };

const ERROR_MESSAGES: Record<string, string> = {
  confirm_failed: "確認リンクが無効か期限切れです。もう一度登録するか、ログインしてください。",
};

export default function LoginPage({ searchParams }: PageProps<"/login">) {
  return (
    <main className="flex flex-1 flex-col items-center justify-center gap-6 px-4 py-16">
      <div className="text-center">
        <h1 className="text-2xl font-bold tracking-tight">AI議事録ワークフロー</h1>
        <p className="mt-2 text-sm text-slate-500">議事録からタスクと懸念点を抽出・承認・起票</p>
      </div>
      <Suspense fallback={<div className="h-80 w-full max-w-sm animate-pulse rounded-xl bg-slate-100" />}>
        <LoginSection searchParams={searchParams} />
      </Suspense>
    </main>
  );
}

/** Reads searchParams (request-time data), so it lives inside <Suspense>. */
async function LoginSection({ searchParams }: Pick<PageProps<"/login">, "searchParams">) {
  const params = await searchParams;
  const next = safeNextPath(params.next);
  const errorKey = typeof params.error === "string" ? params.error : undefined;
  const errorMessage = errorKey ? ERROR_MESSAGES[errorKey] : undefined;

  return (
    <>
      {errorMessage && (
        <p role="alert" className="w-full max-w-sm rounded-md bg-red-50 px-3 py-2 text-sm text-red-700">
          {errorMessage}
        </p>
      )}
      <LoginForm next={next} />
    </>
  );
}
