import { describe, test } from "node:test";
import assert from "node:assert/strict";
import { ExportError } from "@/lib/export/errors";
import { buildGitHubIssue, buildSlackMessage } from "@/lib/export/format";
import { githubAdapter } from "@/lib/export/github";
import { slackAdapter } from "@/lib/export/slack";
import type { GitHubIssuePayload } from "@/lib/export/types";
import {
  CLEAN_ENV,
  FAKE_GITHUB_TOKEN,
  FAKE_SLACK_WEBHOOK,
  jsonResponse,
  mockFetch,
  noFetch,
  silenceWarnings,
  withEnv,
} from "../helpers";

const LIVE_GITHUB = { ...CLEAN_ENV, GITHUB_TOKEN: FAKE_GITHUB_TOKEN, GITHUB_REPO: "o/r" };
const LIVE_SLACK = { ...CLEAN_ENV, SLACK_WEBHOOK_URL: FAKE_SLACK_WEBHOOK };

const issue: GitHubIssuePayload = buildGitHubIssue(
  {
    item_type: "task",
    title: "見積もり作成",
    description: "詳細",
    assignee_hint: null,
    due_date_hint: null,
    priority: "medium",
  },
  "定例",
  "idem-key",
);

const created = (labels: unknown[] = [{ name: "task" }]) =>
  jsonResponse(201, { number: 42, html_url: "https://github.com/o/r/issues/42", labels });

async function rejection(promise: Promise<unknown>): Promise<ExportError> {
  try {
    await promise;
  } catch (error) {
    assert.ok(error instanceof ExportError, `expected ExportError, got ${error}`);
    return error;
  }
  assert.fail("expected the promise to reject");
}

describe("githubAdapter", () => {
  test("未設定ならドライラン: 送信せず、送信予定のペイロードを返す", async () => {
    await withEnv(CLEAN_ENV, () =>
      mockFetch(noFetch(), async (calls) => {
        assert.equal(githubAdapter.isLive(), false);
        const result = await githubAdapter.send({ issue, idempotencyKey: "idem-key", checkExisting: true });
        assert.deepEqual(result, {
          provider: "github",
          externalId: null,
          externalUrl: null,
          dryRun: true,
          previewPayload: { ...issue, repo: null },
        });
        assert.equal(calls.length, 0);
      }),
    );
  });

  test("本番: Issue 作成 API に title / body / labels を送る", async () => {
    await withEnv(LIVE_GITHUB, () =>
      mockFetch([() => created()], async (calls) => {
        assert.equal(githubAdapter.isLive(), true);
        const result = await githubAdapter.send({ issue, idempotencyKey: "idem-key", checkExisting: false });
        assert.equal(calls.length, 1);
        const [req] = calls;
        assert.equal(req.method, "POST");
        assert.equal(req.url, "https://api.github.com/repos/o/r/issues");
        assert.equal(req.headers.authorization, `Bearer ${FAKE_GITHUB_TOKEN}`);
        assert.equal(req.headers["x-github-api-version"], "2022-11-28");
        assert.deepEqual(req.body, { title: issue.title, body: issue.body, labels: ["task", "priority:medium"] });
        assert.deepEqual(result, {
          provider: "github",
          externalId: "42",
          externalUrl: "https://github.com/o/r/issues/42",
          dryRun: false,
          previewPayload: { ...issue, repo: "o/r", labelsDropped: false },
        });
        // 戻り値（画面・監査ログに渡る）にトークンを含めない
        assert.ok(!JSON.stringify(result).includes(FAKE_GITHUB_TOKEN));
      }),
    );
  });

  test("ラベルで 422 になったら、ラベルなしで 1回だけ再試行する（フォールバック）", async () => {
    await silenceWarnings(() => withEnv(LIVE_GITHUB, () =>
      mockFetch(
        [() => jsonResponse(422, { message: "Validation Failed", errors: [{ field: "labels" }] }), () => created([])],
        async (calls) => {
          const result = await githubAdapter.send({ issue, idempotencyKey: "k", checkExisting: false });
          assert.equal(calls.length, 2);
          assert.ok("labels" in (calls[0].body as object));
          assert.ok(!("labels" in (calls[1].body as object)));
          assert.equal(result.externalId, "42");
          assert.equal(result.previewPayload.labelsDropped, true);
        },
      ),
    ));
  });

  test("権限不足で GitHub がラベルを黙って捨てた場合も labelsDropped=true", async () => {
    await withEnv(LIVE_GITHUB, () =>
      mockFetch([() => created([])], async () => {
        const result = await githubAdapter.send({ issue, idempotencyKey: "k", checkExisting: false });
        assert.equal(result.previewPayload.labelsDropped, true);
      }),
    );
  });

  test("再試行時: マーカー検索で既存 Issue が見つかれば作成しない（二重起票防止）", async () => {
    await withEnv(LIVE_GITHUB, () =>
      mockFetch(
        [() => jsonResponse(200, { items: [{ number: 7, html_url: "https://github.com/o/r/issues/7" }] })],
        async (calls) => {
          const result = await githubAdapter.send({ issue, idempotencyKey: "idem-key", checkExisting: true });
          assert.equal(calls.length, 1);
          const url = new URL(calls[0].url);
          assert.equal(url.pathname, "/search/issues");
          assert.match(url.searchParams.get("q") ?? "", /repo:o\/r is:issue in:body "ai-meeting-workflow:idem-key"/);
          assert.equal(result.externalId, "7");
          assert.equal(result.previewPayload.reusedExisting, true);
        },
      ),
    );
  });

  test("再試行時: 既存なし → 作成 / 検索失敗でも作成に進む", async () => {
    await withEnv(LIVE_GITHUB, () =>
      mockFetch([() => jsonResponse(200, { items: [] }), () => created()], async (calls) => {
        const result = await githubAdapter.send({ issue, idempotencyKey: "k", checkExisting: true });
        assert.equal(calls.length, 2);
        assert.equal(result.externalId, "42");
      }),
    );
    await silenceWarnings(() =>
      withEnv(LIVE_GITHUB, () =>
        mockFetch([() => jsonResponse(503, { message: "busy" }), () => created()], async (calls) => {
          const result = await githubAdapter.send({ issue, idempotencyKey: "k", checkExisting: true });
          assert.equal(calls.length, 2);
          assert.equal(result.externalId, "42");
        }),
      ),
    );
  });

  test("HTTP エラーを種類ごとに分類し、詳細にトークンを残さない", async () => {
    const cases: [Response, string][] = [
      [jsonResponse(401, { message: `Bad credentials ${FAKE_GITHUB_TOKEN}` }), "auth"],
      [jsonResponse(403, { message: "Resource not accessible by personal access token" }), "auth"],
      [jsonResponse(403, { message: "API rate limit exceeded" }, { "x-ratelimit-remaining": "0" }), "rate_limit"],
      [jsonResponse(429, { message: "slow down" }), "rate_limit"],
      [jsonResponse(404, { message: "Not Found" }), "not_found"],
      [jsonResponse(410, { message: "Issues are disabled" }), "validation"],
      [jsonResponse(502, { message: "Bad gateway" }), "provider_error"],
      [new Response("teapot", { status: 418 }), "unknown"],
    ];
    for (const [response, kind] of cases) {
      await withEnv(LIVE_GITHUB, () =>
        mockFetch([() => response], async () => {
          const error = await rejection(githubAdapter.send({ issue, idempotencyKey: "k", checkExisting: false }));
          assert.equal(error.kind, kind, `status ${response.status}`);
          assert.ok(!error.detail.includes(FAKE_GITHUB_TOKEN));
        }),
      );
    }
  });

  test("ネットワークエラー・不正な応答", async () => {
    await withEnv(LIVE_GITHUB, () =>
      mockFetch([() => Promise.reject(new TypeError("fetch failed"))], async () => {
        const error = await rejection(githubAdapter.send({ issue, idempotencyKey: "k", checkExisting: false }));
        assert.equal(error.kind, "network");
      }),
    );
    await withEnv(LIVE_GITHUB, () =>
      mockFetch([() => jsonResponse(201, { ok: true })], async () => {
        const error = await rejection(githubAdapter.send({ issue, idempotencyKey: "k", checkExisting: false }));
        assert.equal(error.kind, "provider_error");
      }),
    );
  });
});

