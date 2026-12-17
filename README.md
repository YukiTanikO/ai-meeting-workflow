# AI議事録ワークフロー

議事録やメモのテキストから、AI が **アクションタスク** と **懸念点・リスク** を構造化して抽出し、人間がレビュー（承認・却下・編集）したうえで **GitHub Issues** への起票や **Slack** への共有まで行う、Human-in-the-Loop 型の業務ワークフローアプリです。

詳細な仕様は [SPEC.md](./SPEC.md) を参照してください。

---

## 主な機能

| 機能 | 内容 |
| --- | --- |
| 認証 | Supabase Auth（メールアドレス + パスワード）。未ログイン時は `/login` へリダイレクト、API は 401 |
| 議事録管理 | 作成・一覧・詳細・削除。タイトル 200 文字 / 本文 50,000 文字まで。本文の SHA-256（`content_hash`）を保存 |
| AI抽出 | 「AI抽出を実行」でバックグラウンド処理（202 Accepted → 画面が自動更新）。タスク / 懸念点・リスク、担当・期限のヒント、優先度、全体要約を抽出 |
| レビュー | 項目ごとに **承認 / 却下 / 編集**（種別・タイトル・説明・優先度・担当・期限）/ **レビュー待ちに戻す** |
| 再抽出保護 | 再抽出で置き換わるのは「未レビュー・未編集・未起票」の項目だけ。承認・却下・編集済みの項目は上書きしない。重複はタイトルの一致を基準に抑止する（AI の表現が大きく変わった場合は、新規候補として再登場する可能性あり） |
| Markdown 出力 | 承認済み項目を Markdown でコピー / `.md` ダウンロード（GitHub・Slack・Notion などに貼り付け可能） |
| GitHub Issue 起票（主軸） | 承認済み項目を 1項目 = 1 Issue として個別 / 一括起票。種別・優先度ラベル付き。起票済み項目は編集・再起票不可 |
| Slack 通知（補助） | 承認済み項目を Incoming Webhook で共有（項目単位 / まとめ通知） |
| ドライラン | 外部連携が未設定なら外部には送信せず、送信予定の内容をプレビュー表示・記録 |
| 監査ログ | 抽出・承認・却下・編集・起票・通知の成否を `audit_logs` に記録し、詳細画面に履歴表示 |

### 処理の流れ

```
議事録を作成 ─▶ AI抽出（非同期） ─▶ 人間がレビュー ─▶ 承認済み項目を出力・起票
                idle → processing        承認 / 却下 / 編集        Markdown
                → completed | failed     レビュー待ちに戻す         GitHub Issue（主軸）
                （失敗時は再抽出可能）                              Slack 通知（補助）
```

---

## 技術スタック

| 分類 | 採用技術 |
| --- | --- |
| フレームワーク | Next.js 16（App Router / Server Actions / Route Handlers / `proxy.ts` / Cache Components）、React 19、TypeScript（strict） |
| UI | Tailwind CSS 4 |
| DB・認証 | Supabase（PostgreSQL、Auth、Row Level Security、PL/pgSQL の DB 関数）、`@supabase/ssr` |
| AI | Gemini API（`@google/genai`、Interactions API の構造化出力）。`LLM_PROVIDER=openai` で OpenAI Responses API（`openai`）にも切り替え可能 |
| 検証 | Zod（LLM 応答・フォーム入力・Server Action の引数） |
| テスト | `node:test`（Node.js 標準）+ tsx、DB 統合テストは `pg` |
| 外部連携 | GitHub REST API（`POST /repos/{owner}/{repo}/issues`）、Slack Incoming Webhook（いずれも `fetch` で直接呼び出し） |
| ホスティング（想定） | Vercel |

### ディレクトリ構成

