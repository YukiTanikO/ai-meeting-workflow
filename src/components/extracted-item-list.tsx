import { TaskItem } from "@/components/task-item";
import type { ExportModes, GitHubIssuePreview } from "@/lib/export/types";
import type { ExtractedTask, ItemType } from "@/types/database";

const SECTIONS: { type: ItemType; title: string; empty: string }[] = [
  { type: "task", title: "アクションタスク", empty: "タスクはありません。" },
  { type: "risk", title: "懸念点・リスク", empty: "懸念点・リスクはありません。" },
];

const PRIORITY_ORDER = { high: 0, medium: 1, low: 2 } as const;
const REVIEW_ORDER = { pending_review: 0, approved: 1, rejected: 2 } as const;

type Props = {
  items: ExtractedTask[];
  exportModes: ExportModes;
  /** task id -> latest GitHub dry-run preview */
  dryRuns: Record<string, GitHubIssuePreview>;
};

export function ExtractedItemList({ items, exportModes, dryRuns }: Props) {
  const counts = {
    pending: items.filter((i) => i.review_status === "pending_review").length,
    approved: items.filter((i) => i.review_status === "approved").length,
    rejected: items.filter((i) => i.review_status === "rejected").length,
  };

  return (
    <div className="space-y-6">
      <p className="text-xs text-slate-500" aria-live="polite">
        レビュー待ち <strong className="text-slate-800">{counts.pending}</strong> 件 ・ 承認{" "}
        <strong className="text-emerald-700">{counts.approved}</strong> 件 ・ 却下{" "}
        <strong className="text-slate-600">{counts.rejected}</strong> 件
      </p>
      {SECTIONS.map((section) => {
        // Pending first (needs action), then approved, then rejected; by priority within.
        const list = items
          .filter((i) => i.item_type === section.type)
          .sort(
            (a, b) =>
              REVIEW_ORDER[a.review_status] - REVIEW_ORDER[b.review_status] ||
              PRIORITY_ORDER[a.priority] - PRIORITY_ORDER[b.priority],
          );
        return (
          <section key={section.type} aria-label={section.title}>
            <h3 className="mb-2 flex items-center gap-2 text-sm font-semibold text-slate-700">
              {section.title}
              <span className="rounded-full bg-slate-100 px-2 text-xs font-medium text-slate-600">{list.length}</span>
            </h3>
            {list.length === 0 ? (
              <p className="text-sm text-slate-500">{section.empty}</p>
            ) : (
              <ul className="space-y-2">
                {list.map((item) => (
                  // key includes updated_at so the card resets after each server update
                  <TaskItem
                    key={`${item.id}:${item.updated_at}`}
                    item={item}
                    exportModes={exportModes}
                    lastDryRun={dryRuns[item.id] ?? null}
                  />
                ))}
              </ul>
            )}
          </section>
        );
      })}
    </div>
  );
}