describe("slackAdapter", () => {
  const message = buildSlackMessage("定例", [
    {
      item_type: "task",
      title: "見積もり",
      description: "",
      assignee_hint: null,
      due_date_hint: null,
      priority: "low",
      external_ref_url: null,
      external_id: null,
    },
  ]);

  test("未設定ならドライラン: 送信せず、メッセージを返す", async () => {
    await withEnv(CLEAN_ENV, () =>
      mockFetch(noFetch(), async (calls) => {
        assert.equal(slackAdapter.isLive(), false);
        const result = await slackAdapter.send(message);
        assert.deepEqual(result, {
          provider: "slack",
          externalId: null,
          externalUrl: null,
          dryRun: true,
          previewPayload: message,
        });
        assert.equal(calls.length, 0);
      }),
    );
  });

  test("不正な Webhook URL もドライラン（外部に送らない）", async () => {
    await withEnv({ ...CLEAN_ENV, SLACK_WEBHOOK_URL: "https://evil.example/webhook" }, () =>
      mockFetch(noFetch(), async () => {
        assert.equal((await slackAdapter.send(message)).dryRun, true);
      }),
    );
  });

  test("本番: Webhook に JSON を POST し、戻り値に URL を含めない", async () => {
    await withEnv(LIVE_SLACK, () =>
      mockFetch([() => new Response("ok", { status: 200 })], async (calls) => {
        const result = await slackAdapter.send(message);
        assert.equal(calls.length, 1);
        assert.equal(calls[0].url, FAKE_SLACK_WEBHOOK);
        assert.equal(calls[0].method, "POST");
        assert.deepEqual(calls[0].body, message);
        assert.equal(result.dryRun, false);
        assert.ok(!JSON.stringify(result).includes("hooks.slack.com"));
      }),
    );
  });

  test("HTTP エラーを分類し、詳細に Webhook URL を残さない", async () => {
    const cases: [number, string][] = [
      [400, "validation"],
      [403, "auth"],
      [404, "not_found"],
      [410, "not_found"],
      [429, "rate_limit"],
      [500, "provider_error"],
      [302, "unknown"],
    ];
    for (const [status, kind] of cases) {
      await withEnv(LIVE_SLACK, () =>
        mockFetch([() => new Response(`error for ${FAKE_SLACK_WEBHOOK}`, { status })], async () => {
          const error = await rejection(slackAdapter.send(message));
          assert.equal(error.kind, kind, `status ${status}`);
          assert.ok(!error.detail.includes("not-a-real-secret"));
          assert.ok(!error.message.includes("not-a-real-secret"));
        }),
      );
    }
  });

  test("タイムアウトは timeout に分類", async () => {
    await withEnv(LIVE_SLACK, () =>
      mockFetch([() => Promise.reject(new DOMException("timed out", "TimeoutError"))], async () => {
        assert.equal((await rejection(slackAdapter.send(message))).kind, "timeout");
      }),
    );
  });
});