```
src/
├── proxy.ts                          # セッション更新・未ログイン時のリダイレクト / 401
├── app/
│   ├── login/                        # ログイン・新規登録（Server Actions）
│   ├── auth/confirm/route.ts         # 確認メールのリンク先
│   ├── documents/                    # 一覧・作成・削除
│   │   └── [id]/                     # 詳細・抽出パネル・レビュー / 起票の Server Actions
│   └── api/documents/[id]/extract/   # AI抽出の開始（POST、202 / 401 / 404 / 409 / 503）
├── components/                       # 項目カード、起票コントロール、監査ログ表示など
├── lib/
│   ├── supabase/                     # ブラウザ用 / サーバー用 / proxy 用クライアント
│   ├── extraction/                   # プロンプト、LLM 呼び出し、スキーマ、バックグラウンド実行
│   ├── export/                       # 起票基盤（TicketAdapter、GitHub / Slack アダプタ、設定、マスキング）
│   └── tasks/                        # 編集の検証、Markdown 生成
└── types/database.ts                 # DB の型定義（テーブル・DB 関数）
supabase/migrations/                  # SQL マイグレーション（適用順はファイル名順）
tests/
├── unit/                             # 単体テスト（npm test）
└── db/                               # DB 統合テスト（npm run test:db）
```

---

## セットアップ

### 前提

- Node.js 22.13 以上（npm 同梱）
- Supabase プロジェクト（無料プランで可）
- Gemini API キー（AI抽出を使う場合。OpenAI でも可）
- 任意: GitHub の Fine-grained PAT / Slack Incoming Webhook（未設定ならドライラン）

> プロジェクトは iCloud Drive など**クラウド同期されたフォルダ（デスクトップ・書類など）の外**に置くことを推奨します。ビルド中に生成ファイルの重複コピー（`… 2.json` など）が作られ、型チェックが失敗することがあります。

### 1. 依存関係のインストール

```bash
npm install
```

### 2. 環境変数の用意

```bash
cp .env.example .env.local
```

`.env.local` を編集し、少なくとも次を設定します（詳細は `.env.example` のコメント参照）。

| 変数 | 必須 | 説明 |
| --- | --- | --- |
| `NEXT_PUBLIC_SUPABASE_URL` | ✅ | Supabase の Project URL |
| `NEXT_PUBLIC_SUPABASE_ANON_KEY` | ✅ | anon key または publishable key（公開前提のキー） |
| `LLM_PROVIDER` | | `gemini`（既定）または `openai` |
| `GEMINI_API_KEY` / `OPENAI_API_KEY` | AI抽出に必要 | 選んだプロバイダーのキーのみ |
| `GEMINI_MODEL` / `OPENAI_MODEL` / `LLM_TIMEOUT_MS` | | 任意の上書き（既定: `gemini-3.5-flash-lite` / `gpt-5.4-mini` / 60000ms） |
| `GITHUB_TOKEN` / `GITHUB_REPO` | | GitHub 起票。両方そろったときだけ本番送信 |
| `SLACK_WEBHOOK_URL` | | Slack 通知。`https://hooks.slack.com/` のみ有効 |

`SUPABASE_SERVICE_ROLE_KEY` は**不要**です（後述のとおり RLS をバイパスする権限は使いません）。

### 3. データベースのマイグレーション

