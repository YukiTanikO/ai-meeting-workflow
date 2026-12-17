/**
 * DB integration tests for the SQL migrations (RLS, GRANTs and DB functions).
 *
 * Run with `npm run test:db`. Requires TEST_DATABASE_URL pointing to a
 * PostgreSQL server where the user may CREATE DATABASE, e.g. a disposable
 * local container:
 *
 *   docker run --rm -d -p 54329:5432 -e POSTGRES_PASSWORD=postgres postgres:17
 *   TEST_DATABASE_URL=postgres://postgres:postgres@localhost:54329/postgres npm run test:db
 *
 * Safety: the test creates a brand-new temporary database, applies the
 * migrations there and drops it afterwards. Existing databases are never
 * modified. When TEST_DATABASE_URL is unset the whole suite is skipped.
 * Never point it at a production database.
 */
import { after, before, describe, test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import pg from "pg";

const BASE_URL = process.env.TEST_DATABASE_URL;
const MIGRATIONS_DIR = path.join(process.cwd(), "supabase", "migrations");

const USER_A = "00000000-0000-4000-8000-00000000000a";
const USER_B = "00000000-0000-4000-8000-00000000000b";

/** Minimal stand-in for Supabase's auth schema and roles (only what the migrations use). */
const SUPABASE_STUB_SQL = `
do $$
begin
  if not exists (select 1 from pg_roles where rolname = 'anon') then create role anon nologin; end if;
  if not exists (select 1 from pg_roles where rolname = 'authenticated') then create role authenticated nologin; end if;
  if not exists (select 1 from pg_roles where rolname = 'service_role') then create role service_role nologin; end if;
end $$;
create schema auth;
create table auth.users (id uuid primary key);
create function auth.uid() returns uuid language sql stable as $$
  select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid
$$;
grant usage on schema public, auth to anon, authenticated, service_role;
grant execute on function auth.uid() to anon, authenticated, service_role;
`;

type Row = Record<string, unknown>;

describe("DB マイグレーション・DB 関数（統合テスト）", { skip: BASE_URL ? false : "TEST_DATABASE_URL が未設定のためスキップ" }, () => {
  let admin: pg.Client; // connected to the server's maintenance DB
  let db: pg.Client; // connected to the temporary test DB
  const dbName = `amw_test_${process.pid}_${Date.now()}`;

  /** Runs a query as the `authenticated` role with auth.uid() = user. */
  async function as(user: string | null, sql: string, params: unknown[] = []): Promise<Row[]> {
    await db.query("select set_config('request.jwt.claim.sub', $1, false)", [user ?? ""]);
    await db.query("set role authenticated");
    try {
      return (await db.query(sql, params)).rows;
    } finally {
      await db.query("reset role");
    }
  }

  /** Expects the query to fail with the given SQLSTATE. */
  async function rejectsWith(code: string, run: () => Promise<unknown>): Promise<void> {
    await assert.rejects(run, (error: { code?: string; message?: string }) => {
      assert.equal(error.code, code, `expected SQLSTATE ${code}, got ${error.code}: ${error.message}`);
      return true;
    });
  }

  async function createDocument(user: string): Promise<string> {
    const id = randomUUID();
    await as(user, "insert into public.documents (id, user_id, title, raw_text, content_hash) values ($1, $2, 't', 'body', 'h')", [id, user]);
    return id;
  }

  /** The route handler's atomic claim. Returns the claim token (updated_at, full precision). */
  async function claimExtraction(user: string, documentId: string): Promise<string | undefined> {
    const rows = await as(
      user,
      "update public.documents set extraction_status = 'processing' where id = $1 and extraction_status <> 'processing' returning updated_at::text as token",
      [documentId],
    );
    return rows[0]?.token as string | undefined;
  }

  const item = (title: string, key: string, extra: Row = {}) => ({
    item_type: "task",
    title,
    description: "d",
    assignee_hint: null,
    due_date_hint: null,
    priority: "medium",
    idempotency_key: key,
    ...extra,
  });

  /**
   * idempotency_key is unique across the table (the app derives it from the
   * document id), so test keys are namespaced per document: "<doc>:<key>".
   */
  function applyResult(user: string, documentId: string, token: string, items: Row[]) {
    const namespaced = items.map((i) => ({ ...i, idempotency_key: `${documentId}:${i.idempotency_key}` }));
    return as(user, "select public.apply_extraction_result($1, $2, $3::jsonb, $4::jsonb) as inserted", [
      documentId,
      token,
      JSON.stringify(namespaced),
      JSON.stringify({ summary: "要約" }),
    ]);
  }

  async function extract(user: string, documentId: string, items: Row[]): Promise<number> {
    const token = await claimExtraction(user, documentId);
    assert.ok(token, "claim failed");
    return (await applyResult(user, documentId, token, items))[0].inserted as number;
  }

  async function task(documentId: string, key: string): Promise<{ id: string; token: string; review_status: string; export_status: string }> {
    const { rows } = await db.query(
      "select id, updated_at::text as token, review_status, export_status from public.extracted_tasks where document_id = $1 and idempotency_key = $2",
      [documentId, `${documentId}:${key}`],
    );
    return rows[0];
  }

  before(async () => {
    admin = new pg.Client({ connectionString: BASE_URL });
    await admin.connect();
    await admin.query(`create database ${dbName}`);
    const url = new URL(BASE_URL!);
    url.pathname = `/${dbName}`;
    db = new pg.Client({ connectionString: url.toString() });
    await db.connect();
    await db.query("set client_min_messages = warning");
    await db.query(SUPABASE_STUB_SQL);
    for (const file of readdirSync(MIGRATIONS_DIR).filter((f) => f.endsWith(".sql")).sort()) {
      await db.query(readFileSync(path.join(MIGRATIONS_DIR, file), "utf8"));
    }
    await db.query("insert into auth.users (id) values ($1), ($2)", [USER_A, USER_B]);
  });

  after(async () => {
    await db?.end();
    if (admin) {
      await admin.query(`drop database if exists ${dbName} with (force)`);
      await admin.end();
    }
  });

  describe("RLS と GRANT", () => {
    test("他人の議事録は見えず、更新・削除もできない", async () => {
      const doc = await createDocument(USER_A);
      assert.equal((await as(USER_B, "select id from public.documents where id = $1", [doc])).length, 0);
      assert.equal((await as(USER_B, "update public.documents set title = 'x' where id = $1 returning id", [doc])).length, 0);
      assert.equal((await as(USER_B, "delete from public.documents where id = $1 returning id", [doc])).length, 0);
      assert.equal((await as(USER_A, "select id from public.documents where id = $1", [doc])).length, 1);
    });

    test("他人の user_id では作成できない", async () => {
      await rejectsWith("42501", () =>
        as(USER_B, "insert into public.documents (user_id, title, raw_text, content_hash) values ($1, 't', 'b', 'h')", [USER_A]),
      );
    });

    test("anon にはテーブル権限がない / audit_logs は利用者が更新・削除できない", async () => {
      const { rows } = await db.query(`
        select has_table_privilege('anon', 'public.documents', 'select') as anon_select,
               has_table_privilege('authenticated', 'public.audit_logs', 'insert') as auth_insert_log,
               has_table_privilege('authenticated', 'public.audit_logs', 'update') as auth_update_log,
               has_table_privilege('authenticated', 'public.audit_logs', 'delete') as auth_delete_log`);
      assert.deepEqual(rows[0], { anon_select: false, auth_insert_log: true, auth_update_log: false, auth_delete_log: false });
    });
  });

  describe("apply_extraction_result（抽出結果の保存）", () => {
    test("保存・重複キー無視・ステータス更新・監査ログを 1 トランザクションで行う", async () => {
      const doc = await createDocument(USER_A);
      assert.equal(await extract(USER_A, doc, [item("a", "k1"), item("b", "k2"), item("a dup", "k1")]), 2);
      const [state] = await as(USER_A, "select extraction_status, last_error, processed_at is not null as processed from public.documents where id = $1", [doc]);
      assert.deepEqual(state, { extraction_status: "completed", last_error: null, processed: true });
      const logs = await as(USER_A, "select action, metadata->>'summary' as summary from public.audit_logs where document_id = $1", [doc]);
      assert.deepEqual(logs, [{ action: "extraction_succeeded", summary: "要約" }]);
    });

    test("再抽出では未レビュー・未編集の項目だけ置き換え、承認・却下・編集済みは残す", async () => {
      const doc = await createDocument(USER_A);
      await extract(USER_A, doc, [item("approve", "k1"), item("reject", "k2"), item("edit", "k3"), item("untouched", "k4")]);
      const [t1, t2, t3] = [await task(doc, "k1"), await task(doc, "k2"), await task(doc, "k3")];
      await as(USER_A, "select public.set_task_review_status($1, 'approved', $2)", [t1.id, t1.token]);
      await as(USER_A, "select public.set_task_review_status($1, 'rejected', $2)", [t2.id, t2.token]);
      await as(USER_A, "select public.update_extracted_task($1, '{\"title\":\"edited\"}'::jsonb, $2)", [t3.id, t3.token]);

      await extract(USER_A, doc, [item("approve", "k1"), item("reject", "k2"), item("new", "k5")]);
      const rows = await as(USER_A, "select split_part(idempotency_key, ':', 2) as k, review_status as s from public.extracted_tasks where document_id = $1 order by 1", [doc]);
      assert.deepEqual(rows, [
        { k: "k1", s: "approved" },
        { k: "k2", s: "rejected" }, // 却下した項目は復活しない
        { k: "k3", s: "pending_review" }, // 編集済みは残る
        { k: "k5", s: "pending_review" }, // k4（未編集の未レビュー）は置き換えられた
      ]);
    });

    test("処理中の二重クレーム・古いクレーム・他人・不正な値を拒否する", async () => {
      const doc = await createDocument(USER_A);
      const first = await claimExtraction(USER_A, doc);
      assert.ok(first);
      assert.equal(await claimExtraction(USER_A, doc), undefined); // 処理中は 2つ目のクレームが取れない
      await rejectsWith("P0001", () => applyResult(USER_B, doc, first, [item("evil", "x")]));
      await rejectsWith("23514", () => applyResult(USER_A, doc, first, [item("bad", "k", { item_type: "note" })]));
      await applyResult(USER_A, doc, first, [item("ok", "k1")]);
      await rejectsWith("P0001", () => applyResult(USER_A, doc, first, [item("late", "k9")])); // 完了後の古いトークン
      await rejectsWith("42501", () => as(null, "select public.apply_extraction_result($1, now(), '[]'::jsonb)", [doc]));
    });
  });

  describe("set_task_review_status / update_extracted_task（レビュー）", () => {
    test("承認・編集で監査ログ（差分付き）を残す", async () => {
      const doc = await createDocument(USER_A);
      await extract(USER_A, doc, [item("before", "k1")]);
      let t = await task(doc, "k1");
      await as(USER_A, "select public.update_extracted_task($1, $2::jsonb, $3)", [
        t.id,
        JSON.stringify({ title: " after ", priority: "high", assignee_hint: " 鈴木 ", due_date_hint: "" }),
        t.token,
      ]);
      t = await task(doc, "k1");
      await as(USER_A, "select public.set_task_review_status($1, 'approved', $2)", [t.id, t.token]);
      const logs = await as(
        USER_A,
        "select action, metadata->'changes'->'title' as title_change from public.audit_logs where task_id = $1 order by created_at",
        [t.id],
      );
      assert.deepEqual(logs.map((l) => l.action), ["task_edited", "task_approved"]);
      assert.deepEqual(logs[0].title_change, { from: "before", to: "after" });
      const [row] = await as(USER_A, "select title, priority, assignee_hint, due_date_hint from public.extracted_tasks where id = $1", [t.id]);
      assert.deepEqual(row, { title: "after", priority: "high", assignee_hint: "鈴木", due_date_hint: null });
    });

    test("楽観的排他制御: 古い updated_at の更新は 40001", async () => {
      const doc = await createDocument(USER_A);
      await extract(USER_A, doc, [item("x", "k1")]);
      const stale = await task(doc, "k1");
      await as(USER_A, "select public.set_task_review_status($1, 'approved', $2)", [stale.id, stale.token]);
      await rejectsWith("40001", () => as(USER_A, "select public.update_extracted_task($1, '{\"title\":\"y\"}'::jsonb, $2)", [stale.id, stale.token]));
    });

    test("不正な入力は 22023、他人の項目は P0002（存在を区別しない）", async () => {
      const doc = await createDocument(USER_A);
      await extract(USER_A, doc, [item("x", "k1")]);
      const t = await task(doc, "k1");
      await rejectsWith("22023", () => as(USER_A, "select public.set_task_review_status($1, 'done')", [t.id]));
      await rejectsWith("22023", () => as(USER_A, "select public.update_extracted_task($1, '{\"title\":\"  \"}'::jsonb)", [t.id]));
      await rejectsWith("P0002", () => as(USER_B, "select public.set_task_review_status($1, 'approved')", [t.id]));
      await rejectsWith("P0002", () => as(USER_B, "select public.update_extracted_task($1, '{\"title\":\"pwn\"}'::jsonb)", [t.id]));
      await rejectsWith("P0002", () => as(USER_A, "select public.set_task_review_status($1, 'approved')", [randomUUID()]));
    });
  });

  describe("claim_task_export / finish_task_export（起票ロック）", () => {
    async function approvedTask(): Promise<{ doc: string; id: string }> {
      const doc = await createDocument(USER_A);
      await extract(USER_A, doc, [item("export me", "k1"), item("pending", "k2")]);
      const t = await task(doc, "k1");
      await as(USER_A, "select public.set_task_review_status($1, 'approved', $2)", [t.id, t.token]);
      return { doc, id: t.id };
    }
    const claim = async (user: string, id: string) =>
      (await as(user, "select public.claim_task_export($1) as r", [id]))[0].r as { claimed_at: string; previous_status: string };
    const finish = (id: string, claimedAt: string, outcome: string, extId: string | null = null, url: string | null = null, error: string | null = null) =>
      as(USER_A, "select public.finish_task_export($1, $2, $3, $4, $5, $6, '{\"repo\":\"o/r\"}'::jsonb) as r", [id, claimedAt, outcome, extId, url, error]);

    test("承認済みだけクレームでき、同時クレームは 55P03、他人は P0002", async () => {
      const { doc, id } = await approvedTask();
      const pending = await task(doc, "k2");
      await rejectsWith("P0004", () => claim(USER_A, pending.id));
      await rejectsWith("P0002", () => claim(USER_B, id));
      await claim(USER_A, id);
      await rejectsWith("55P03", () => claim(USER_A, id));
      await rejectsWith("P0003", () => as(USER_A, "select public.update_extracted_task($1, '{\"title\":\"x\"}'::jsonb)", [id]));
      await rejectsWith("P0003", () => as(USER_A, "select public.set_task_review_status($1, 'pending_review')", [id]));
    });

    test("ドライランは未起票に戻し、本番成功で exported になり以後はロックされる", async () => {
      const { doc, id } = await approvedTask();
      const c1 = await claim(USER_A, id);
      await finish(id, c1.claimed_at, "dry_run");
      assert.equal((await task(doc, "k1")).export_status, "not_exported");
      await rejectsWith("P0001", () => finish(id, c1.claimed_at, "exported", "12", "https://github.com/o/r/issues/12"));

      const c2 = await claim(USER_A, id);
      await rejectsWith("22023", () => finish(id, c2.claimed_at, "exported")); // URL なしの成功は不可
      await finish(id, c2.claimed_at, "exported", "12", "https://github.com/o/r/issues/12");
      const [row] = await as(USER_A, "select export_status, external_provider, external_id, external_ref_url, exported_at is not null as at from public.extracted_tasks where id = $1", [id]);
      assert.deepEqual(row, { export_status: "exported", external_provider: "github", external_id: "12", external_ref_url: "https://github.com/o/r/issues/12", at: true });

      await rejectsWith("P0003", () => claim(USER_A, id)); // 再起票不可
      await rejectsWith("P0003", () => as(USER_A, "select public.update_extracted_task($1, '{\"title\":\"x\"}'::jsonb)", [id]));
      await rejectsWith("P0003", () => as(USER_A, "select public.set_task_review_status($1, 'rejected')", [id]));

      const logs = await as(USER_A, "select action, metadata->>'dry_run' as dry, metadata->>'external_id' as ext from public.audit_logs where task_id = $1 and action like 'export_%' order by created_at", [id]);
      assert.deepEqual(logs, [
        { action: "export_succeeded", dry: "true", ext: null },
        { action: "export_succeeded", dry: "false", ext: "12" },
      ]);
    });

    test("失敗は export_failed + 安全なメッセージ。再試行時は previous_status=export_failed、停止した処理は 5分後に再取得できる", async () => {
      const { id } = await approvedTask();
      const c1 = await claim(USER_A, id);
      await finish(id, c1.claimed_at, "failed", null, null, "GitHub の認証に失敗しました。");
      const [row] = await as(USER_A, "select export_status, export_error from public.extracted_tasks where id = $1", [id]);
      assert.deepEqual(row, { export_status: "export_failed", export_error: "GitHub の認証に失敗しました。" });

      const c2 = await claim(USER_A, id);
      assert.equal(c2.previous_status, "export_failed");
      await rejectsWith("55P03", () => claim(USER_A, id));
      await db.query("alter table public.extracted_tasks disable trigger user");
      await db.query("update public.extracted_tasks set updated_at = now() - interval '10 minutes' where id = $1", [id]);
      await db.query("alter table public.extracted_tasks enable trigger user");
      const c3 = await claim(USER_A, id);
      assert.equal(c3.previous_status, "exporting");
    });
  });
});
