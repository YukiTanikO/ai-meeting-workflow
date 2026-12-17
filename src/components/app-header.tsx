import Link from "next/link";
import { Suspense } from "react";
import { signOut } from "@/app/login/actions";
import { getCurrentUser } from "@/lib/auth";

async function CurrentUserEmail() {
  const user = await getCurrentUser();
  return user?.email ? <span className="hidden text-slate-500 sm:inline">{user.email}</span> : null;
}

export function AppHeader() {
  return (
    <header className="border-b border-slate-200 bg-white">
      <div className="mx-auto flex h-14 max-w-5xl items-center justify-between px-4">
        <Link href="/documents" className="font-semibold tracking-tight text-slate-900">
          AI議事録ワークフロー
        </Link>
        <div className="flex items-center gap-3 text-sm">
          <Suspense fallback={null}>
            <CurrentUserEmail />
          </Suspense>
          <form action={signOut}>
            <button
              type="submit"
              className="rounded-md border border-slate-300 px-3 py-1.5 font-medium text-slate-700 transition hover:bg-slate-50"
            >
              ログアウト
            </button>
          </form>
        </div>
      </div>
    </header>
  );
}
