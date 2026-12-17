import { describe, test } from "node:test";
import assert from "node:assert/strict";
import {
  buildGitHubIssue,
  buildSlackMessage,
  issueLabels,
  issueMarker,
  slackEscape,
  type ExportableItem,
  type SlackItem,
} from "@/lib/export/format";

const ZWSP = "​";

const item = (overrides: Partial<ExportableItem> = {}): ExportableItem => ({
  item_type: "task",
  title: "見積もりを作成する",
  description: "A社向けの見積もりを作成する。",
  assignee_hint: "田中",
  due_date_hint: "来週金曜",
  priority: "high",
  ...overrides,
});

describe("buildGitHubIssue", () => {
  test("title / body / labels を組み立て、隠しマーカーを埋め込む", () => {
    const issue = buildGitHubIssue(item(), "定例会議", "key-123");
    assert.equal(issue.title, "見積もりを作成する");
    assert.deepEqual(issue.labels, ["task", "priority:high"]);
    assert.ok(issue.body.startsWith(`<!-- ${issueMarker("key-123")} -->`));
    assert.match(issue.body, /\| 種別 \| タスク \|/);
    assert.match(issue.body, /\| 優先度 \| 高 \|/);
    assert.match(issue.body, /\| 担当（ヒント） \| 田中 \|/);
    assert.match(issue.body, /\| 期限（ヒント） \| 来週金曜 \|/);
    assert.match(issue.body, /\| 元議事録 \| 定例会議 \|/);
    assert.match(issue.body, /## 詳細\n\nA社向けの見積もりを作成する。/);
  });

  test("担当・期限が無ければ「未定」、説明が空なら（詳細なし）", () => {
    const issue = buildGitHubIssue(
      item({ assignee_hint: null, due_date_hint: null, description: "   " }),
      "doc",
      "k",
    );
    assert.match(issue.body, /\| 担当（ヒント） \| 未定 \|/);
    assert.match(issue.body, /\| 期限（ヒント） \| 未定 \|/);
    assert.match(issue.body, /_（詳細なし）_/);
  });

  test("リスクは risk ラベル・種別「懸念点・リスク」", () => {
    const issue = buildGitHubIssue(item({ item_type: "risk", priority: "low" }), "doc", "k");
    assert.deepEqual(issue.labels, ["risk", "priority:low"]);
    assert.match(issue.body, /\| 種別 \| 懸念点・リスク \|/);
  });

  test("@メンションを無効化する（本文・表のセル）", () => {
    const issue = buildGitHubIssue(
      item({ description: "@octocat と @org/team に確認", assignee_hint: "@alice" }),
      "@bob の会議",
      "k",
    );
    assert.doesNotMatch(issue.body, /@(?!​)[A-Za-z]/);
    assert.ok(issue.body.includes(`@${ZWSP}octocat`));
    assert.ok(issue.body.includes(`@${ZWSP}org/team`));
    assert.ok(issue.body.includes(`@${ZWSP}alice`));
    assert.ok(issue.body.includes(`@${ZWSP}bob`));
  });

  test("表のセル内の | と改行をエスケープし、表を壊さない", () => {
    const issue = buildGitHubIssue(item({ assignee_hint: "A | B\nC" }), "doc", "k");
    assert.match(issue.body, /\| 担当（ヒント） \| A \\\| B C \|/);
  });

  test("タイトルの改行を空白にし、256文字に切り詰める", () => {
    assert.equal(buildGitHubIssue(item({ title: " 一行目\n  二行目 " }), "d", "k").title, "一行目 二行目");
    assert.equal(buildGitHubIssue(item({ title: "あ".repeat(300) }), "d", "k").title.length, 256);
  });

  test("issueLabels は種別と優先度", () => {
    assert.deepEqual(issueLabels(item({ item_type: "task", priority: "medium" })), ["task", "priority:medium"]);
  });
});

describe("slackEscape", () => {
  test("& < > をエスケープし、<!channel> や <url|text> を無効化する", () => {
    assert.equal(slackEscape("<!channel> & <https://evil.example|click>"), "&lt;!channel&gt; &amp; &lt;https://evil.example|click&gt;");
  });

  test("二重エスケープ順序（& を先に処理）", () => {
    assert.equal(slackEscape("&lt;"), "&amp;lt;");
  });
});

describe("buildSlackMessage", () => {
  const slackItem = (overrides: Partial<SlackItem> = {}): SlackItem => ({
    ...item(),
    external_ref_url: null,
    external_id: null,
    ...overrides,
  });

  test("header + 項目ごとの section を組み立てる", () => {
    const msg = buildSlackMessage("定例", [slackItem(), slackItem({ item_type: "risk", title: "遅延の懸念" })]);
    assert.equal(msg.blocks.length, 3);
    assert.deepEqual(msg.blocks[0], {
      type: "header",
      text: { type: "plain_text", text: "承認済みアイテム（2件）: 定例", emoji: false },
    });
    const section = msg.blocks[2] as { text: { type: string; text: string } };
    assert.equal(section.text.type, "mrkdwn");
    assert.match(section.text.text, /^\*\[懸念点・リスク\] 遅延の懸念\*/);
    assert.match(section.text.text, /優先度: 高 ・ 担当: 田中 ・ 期限: 来週金曜/);
    assert.match(msg.text, /・\[タスク\] 見積もりを作成する/);
  });

  test("mrkdwn とフォールバック text でメンション記法・リンク記法をエスケープする", () => {
    const msg = buildSlackMessage("<!here>", [
      slackItem({ title: "<!channel> 至急", assignee_hint: "<@U123>", due_date_hint: "<https://evil.example|今日>" }),
    ]);
    const section = (msg.blocks[1] as { text: { text: string } }).text.text;
    for (const raw of ["<!channel>", "<@U123>", "<https://evil.example"]) {
      assert.ok(!section.includes(raw), `section contains ${raw}`);
      assert.ok(!msg.text.includes(raw), `text contains ${raw}`);
    }
    assert.ok(section.includes("&lt;!channel&gt;"));
    assert.ok(!msg.text.includes("<!here>"));
    // header は plain_text なので Slack はメンションとして解釈しない
    assert.equal((msg.blocks[0] as { text: { type: string } }).text.type, "plain_text");
  });

  test("起票済み GitHub Issue へのリンクを付ける（github.com のみ）", () => {
    const msg = buildSlackMessage("d", [
      slackItem({ external_ref_url: "https://github.com/o/r/issues/12", external_id: "12" }),
      slackItem({ external_ref_url: "https://evil.example/x", external_id: "13" }),
    ]);
    const [, first, second] = msg.blocks as { text: { text: string } }[];
    assert.ok(first.text.text.includes("<https://github.com/o/r/issues/12|#12>"));
    assert.ok(!second.text.text.includes("evil.example"));
  });

  test("21件以上は 20件まで表示し「ほか N 件」を付ける", () => {
    const items = Array.from({ length: 23 }, (_, i) => slackItem({ title: `item ${i}` }));
    const msg = buildSlackMessage("d", items);
    assert.equal(msg.blocks.filter((b) => b.type === "section").length, 20);
    assert.deepEqual(msg.blocks.at(-1), {
      type: "context",
      elements: [{ type: "mrkdwn", text: "ほか 3 件" }],
    });
    assert.match((msg.blocks[0] as { text: { text: string } }).text.text, /（23件）/);
  });

  test("長さ制限: header 150文字 / text 3000文字", () => {
    const msg = buildSlackMessage("長".repeat(500), [slackItem({ title: "x".repeat(3000) })]);
    assert.ok((msg.blocks[0] as { text: { text: string } }).text.text.length <= 150);
    assert.ok(msg.text.length <= 3000);
    assert.ok((msg.blocks[1] as { text: { text: string } }).text.text.length <= 3000);
  });
});
