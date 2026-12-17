/** Why an extraction failed. Drives the safe UI message; details go to logs only. */
export type ExtractionErrorKind =
  | "not_configured"
  | "auth"
  | "timeout"
  | "rate_limit"
  | "provider_error"
  | "bad_request"
  | "invalid_response"
  | "save_failed"
  | "unknown";

/** Messages safe to show in the UI and to store in documents.last_error. */
export const SAFE_ERROR_MESSAGES: Record<ExtractionErrorKind, string> = {
  not_configured: "AI抽出の設定（APIキー）がされていません。管理者に確認してください。",
  auth: "AI APIの認証に失敗しました。管理者にAPIキーの設定を確認してください。",
  timeout: "AIの応答がタイムアウトしました。時間をおいて再抽出してください。",
  rate_limit: "AI APIの利用上限（レート制限）に達しました。しばらく待ってから再抽出してください。",
  provider_error: "AI APIで一時的なエラーが発生しました。時間をおいて再抽出してください。",
  bad_request: "AI APIがリクエストを受け付けませんでした。本文の内容や長さを見直して再抽出してください。",
  invalid_response: "AIの応答が想定した形式ではありませんでした。再抽出してください。",
  save_failed: "抽出結果の保存に失敗しました。再抽出してください。",
  unknown: "AI抽出中に予期しないエラーが発生しました。再抽出してください。",
};
