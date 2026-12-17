import Link from "next/link";

export default function DocumentNotFound() {
  return (
    <div className="rounded-xl border border-slate-200 bg-white px-6 py-16 text-center shadow-sm">
      <p className="text-sm font-semibold text-slate-500">404</p>
      <h1 className="mt-2 text-xl font-bold">議事録が見つかりません</h1>
      <p className="mt-2 text-sm text-slate-500">
        削除されたか、アクセス権のない議事録の可能性があります。
      </p>
      <Link
        href="/documents"
        className="mt-6 inline-block rounded-md bg-slate-900 px-4 py-2 text-sm font-medium text-white hover:bg-slate-700"
      >
        議事録一覧へ戻る
      </Link>
    </div>
  );
}
