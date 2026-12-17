/** Input limits for documents (SPEC 6.2: empty / extremely long text). */
export const TITLE_MAX_LENGTH = 200;
export const RAW_TEXT_MAX_LENGTH = 50_000;

export type DocumentInput = { title: string; rawText: string };

export type DocumentFieldErrors = Partial<Record<"title" | "rawText", string>>;

export type ValidationResult =
  | { ok: true; value: DocumentInput }
  | { ok: false; errors: DocumentFieldErrors };

/** Counts user-perceived characters (so emoji / surrogate pairs count as 1). */
export function charLength(s: string): number {
  return Array.from(s).length;
}

/** Normalizes line endings and trims, so the hash is stable across OSes. */
function normalize(s: string): string {
  return s.replace(/\r\n?/g, "\n").trim();
}

export function validateDocumentInput(raw: { title: unknown; rawText: unknown }): ValidationResult {
  const title = normalize(typeof raw.title === "string" ? raw.title : "");
  const rawText = normalize(typeof raw.rawText === "string" ? raw.rawText : "");
  const errors: DocumentFieldErrors = {};

  if (!title) {
    errors.title = "タイトルを入力してください。";
  } else if (charLength(title) > TITLE_MAX_LENGTH) {
    errors.title = `タイトルは${TITLE_MAX_LENGTH}文字以内にしてください（現在 ${charLength(title)} 文字）。`;
  }

  if (!rawText) {
    errors.rawText = "議事録本文を入力してください。";
  } else if (charLength(rawText) > RAW_TEXT_MAX_LENGTH) {
    errors.rawText = `議事録本文は${RAW_TEXT_MAX_LENGTH.toLocaleString()}文字以内にしてください（現在 ${charLength(rawText).toLocaleString()} 文字）。`;
  }

  return Object.keys(errors).length > 0 ? { ok: false, errors } : { ok: true, value: { title, rawText } };
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function isUuid(value: unknown): value is string {
  return typeof value === "string" && UUID_RE.test(value);
}
