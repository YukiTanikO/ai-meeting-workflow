import type { ExtractionStatus } from "@/types/database";

const STYLES: Record<ExtractionStatus, { label: string; className: string }> = {
  idle: { label: "未抽出", className: "bg-slate-100 text-slate-700 ring-slate-300" },
  processing: { label: "抽出中", className: "bg-amber-50 text-amber-800 ring-amber-300" },
  completed: { label: "抽出完了", className: "bg-emerald-50 text-emerald-800 ring-emerald-300" },
  failed: { label: "失敗", className: "bg-red-50 text-red-800 ring-red-300" },
};

export function ExtractionStatusBadge({ status }: { status: ExtractionStatus }) {
  const s = STYLES[status] ?? STYLES.idle;
  return (
    <span
      className={`inline-flex items-center rounded-full px-2 py-0.5 text-xs font-medium ring-1 ring-inset ${s.className}`}
    >
      {s.label}
    </span>
  );
}
