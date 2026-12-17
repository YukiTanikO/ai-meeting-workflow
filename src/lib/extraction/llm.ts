import "server-only";
import { GoogleGenAI } from "@google/genai";
import OpenAI from "openai";
import { buildUserInput, SYSTEM_INSTRUCTION } from "./prompt";
import type { ExtractionErrorKind } from "./messages";
import { extractionJsonSchema, extractionResultSchema, type ExtractionResult } from "./schema";

export type LlmProvider = "gemini" | "openai";

export type LlmConfig = {
  provider: LlmProvider;
  model: string;
  apiKey: string;
  timeoutMs: number;
};

const DEFAULT_MODELS: Record<LlmProvider, string> = {
  gemini: "gemini-3.5-flash-lite",
  openai: "gpt-5.4-mini",
};
const DEFAULT_TIMEOUT_MS = 60_000;
const MIN_TIMEOUT_MS = 5_000;
const MAX_TIMEOUT_MS = 100_000; // must stay below the route's maxDuration

export class ExtractionError extends Error {
  constructor(
    readonly kind: ExtractionErrorKind,
    readonly detail: string,
    readonly httpStatus?: number,
  ) {
    super(`${kind}: ${detail}`);
    this.name = "ExtractionError";
  }
}

/** Reads LLM settings from env. Returns an error instead of throwing. */
export function getLlmConfig(): { ok: true; config: LlmConfig } | { ok: false; reason: string } {
  const providerEnv = (process.env.LLM_PROVIDER ?? "gemini").trim().toLowerCase();
  if (providerEnv !== "gemini" && providerEnv !== "openai") {
    return { ok: false, reason: `Unsupported LLM_PROVIDER: ${providerEnv}` };
  }
  const provider: LlmProvider = providerEnv;
  const apiKey = (provider === "gemini" ? process.env.GEMINI_API_KEY : process.env.OPENAI_API_KEY)?.trim();
  if (!apiKey) {
    return { ok: false, reason: `${provider === "gemini" ? "GEMINI_API_KEY" : "OPENAI_API_KEY"} is not set` };
  }
  const modelEnv = (provider === "gemini" ? process.env.GEMINI_MODEL : process.env.OPENAI_MODEL)?.trim();
  const timeoutEnv = Number(process.env.LLM_TIMEOUT_MS);
  const timeoutMs = Number.isFinite(timeoutEnv) && timeoutEnv > 0
    ? Math.min(Math.max(timeoutEnv, MIN_TIMEOUT_MS), MAX_TIMEOUT_MS)
    : DEFAULT_TIMEOUT_MS;

  return { ok: true, config: { provider, apiKey, model: modelEnv || DEFAULT_MODELS[provider], timeoutMs } };
}

/**
 * Calls the configured LLM with structured output and validates the answer.
 * Always throws ExtractionError on failure.
 */
export async function extractWithLlm(rawText: string, config: LlmConfig): Promise<ExtractionResult> {
  const signal = AbortSignal.timeout(config.timeoutMs);
  let text: string | undefined;

  try {
    text = config.provider === "gemini"
      ? await callGemini(rawText, config, signal)
      : await callOpenAI(rawText, config, signal);
  } catch (error) {
    throw classifyProviderError(error, signal);
  }

  if (!text) {
    throw new ExtractionError("invalid_response", "Empty response (possibly blocked by safety filters)");
  }

  let json: unknown;
  try {
    json = JSON.parse(text);
  } catch {
    throw new ExtractionError("invalid_response", `Response is not valid JSON: ${truncate(text, 300)}`);
  }

  const parsed = extractionResultSchema.safeParse(json);
  if (!parsed.success) {
    const issues = parsed.error.issues
      .slice(0, 5)
      .map((i) => `${i.path.join(".") || "(root)"}: ${i.message}`)
      .join("; ");
    throw new ExtractionError("invalid_response", `Schema validation failed: ${issues}`);
  }
  return parsed.data;
}

async function callGemini(rawText: string, config: LlmConfig, signal: AbortSignal): Promise<string | undefined> {
  const ai = new GoogleGenAI({ apiKey: config.apiKey });
  const interaction = await ai.interactions.create(
    {
      model: config.model,
      system_instruction: SYSTEM_INSTRUCTION,
      input: buildUserInput(rawText),
      response_format: {
        type: "text",
        mime_type: "application/json",
        schema: extractionJsonSchema as unknown as Record<string, unknown>,
      },
      store: false, // do not retain meeting notes on the provider side
    },
    { signal, timeout: config.timeoutMs, maxRetries: 0 },
  );
  return interaction.output_text;
}

async function callOpenAI(rawText: string, config: LlmConfig, signal: AbortSignal): Promise<string | undefined> {
  const client = new OpenAI({ apiKey: config.apiKey, timeout: config.timeoutMs, maxRetries: 0 });
  const response = await client.responses.create(
    {
      model: config.model,
      instructions: SYSTEM_INSTRUCTION,
      input: buildUserInput(rawText),
      text: {
        format: {
          type: "json_schema",
          name: "meeting_extraction",
          strict: true,
          schema: extractionJsonSchema as unknown as Record<string, unknown>,
        },
      },
      store: false,
    },
    { signal },
  );
  return response.output_text;
}

function classifyProviderError(error: unknown, signal: AbortSignal): ExtractionError {
  if (error instanceof ExtractionError) return error;

  const name = error instanceof Error ? error.name : "";
  const message = error instanceof Error ? error.message : String(error);
  const status = getStatus(error);
  const detail = truncate(`${name ? `${name}: ` : ""}${message}`, 500);

  if (signal.aborted || /timeout|timed out/i.test(name) || /timed? ?out/i.test(message)) {
    return new ExtractionError("timeout", detail, status);
  }
  if (status === 401 || status === 403) return new ExtractionError("auth", detail, status);
  if (status === 429) return new ExtractionError("rate_limit", detail, status);
  if (status !== undefined && status >= 500) return new ExtractionError("provider_error", detail, status);
  if (status !== undefined && status >= 400) return new ExtractionError("bad_request", detail, status);
  return new ExtractionError("unknown", detail, status);
}

function getStatus(error: unknown): number | undefined {
  if (typeof error === "object" && error !== null) {
    const e = error as { status?: unknown; code?: unknown };
    if (typeof e.status === "number") return e.status;
    if (typeof e.code === "number") return e.code;
  }
  return undefined;
}

function truncate(s: string, max: number): string {
  return s.length > max ? `${s.slice(0, max)}…` : s;
}

export { SAFE_ERROR_MESSAGES, type ExtractionErrorKind } from "./messages";
