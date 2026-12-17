import "server-only";
import type { ExportModes } from "./types";

export type GitHubConfig =
  | { live: true; token: string; owner: string; repo: string; fullName: string }
  | { live: false; note: string | null };

export type SlackConfig = { live: true; webhookUrl: string } | { live: false; note: string | null };

/** GitHub owner (user / org) names: letters, digits and hyphens only. */
const OWNER_NAME = /^[A-Za-z0-9-]+$/;
/** Repository names: letters, digits, "_", "." and "-", but never "." / "..". */
const REPO_NAME = /^[A-Za-z0-9_.-]+$/;

function isValidRepoName(name: string): boolean {
  return REPO_NAME.test(name) && name !== "." && name !== "..";
}

/**
 * GITHUB_TOKEN + GITHUB_REPO ("owner/repo").
 * For compatibility with SPEC.md, GITHUB_OWNER + GITHUB_REPO ("repo") also works.
 * Anything missing or malformed -> dry-run (never a crash).
 */
export function getGitHubConfig(): GitHubConfig {
  const token = process.env.GITHUB_TOKEN?.trim();
  const repoEnv = process.env.GITHUB_REPO?.trim();
  const ownerEnv = process.env.GITHUB_OWNER?.trim();

  if (!token && !repoEnv) return { live: false, note: null };
  if (!token) return { live: false, note: "GITHUB_TOKEN が未設定のためドライランになります。" };
  if (!repoEnv) return { live: false, note: "GITHUB_REPO が未設定のためドライランになります。" };

  const [owner, repo] = repoEnv.includes("/") ? repoEnv.split("/", 2) : [ownerEnv ?? "", repoEnv];
  if (!OWNER_NAME.test(owner) || !isValidRepoName(repo) || repoEnv.split("/").length > 2) {
    return { live: false, note: "GITHUB_REPO は owner/repo 形式で設定してください（現在はドライラン）。" };
  }
  return { live: true, token, owner, repo, fullName: `${owner}/${repo}` };
}

/** Only https://hooks.slack.com/ URLs are accepted (prevents posting elsewhere). */
export function getSlackConfig(): SlackConfig {
  const url = process.env.SLACK_WEBHOOK_URL?.trim();
  if (!url) return { live: false, note: null };
  try {
    const parsed = new URL(url);
    if (parsed.protocol === "https:" && parsed.hostname === "hooks.slack.com") {
      return { live: true, webhookUrl: url };
    }
  } catch {
    // fall through
  }
  return { live: false, note: "SLACK_WEBHOOK_URL の形式が正しくないためドライランになります。" };
}

/** Safe-to-render summary of the configuration (no secrets). */
export function getExportModes(): ExportModes {
  const gh = getGitHubConfig();
  const slack = getSlackConfig();
  return {
    github: gh.live ? { live: true, repo: gh.fullName, note: null } : { live: false, repo: null, note: gh.note },
    slack: slack.live ? { live: true, note: null } : { live: false, note: slack.note },
  };
}

/** Removes configured secrets from any string before it is logged or stored. */
export function redactSecrets(s: string): string {
  let out = s;
  for (const secret of [process.env.GITHUB_TOKEN, process.env.SLACK_WEBHOOK_URL]) {
    const v = secret?.trim();
    if (v && v.length >= 8) out = out.split(v).join("[REDACTED]");
  }
  // Generic patterns, in case a secret appears in a different form.
  return out
    .replace(/https:\/\/hooks\.slack\.com\/[^\s"']+/g, "https://hooks.slack.com/[REDACTED]")
    .replace(/\b(gh[pousr]_[A-Za-z0-9]{20,}|github_pat_[A-Za-z0-9_]{20,})\b/g, "[REDACTED]");
}
