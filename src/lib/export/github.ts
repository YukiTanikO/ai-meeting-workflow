import "server-only";
import { getGitHubConfig, type GitHubConfig } from "./config";
import { ExportError, fromFetchError } from "./errors";
import { issueMarker } from "./format";
import type { ExportResult, GitHubIssuePayload, GitHubIssuePreview, TicketAdapter } from "./types";

const API = "https://api.github.com";
const TIMEOUT_MS = 15_000;

export type GitHubIssueInput = {
  issue: GitHubIssuePayload;
  idempotencyKey: string;
  /**
   * true when a previous attempt may have created the issue already
   * (earlier failure / abandoned claim): search for the marker first.
   */
  checkExisting: boolean;
};

type LiveConfig = Extract<GitHubConfig, { live: true }>;

async function gh(config: LiveConfig, path: string, init: RequestInit = {}): Promise<Response> {
  try {
    return await fetch(`${API}${path}`, {
      ...init,
      headers: {
        Accept: "application/vnd.github+json",
        Authorization: `Bearer ${config.token}`,
        "X-GitHub-Api-Version": "2022-11-28",
        "User-Agent": "ai-meeting-workflow",
        ...(init.body ? { "Content-Type": "application/json" } : {}),
      },
      signal: AbortSignal.timeout(TIMEOUT_MS),
      cache: "no-store",
    });
  } catch (error) {
    throw fromFetchError(error);
  }
}

async function toError(res: Response): Promise<ExportError> {
  const text = await res.text().catch(() => "");
  let message = text;
  try {
    const json = JSON.parse(text) as { message?: string; errors?: unknown };
    message = [json.message, json.errors ? JSON.stringify(json.errors) : ""].filter(Boolean).join(" ");
  } catch {
    // keep raw text
  }
  const detail = `GitHub ${res.status}: ${message}`.slice(0, 500);
  const rateLimited =
    res.status === 429 ||
    (res.status === 403 && (res.headers.get("x-ratelimit-remaining") === "0" || /rate limit/i.test(message)));
  if (rateLimited) return new ExportError("rate_limit", detail, res.status);
  if (res.status === 401 || res.status === 403) return new ExportError("auth", detail, res.status);
  if (res.status === 404) return new ExportError("not_found", detail, res.status);
  if (res.status === 410 || res.status === 422) return new ExportError("validation", detail, res.status);
  if (res.status >= 500) return new ExportError("provider_error", detail, res.status);
  return new ExportError("unknown", detail, res.status);
}

/** Looks for an issue we already created for this item (by the hidden marker). */
async function findExistingIssue(config: LiveConfig, idempotencyKey: string) {
  const q = `repo:${config.fullName} is:issue in:body "${issueMarker(idempotencyKey)}"`;
  const res = await gh(config, `/search/issues?per_page=1&q=${encodeURIComponent(q)}`);
  if (!res.ok) throw await toError(res);
  const json = (await res.json()) as { items?: { number: number; html_url: string }[] };
  return json.items?.[0] ?? null;
}

async function createIssue(config: LiveConfig, issue: GitHubIssuePayload, withLabels: boolean) {
  return gh(config, `/repos/${config.owner}/${config.repo}/issues`, {
    method: "POST",
    body: JSON.stringify({
      title: issue.title,
      body: issue.body,
      ...(withLabels && issue.labels.length ? { labels: issue.labels } : {}),
    }),
  });
}

/**
 * GitHub Issues adapter (primary): 1 approved item = 1 issue.
 * Not configured -> dry-run returning the would-be title / body / labels.
 */
export const githubAdapter: TicketAdapter<GitHubIssueInput, GitHubIssuePreview> = {
  provider: "github",

  isLive() {
    return getGitHubConfig().live;
  },

  async send({ issue, idempotencyKey, checkExisting }): Promise<ExportResult<GitHubIssuePreview>> {
    const config = getGitHubConfig();
    if (!config.live) {
      return {
        provider: "github",
        externalId: null,
        externalUrl: null,
        dryRun: true,
        previewPayload: { ...issue, repo: null },
      };
    }

    if (checkExisting) {
      try {
        const existing = await findExistingIssue(config, idempotencyKey);
        if (existing) {
          return {
            provider: "github",
            externalId: String(existing.number),
            externalUrl: existing.html_url,
            dryRun: false,
            previewPayload: { ...issue, repo: config.fullName, reusedExisting: true },
          };
        }
      } catch (error) {
        // Best effort: search can lag or be rate limited; proceed to create.
        console.warn("[export:github] existing-issue search failed", error instanceof ExportError ? error.detail : error);
      }
    }

    let labelsDropped = false;
    let res = await createIssue(config, issue, true);
    // Labels that cannot be applied (e.g. validation on missing labels) must
    // not block the issue itself: retry once without labels.
    if (res.status === 422 && issue.labels.length > 0) {
      const first = await toError(res);
      console.warn("[export:github] create with labels rejected, retrying without labels", first.detail);
      labelsDropped = true;
      res = await createIssue(config, issue, false);
    }
    if (!res.ok) throw await toError(res);

    const created = (await res.json()) as { number?: number; html_url?: string; labels?: unknown[] };
    if (typeof created.number !== "number" || typeof created.html_url !== "string") {
      throw new ExportError("provider_error", "GitHub response missing number/html_url");
    }
    // Without push access GitHub silently drops labels; reflect that.
    if (!labelsDropped && issue.labels.length > 0 && Array.isArray(created.labels) && created.labels.length === 0) {
      labelsDropped = true;
    }

    return {
      provider: "github",
      externalId: String(created.number),
      externalUrl: created.html_url,
      dryRun: false,
      previewPayload: { ...issue, repo: config.fullName, labelsDropped },
    };
  },
};
