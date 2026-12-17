/**
 * Shared (client-safe) types for external export. No secrets live here.
 */
export type ExportProvider = "github" | "slack";

/** Unified result returned by every adapter. */
export type ExportResult<Preview = unknown> = {
  provider: ExportProvider;
  externalId: string | null;
  externalUrl: string | null;
  dryRun: boolean;
  previewPayload: Preview;
};

/** Common adapter contract: build a payload, then send it (or dry-run). */
export interface TicketAdapter<Input, Preview> {
  readonly provider: ExportProvider;
  /** true when credentials are configured and requests will really be sent. */
  isLive(): boolean;
  send(input: Input): Promise<ExportResult<Preview>>;
}

export type GitHubIssuePayload = {
  title: string;
  body: string;
  labels: string[];
};

export type GitHubIssuePreview = GitHubIssuePayload & {
  /** "owner/repo" when configured, null in dry-run without a repo. */
  repo: string | null;
  labelsDropped?: boolean;
  reusedExisting?: boolean;
};

export type SlackMessagePayload = {
  text: string;
  blocks: Record<string, unknown>[];
};

/** What the UI needs to know about configuration (never the secrets). */
export type ExportModes = {
  github: { live: boolean; repo: string | null; note: string | null };
  slack: { live: boolean; note: string | null };
};

export type ExportErrorKind =
  | "auth"
  | "not_found"
  | "rate_limit"
  | "validation"
  | "timeout"
  | "network"
  | "provider_error"
  | "not_eligible"
  | "in_progress"
  | "already_exported"
  | "save_failed"
  | "unknown";

/** Safe messages for UI, export_error and audit summaries. */
export const SAFE_EXPORT_ERROR_MESSAGES: Record<ExportErrorKind, string> = {
  auth: "外部サービスの認証または権限の確認に失敗しました。トークン（Webhook URL）の設定と権限を確認してください。",
  not_found: "起票先が見つかりません。リポジトリ名（Webhook URL）とアクセス権を確認してください。",
  rate_limit: "外部サービスの利用上限（レート制限）に達しました。しばらく待ってから再度お試しください。",
  validation: "外部サービスが内容を受け付けませんでした。項目の内容を確認してください。",
  timeout: "外部サービスの応答がタイムアウトしました。時間をおいて再度お試しください。",
  network: "外部サービスに接続できませんでした。時間をおいて再度お試しください。",
  provider_error: "外部サービスで一時的なエラーが発生しました。時間をおいて再度お試しください。",
  not_eligible: "承認済みの項目だけ起票できます。",
  in_progress: "この項目はすでに起票処理中です。",
  already_exported: "この項目はすでに起票済みです。",
  save_failed: "起票結果の保存に失敗しました。ページを再読み込みして状態を確認してください。",
  unknown: "起票中に予期しないエラーが発生しました。時間をおいて再度お試しください。",
};
