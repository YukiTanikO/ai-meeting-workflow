import { describe, test } from "node:test";
import assert from "node:assert/strict";
import { getExportModes, getGitHubConfig, getSlackConfig, redactSecrets } from "@/lib/export/config";
import { ExportError, fromFetchError } from "@/lib/export/errors";
import { CLEAN_ENV, FAKE_GITHUB_TOKEN, FAKE_SLACK_WEBHOOK, withEnv } from "../helpers";

describe("getGitHubConfig（設定パースとドライラン判定）", () => {
  test("未設定ならドライラン（注意書きなし）", async () => {
    await withEnv(CLEAN_ENV, () => {
      assert.deepEqual(getGitHubConfig(), { live: false, note: null });
    });
  });

  test("GITHUB_TOKEN + GITHUB_REPO=owner/repo で本番", async () => {
    await withEnv({ ...CLEAN_ENV, GITHUB_TOKEN: ` ${FAKE_GITHUB_TOKEN} `, GITHUB_REPO: "my-org/my.repo_1" }, () => {
      assert.deepEqual(getGitHubConfig(), {
        live: true,
        token: FAKE_GITHUB_TOKEN,
        owner: "my-org",
        repo: "my.repo_1",
        fullName: "my-org/my.repo_1",
      });
    });
  });

  test("互換形式: GITHUB_OWNER + GITHUB_REPO=repo", async () => {
    await withEnv({ ...CLEAN_ENV, GITHUB_TOKEN: FAKE_GITHUB_TOKEN, GITHUB_OWNER: "o", GITHUB_REPO: "r" }, () => {
      const config = getGitHubConfig();
      assert.equal(config.live, true);
      assert.equal(config.live && config.fullName, "o/r");
    });
  });

  test("片方だけの設定はドライラン + 注意書き", async () => {
    await withEnv({ ...CLEAN_ENV, GITHUB_TOKEN: FAKE_GITHUB_TOKEN }, () => {
      const config = getGitHubConfig();
      assert.equal(config.live, false);
      assert.match(!config.live ? config.note ?? "" : "", /GITHUB_REPO/);
    });
    await withEnv({ ...CLEAN_ENV, GITHUB_REPO: "o/r" }, () => {
      const config = getGitHubConfig();
      assert.equal(config.live, false);
      assert.match(!config.live ? config.note ?? "" : "", /GITHUB_TOKEN/);
    });
  });

  test("不正なリポジトリ指定はドライラン（クラッシュしない）", async () => {
    for (const repo of ["o/r/extra", "o/", "/r", "r", "o/r?x=1", "o o/r", "../r", "o/..", "o/.", "my.org/r", "o/r#1"]) {
      await withEnv({ ...CLEAN_ENV, GITHUB_TOKEN: FAKE_GITHUB_TOKEN, GITHUB_REPO: repo }, () => {
        const config = getGitHubConfig();
        assert.equal(config.live, false, `GITHUB_REPO=${repo} should not be live`);
      });
    }
  });
});

describe("getSlackConfig", () => {
  test("未設定ならドライラン", async () => {
    await withEnv(CLEAN_ENV, () => assert.deepEqual(getSlackConfig(), { live: false, note: null }));
  });

  test("https://hooks.slack.com/ の URL だけ本番", async () => {
    await withEnv({ ...CLEAN_ENV, SLACK_WEBHOOK_URL: FAKE_SLACK_WEBHOOK }, () => {
      assert.deepEqual(getSlackConfig(), { live: true, webhookUrl: FAKE_SLACK_WEBHOOK });
    });
  });

  test("他ホスト・http・不正 URL はドライラン", async () => {
    for (const url of [
      "http://hooks.slack.com/services/x",
      "https://hooks.slack.com.evil.example/services/x",
      "https://evil.example/hooks.slack.com/",
      "not a url",
    ]) {
      await withEnv({ ...CLEAN_ENV, SLACK_WEBHOOK_URL: url }, () => {
        const config = getSlackConfig();
        assert.equal(config.live, false, url);
        assert.ok(!config.live && config.note);
      });
    }
  });
});