[DB マイグレーション](#db-マイグレーション) の手順で、5つの SQL を順番に適用します。

### 4. Supabase Auth の設定

Supabase ダッシュボード > Authentication で、次のどちらかを設定します。

- **確認メールを使う場合:** URL Configuration の Redirect URLs に `http://localhost:3000/auth/confirm`（本番は `https://<your-domain>/auth/confirm`）を追加
- **確認メールを使わない場合:** Sign In / Providers > Email の「Confirm email」をオフ（登録後すぐにログイン状態になる）

### 5. 起動

```bash
npm run dev
```

http://localhost:3000 を開き、新規登録 → 議事録を作成 → 「AI抽出を実行」の順に試せます。

### 検証コマンド

```bash
npm test             # 単体テスト（外部通信・秘密情報なしで実行できる）
npm run typecheck    # 型チェック（tsc --noEmit）
npm run lint         # ESLint
npm run build        # 本番ビルド
npm run test:db      # DB 統合テスト（任意。TEST_DATABASE_URL が必要。未設定ならスキップ）
```

> clone 直後に型チェックを実行する場合は、先に `npx next typegen`（または `npm run build`）で Next.js の型定義を生成してください。

詳細は [テスト](#テスト) を参照してください。

---

## テスト

テストは Node.js 標準のテストランナー（`node:test`）で書かれており、TypeScript とパスエイリアス（`@/`）の解決に [tsx](https://tsx.is/) を使っています。

### 単体テスト（`npm test`）

本物の Supabase / Gemini / OpenAI / GitHub / Slack には一切接続しません。外部 API は `fetch` のモックで置き換え、環境変数はテストごとに一時的に設定・復元します（ダミー値のみ）。`.env.local` も読み込まないため、誰でもローカルや CI ですぐに実行できます。

| ファイル | 主な検証内容 |
| --- | --- |
| `tests/unit/export-format.test.ts` | GitHub Issue のタイトル・本文・ラベル組み立て、隠しマーカー、`@メンション` 無効化、表のエスケープ、Slack Block Kit の組み立てと mrkdwn エスケープ（`<!channel>` 等）、件数・文字数の上限 |
| `tests/unit/export-config.test.ts` | GitHub / Slack 設定のパースとドライラン判定、不正なリポジトリ名・Webhook URL の拒否、画面用の設定概要に秘密情報を含めないこと、トークン / Webhook URL のマスキング、通信エラーの分類 |
| `tests/unit/export-adapters.test.ts` | アダプタの送信内容（URL・ヘッダー・ペイロード）、ドライラン時に送信しないこと、ラベル 422 時のラベルなし再試行、既存 Issue 検索による二重起票防止、HTTP エラーの分類とエラー詳細のマスキング |
| `tests/unit/markdown.test.ts` | 承認済み Markdown の整形（並び順・セクション・チェックボックス）、Markdown 記法と HTML タグのエスケープ |
| `tests/unit/extraction.test.ts` | LLM 応答のスキーマ検証とサニタイズ、プロンプトインジェクション対策（タグの無効化）、冪等キー、停止判定、LLM 設定の読み込み、OpenAI 呼び出し（モック）のリクエスト内容とエラー分類 |
| `tests/unit/validation.test.ts` | 項目編集フォームの検証と日本語エラーメッセージ、ログイン後リダイレクト先の検証 |

### DB 統合テスト（`npm run test:db`）

`supabase/migrations/` の SQL を実際の PostgreSQL に適用し、RLS・GRANT・DB 関数（抽出結果の保存と再抽出保護、レビューと楽観的排他制御、起票ロックと結果確定、監査ログ）を検証します。

- `TEST_DATABASE_URL` が**未設定なら明示的にスキップ**します（`npm test` には含まれません）
- 接続先に**一時データベースを新規作成**してマイグレーションを適用し、終了時に削除します。既存のデータベースは変更しません
- Supabase の `auth` スキーマとロール（`anon` / `authenticated` / `service_role`）は最小限のスタブを作成します（ロールが無い場合のみ作成）
- 接続ユーザーには `CREATE DATABASE` 権限が必要です。**本番のデータベースには絶対に向けないでください**

使い捨ての PostgreSQL コンテナで実行する例:

```bash
docker run --rm -d --name amw-test-db -p 54329:5432 -e POSTGRES_PASSWORD=postgres postgres:17
TEST_DATABASE_URL=postgres://postgres:postgres@localhost:54329/postgres npm run test:db
docker stop amw-test-db
```

---

## DB マイグレーション

`supabase/migrations/` の SQL を**ファイル名の順番どおり**に適用してください。後のファイルは前のファイルのテーブル・関数に依存しています。

| 順 | ファイル | 内容 |
| --- | --- | --- |
| 1 | `20261211000000_init_schema.sql` | `documents` / `extracted_tasks` / `audit_logs` テーブル、CHECK 制約、インデックス、`updated_at` 自動更新トリガー、RLS 有効化と所有者ポリシー |
| 2 | `20261211010000_grant_table_privileges.sql` | `authenticated` / `service_role` へのテーブル権限（GRANT）。`anon` は権限なし、`audit_logs` は利用者に SELECT / INSERT のみ |
| 3 | `20261211020000_apply_extraction_result.sql` | DB 関数 `apply_extraction_result`：抽出結果の保存・未レビュー項目の置換・ステータス更新・監査ログを 1 トランザクションで実行 |
| 4 | `20261211030000_task_review_functions.sql` | DB 関数 `set_task_review_status` / `update_extracted_task`：承認・却下・レビュー待ち戻し・編集と監査ログ記録（楽観的排他制御付き） |
| 5 | `20261211040000_task_export.sql` | `extracted_tasks.external_provider` / `external_id` 列の追加、DB 関数 `claim_task_export` / `finish_task_export`（起票ロックと結果確定）、`set_task_review_status` の再定義（起票済みのレビュー変更を禁止） |

### 方法 A: Supabase SQL Editor（手動）

1. Supabase ダッシュボード > **SQL Editor** > New query
2. 1 番目のファイルの中身を貼り付けて **Run**（「Success. No rows returned」と出れば成功）
3. 2〜5 番目も同じ手順で、**必ずこの順番で**実行

macOS ならファイルの中身をクリップボードにコピーできます。

```bash
pbcopy < supabase/migrations/20261211000000_init_schema.sql
```

> マイグレーションの再実行について: 3〜5 の関数定義は `create or replace` のため再実行できますが、1 番目はテーブルを作成するため、2 回目は「already exists」エラーになります。

### 方法 B: Supabase CLI

```bash
supabase link --project-ref <your-project-ref>
supabase db push
```

---

## ドライランと本番送信の切り替え

外部連携（GitHub / Slack）は、**環境変数が未設定（またはコメントアウト）なら自動的にドライラン**になります。

| モード | 条件 | 動作 |
| --- | --- | --- |
| ドライラン（既定） | `GITHUB_TOKEN` / `GITHUB_REPO` / `SLACK_WEBHOOK_URL` が未設定、または形式が不正 | 外部 API に**一切送信しない**。送信予定の Issue（タイトル・本文・ラベル）/ Slack メッセージを画面にプレビュー表示し、`audit_logs` に記録。項目は「未起票」のまま残るため、後から本番起票も可能 |
| 本番送信（GitHub） | `GITHUB_TOKEN` と `GITHUB_REPO`（`owner/repo`）の**両方**が設定済み | Issue を作成し、Issue 番号・URL・起票日時を保存。以後その項目は編集・レビュー変更・再起票できない |
| 本番送信（Slack） | `SLACK_WEBHOOK_URL` が `https://hooks.slack.com/` で始まる | Incoming Webhook に通知（項目の状態は変えず、記録のみ） |

詳細画面の「外部ツールへの起票・通知」欄に、現在のモード（例: `GitHub Issues: owner/repo に起票` / `未設定（ドライラン）`）が表示されます。

### 本番送信を試す手順

1. **テスト用**の GitHub リポジトリと Slack チャンネルを用意する（本番用リポジトリで試さない）
2. GitHub で Fine-grained personal access token を発行する
   - Repository access: **テスト用リポジトリのみ**
   - Permissions: **Issues → Read and write**（ラベルを付けるには、リポジトリへの書き込み権限が必要）
3. Slack で Incoming Webhook を作成し、テスト用チャンネルを選ぶ
4. `.env.local` に設定する（値はエディタで直接書き込み、チャットなどに貼らない）
   ```env
   GITHUB_TOKEN=github_pat_...
   GITHUB_REPO=your-org/your-test-repo
   SLACK_WEBHOOK_URL=https://hooks.slack.com/services/...
   ```
5. 開発サーバーを再起動する（環境変数はサーバー起動時に読み込まれます）
6. まず承認済み項目を **1件だけ**「GitHub に起票」し、Issue の内容・ラベルを確認してから一括起票を使う

### 検証後はドライランに戻す（推奨）

誤送信を防ぐため、検証が終わったら `.env.local` の該当行をコメントアウトし、開発サーバーを再起動してください。

```env
# GITHUB_TOKEN=github_pat_...
# GITHUB_REPO=your-org/your-test-repo
# SLACK_WEBHOOK_URL=https://hooks.slack.com/services/...
```

---

## セキュリティ・堅牢性の設計

### アクセス制御（多層防御）

ユーザーのデータへのアクセスは、次の 4 層すべてで本人に限定しています。

1. **`proxy.ts`**：未ログインのページアクセスは `/login` へ、`/api/*` は 401 を返す
2. **Server Actions / Route Handler**：処理の先頭で `getClaims()`（JWT を検証）によりユーザーを確認し、引数を Zod で検証。クエリでも `user_id` で絞り込む
3. **DB 関数**：`auth.uid()` と行の所有者を照合（`SECURITY INVOKER` のため RLS も適用されたまま）
4. **RLS + GRANT**：全テーブルで RLS を有効化し、自分の行のみ操作可能。`anon` にはテーブル権限なし。`audit_logs` は利用者に UPDATE / DELETE 権限がなく、改ざんできない

- 存在しない ID と他人のデータは、どちらも同じ 404 を返す（他人のデータの存在を推測させない）
- `service_role` キーは使用しない（RLS をバイパスする経路を作らない）
- ログイン後のリダイレクト先（`?next=`）は同一オリジンの相対パスのみ許可（オープンリダイレクト対策）

### 二重実行・二重起票の防止と冪等性

| 対象 | 仕組み |
| --- | --- |
| AI抽出 | 「処理中でなければ `processing` にする」を 1 回の条件付き UPDATE で行い、同時実行は 409 で拒否。5 分以上止まった処理は再取得可能。古い実行の結果は `updated_at` のトークン照合で拒否 |
| 抽出項目の重複 | `idempotency_key = SHA-256(document_id : content_hash : 種別 : 正規化タイトル)` の UNIQUE 制約 + `ON CONFLICT DO NOTHING` |
| 再抽出保護 | 置き換え対象は「未レビュー・未編集（`updated_at = created_at`）・未起票」のみ。承認・却下・編集済みは残り、同じタイトルの項目は `idempotency_key` で再追加を抑止する（表現が大きく変わった場合は、却下済みと同じ内容でも新規候補として再登場する可能性あり） |
| レビュー操作 | 表示時の `updated_at` を渡す楽観的排他制御。別タブで先に更新されていれば競合として拒否 |
| GitHub 起票 | `claim_task_export` で行ロックして `exporting` にし（同時クリックは 1 つだけ成功）、送信後に `finish_task_export` で結果と監査ログを 1 トランザクションで確定 |
| 再試行時の重複 Issue | Issue 本文に `<!-- ai-meeting-workflow:{idempotency_key} -->` を埋め込み、前回失敗・処理停止後の再試行では既存 Issue を検索してから作成 |
| 起票済みの保護 | `exported` の項目は編集・レビュー変更・再起票を DB 関数側で拒否 |

### AI抽出の安全性

- 議事録本文は信頼できない入力として扱い、システム指示とは別メッセージで `<meeting_notes>` タグに入れて渡す。本文中の同名タグは無効化（プロンプトインジェクション対策）
- 構造化出力（JSON Schema）で形式を強制し、さらに Zod で型・値・文字数・件数を検証
- タイムアウト（既定 60 秒）、失敗の種類（タイムアウト / 429 / 5xx / 認証 / 応答形式不正 など）ごとに分類
- 担当・期限は本文に明記されたものだけを抽出し、捏造しないよう指示
- API リクエストで応答の保存オプションを無効化している（`store: false`）。ただし、不正利用の監視などを目的とした事業者側のログ保持やデータの取り扱いは、各社の規約・契約プランに従う

### 秘密情報の管理とエラーの扱い

- API キー・トークン・Webhook URL は `NEXT_PUBLIC_` を付けず、サーバー側（`server-only` モジュール）でのみ読み込む。画面には設定の有無と起票先リポジトリ名だけを渡す
- 外部送信（GitHub / Slack）のエラー詳細は、トークン・Webhook URL をマスクしてから（`redactSecrets`）サーバーログと `audit_logs.metadata` に保存
- 画面と `last_error` / `export_error` には、日本語の定型メッセージだけを表示
- Slack 通知では `<!channel>` などのメンション記法を、GitHub Issue 本文では `@メンション` を無効化し、意図しない通知を防ぐ
- Slack の Webhook は `https://hooks.slack.com/` 以外への送信を拒否

### 監査ログ（`audit_logs`）

| action | 記録されるタイミング |
| --- | --- |
| `extraction_started` / `extraction_succeeded` / `extraction_failed` | AI抽出の開始・成功（要約、件数、所要時間）・失敗（エラー種別） |
| `task_approved` / `task_rejected` / `task_edited` | 承認・却下・編集（変更前後の差分）・レビュー待ちへの戻し |
| `export_succeeded` / `export_failed` | GitHub 起票・Slack 通知の成功・失敗・ドライラン（`metadata.provider` / `metadata.dry_run` で区別） |

項目の更新と監査ログの記録は同じトランザクションで行うため、操作だけが成功してログが残らない状態にはなりません。

---

## デプロイ（Vercel）時の注意

- Vercel の Environment Variables に `.env.local` と同じキーを設定する（`NEXT_PUBLIC_` 以外はサーバー専用）
- AI抽出の Route Handler は `maxDuration = 120`（秒）。LLM のタイムアウトはこれより短く設定される
- Supabase Auth の Redirect URLs に本番ドメインの `/auth/confirm` を追加する
