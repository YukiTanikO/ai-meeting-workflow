import { describe, test } from "node:test";
import assert from "node:assert/strict";
import { buildApprovedMarkdown, type MarkdownTask } from "@/lib/tasks/markdown";

let seq = 0;
const task = (overrides: Partial<MarkdownTask> = {}): MarkdownTask => ({
  id: `id-${++seq}`,
  item_type: "task",
  title: "タスク",
  description: "",
  assignee_hint: null,
  due_date_hint: null,
  priority: "medium",
  ...overrides,
});

describe("buildApprovedMarkdown", () => {
  test("タスクはチェックボックス、リスクは箇条書き。優先度順に並べる", () => {
    const md = buildApprovedMarkdown("定例会議", [
      task({ title: "低いタスク", priority: "low" }),
      task({ title: "高いタスク", priority: "high", assignee_hint: "田中", due_date_hint: "12/20" }),
      task({ item_type: "risk", title: "遅延リスク", priority: "medium", description: "背景1\n背景2" }),
    ]);
    assert.equal(
      md,
      [
        "# 定例会議：承認済みアイテム",
        "",
        "## アクションタスク（2件）",
        "",
        "- [ ] **高いタスク**（優先度: 高 / 担当: 田中 / 期限: 12/20）",
        "- [ ] **低いタスク**（優先度: 低 / 担当: 未定 / 期限: 未定）",
        "",
        "## 懸念点・リスク（1件）",
        "",
        "- **遅延リスク**（優先度: 中 / 担当: 未定 / 期限: 未定）",
        "  背景1",
        "  背景2",
        "",
      ].join("\n"),
    );
  });

  test("承認済みが 0件ならその旨を出力", () => {
    assert.equal(buildApprovedMarkdown("doc", []), "# doc：承認済みアイテム\n\n_承認済みのアイテムはありません。_\n");
  });

  test("片方の種別だけなら、もう一方のセクションは出さない", () => {
    const md = buildApprovedMarkdown("doc", [task({ item_type: "risk" })]);
    assert.ok(!md.includes("アクションタスク"));
    assert.ok(md.includes("## 懸念点・リスク（1件）"));
  });

  test("タイトル・担当・期限の Markdown 記法をエスケープし、改行を潰す", () => {
    const md = buildApprovedMarkdown("# 見出し *強調*", [
      task({ title: "**太字** [link](https://evil.example) `code`\n## 偽の見出し", assignee_hint: "<b>a</b>|b" }),
    ]);
    assert.ok(md.startsWith("# \\# 見出し \\*強調\\*：承認済みアイテム\n"));
    const line = md.split("\n").find((l) => l.startsWith("- [ ]"));
    assert.equal(
      line,
      "- [ ] **\\*\\*太字\\*\\* \\[link\\](https://evil.example) \\`code\\` \\#\\# 偽の見出し**（優先度: 中 / 担当: \\<b\\>a\\</b\\>\\|b / 期限: 未定）",
    );
    // 見出しは先頭の 1つだけ（タイトルの改行で新しい見出しが作られない）
    assert.equal(md.split("\n").filter((l) => /^# /.test(l)).length, 1);
  });

  test("説明文の HTML タグを無効化し、インデントして項目に含める", () => {
    const md = buildApprovedMarkdown("doc", [task({ description: "  <script>alert(1)</script>\n2行目  " })]);
    assert.ok(md.includes("  &lt;script&gt;alert(1)&lt;/script&gt;\n  2行目\n"));
    assert.ok(!md.includes("<script>"));
  });

  test("時刻に依存しない純粋関数（同じ入力なら同じ出力）", () => {
    const items = [task({ id: "x", title: "a" })];
    assert.equal(buildApprovedMarkdown("d", items), buildApprovedMarkdown("d", items));
  });
});