describe("getExportModes（画面に渡す設定概要）", () => {
  test("本番時もトークン・Webhook URL を含まない", async () => {
    await withEnv(
      { ...CLEAN_ENV, GITHUB_TOKEN: FAKE_GITHUB_TOKEN, GITHUB_REPO: "o/r", SLACK_WEBHOOK_URL: FAKE_SLACK_WEBHOOK },
      () => {
        const modes = getExportModes();
        assert.deepEqual(modes, {
          github: { live: true, repo: "o/r", note: null },
          slack: { live: true, note: null },
        });
        const serialized = JSON.stringify(modes);
        assert.ok(!serialized.includes(FAKE_GITHUB_TOKEN));
        assert.ok(!serialized.includes("hooks.slack.com"));
      },
    );
  });

  test("未設定時は両方ドライラン", async () => {
    await withEnv(CLEAN_ENV, () => {
      assert.deepEqual(getExportModes(), {
        github: { live: false, repo: null, note: null },
        slack: { live: false, note: null },
      });
    });
  });
});

describe("redactSecrets（トークン / URL マスキング）", () => {
  test("設定済みの GITHUB_TOKEN と SLACK_WEBHOOK_URL を伏せる", async () => {
    await withEnv({ ...CLEAN_ENV, GITHUB_TOKEN: FAKE_GITHUB_TOKEN, SLACK_WEBHOOK_URL: FAKE_SLACK_WEBHOOK }, () => {
      const out = redactSecrets(`auth=Bearer ${FAKE_GITHUB_TOKEN} url=${FAKE_SLACK_WEBHOOK} end`);
      assert.ok(!out.includes(FAKE_GITHUB_TOKEN));
      assert.ok(!out.includes("not-a-real-secret"));
      assert.match(out, /\[REDACTED\]/);
      assert.match(out, / end$/);
    });
  });

  test("未設定でも、トークン・Webhook URL らしき文字列は汎用パターンで伏せる", async () => {
    await withEnv(CLEAN_ENV, () => {
      const classic = "ghp_" + "a".repeat(36);
      const fine = "github_pat_" + "B".repeat(30);
      const out = redactSecrets(`t1=${classic} t2=${fine} hook=https://hooks.slack.com/services/x/y/z "quoted"`);
      assert.ok(!out.includes(classic));
      assert.ok(!out.includes(fine));
      assert.ok(!out.includes("/services/x/y/z"));
      assert.match(out, /https:\/\/hooks\.slack\.com\/\[REDACTED\]/);
      assert.match(out, /"quoted"$/);
    });
  });

  test("秘密情報を含まない文字列は変えない", async () => {
    await withEnv(CLEAN_ENV, () => {
      assert.equal(redactSecrets("GitHub 404: Not Found"), "GitHub 404: Not Found");
    });
  });
});

describe("ExportError / fromFetchError", () => {
  test("detail はマスク済み・500文字まで", async () => {
    await withEnv({ ...CLEAN_ENV, GITHUB_TOKEN: FAKE_GITHUB_TOKEN }, () => {
      const error = new ExportError("auth", `bad token ${FAKE_GITHUB_TOKEN} ${"x".repeat(1000)}`, 401);
      assert.equal(error.kind, "auth");
      assert.equal(error.httpStatus, 401);
      assert.ok(!error.detail.includes(FAKE_GITHUB_TOKEN));
      assert.ok(!error.message.includes(FAKE_GITHUB_TOKEN));
      assert.ok(error.detail.length <= 500);
    });
  });

  test("タイムアウト・ネットワーク・その他を分類する", () => {
    const timeout = new DOMException("The operation timed out.", "TimeoutError");
    assert.equal(fromFetchError(timeout).kind, "timeout");
    assert.equal(fromFetchError(new DOMException("aborted", "AbortError")).kind, "timeout");
    assert.equal(fromFetchError(new TypeError("fetch failed")).kind, "network");
    assert.equal(fromFetchError(new Error("boom")).kind, "unknown");
    const original = new ExportError("rate_limit", "x");
    assert.equal(fromFetchError(original), original);
  });
});
