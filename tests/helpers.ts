/**
 * Test helpers: temporary env vars and a fetch mock.
 * Tests never touch real services: every outbound request goes through mockFetch.
 */

type EnvPatch = Record<string, string | undefined>;

/** Runs fn with the given env vars set (undefined = unset), then restores them. */
export async function withEnv<T>(patch: EnvPatch, fn: () => T | Promise<T>): Promise<T> {
  const saved: EnvPatch = {};
  for (const key of Object.keys(patch)) {
    saved[key] = process.env[key];
    if (patch[key] === undefined) delete process.env[key];
    else process.env[key] = patch[key];
  }
  try {
    return await fn();
  } finally {
    for (const key of Object.keys(saved)) {
      if (saved[key] === undefined) delete process.env[key];
      else process.env[key] = saved[key];
    }
  }
}

/** Env with every external-integration / LLM variable unset. */
export const CLEAN_ENV: EnvPatch = {
  GITHUB_TOKEN: undefined,
  GITHUB_REPO: undefined,
  GITHUB_OWNER: undefined,
  SLACK_WEBHOOK_URL: undefined,
  LLM_PROVIDER: undefined,
  GEMINI_API_KEY: undefined,
  OPENAI_API_KEY: undefined,
  GEMINI_MODEL: undefined,
  OPENAI_MODEL: undefined,
  LLM_TIMEOUT_MS: undefined,
};

export type RecordedRequest = {
  url: string;
  method: string;
  headers: Record<string, string>;
  body: unknown;
};

type Responder = (req: RecordedRequest) => Response | Promise<Response>;

/**
 * Replaces globalThis.fetch for the duration of fn. Each call is answered by
 * the next responder in order; an unexpected extra call fails the test.
 */
export async function mockFetch<T>(
  responders: Responder[],
  fn: (calls: RecordedRequest[]) => Promise<T>,
): Promise<T> {
  const original = globalThis.fetch;
  const calls: RecordedRequest[] = [];
  let index = 0;

  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const request = new Request(input, init);
    const text = await request.text();
    let body: unknown = text;
    try {
      body = text ? JSON.parse(text) : undefined;
    } catch {
      // keep raw text
    }
    const recorded: RecordedRequest = {
      url: request.url,
      method: request.method,
      headers: Object.fromEntries(request.headers.entries()),
      body,
    };
    calls.push(recorded);
    const responder = responders[index++];
    if (!responder) throw new Error(`Unexpected fetch #${index}: ${recorded.method} ${recorded.url}`);
    return responder(recorded);
  }) as typeof fetch;

  try {
    return await fn(calls);
  } finally {
    globalThis.fetch = original;
  }
}

export function jsonResponse(status: number, body: unknown, headers: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json", ...headers },
  });
}

/** Fetch that must never be called (dry-run paths). */
export function noFetch(): Responder[] {
  return [];
}

/** Fake, obviously non-real credentials used only inside tests. */
export const FAKE_GITHUB_TOKEN = "github_pat_TESTONLY0000000000000000000000";
export const FAKE_SLACK_WEBHOOK = "https://hooks.slack.com/services/test-only/fake-webhook/not-a-real-secret";

/** Hides expected console.warn output (e.g. adapter retry logs) during fn. */
export async function silenceWarnings<T>(fn: () => Promise<T>): Promise<T> {
  const original = console.warn;
  console.warn = () => {};
  try {
    return await fn();
  } finally {
    console.warn = original;
  }
}
