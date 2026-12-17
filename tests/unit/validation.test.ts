import { describe, test } from "node:test";
import assert from "node:assert/strict";
import { safeNextPath } from "@/lib/safe-redirect";
import { TASK_TITLE_MAX, taskEditSchema } from "@/lib/tasks/validation";

const valid = {
  item_type: "task",
  title: "  見積もり  ",
  description: "  詳細  ",
  assignee_hint: "  ",
  due_date_hint: " 12/20 ",
  priority: "low",
};

describe("taskEditSchema（項目編集フォームの検証）", () => {
  test("前後の空白を除去し、空のヒントは null にする", () => {
    assert.deepEqual(taskEditSchema.parse(valid), {
      item_type: "task",
      title: "見積もり",
      description: "詳細",
      assignee_hint: null,
      due_date_hint: "12/20",
      priority: "low",
    });
  });

  test("日本語のエラーメッセージで不正な入力を拒否する", () => {
    const cases: [Record<string, unknown>, string, RegExp][] = [
      [{ title: "   " }, "title", /タイトルを入力してください/],
      [{ title: "x".repeat(TASK_TITLE_MAX + 1) }, "title", /200文字以内/],
      [{ description: "x".repeat(2001) }, "description", /2000文字以内/],
      [{ assignee_hint: "x".repeat(201) }, "assignee_hint", /200文字以内/],
      [{ item_type: "decision" }, "item_type", /種別が正しくありません/],
      [{ priority: "urgent" }, "priority", /優先度が正しくありません/],
    ];
    for (const [patch, field, message] of cases) {
      const result = taskEditSchema.safeParse({ ...valid, ...patch });
      assert.equal(result.success, false, field);
      const issue = result.error?.issues.find((i) => i.path[0] === field);
      assert.ok(issue, `no issue for ${field}`);
      assert.match(issue.message, message);
    }
  });
});

describe("safeNextPath（オープンリダイレクト対策）", () => {
  test("同一オリジンの相対パスだけ許可する", () => {
    assert.equal(safeNextPath("/documents/abc?x=1"), "/documents/abc?x=1");
    for (const next of ["https://evil.example", "//evil.example", "/\\evil.example", "documents", "", null, 1]) {
      assert.equal(safeNextPath(next), "/documents", String(next));
    }
    assert.equal(safeNextPath("//x", "/login"), "/login");
  });
});
