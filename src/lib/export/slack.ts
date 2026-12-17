import "server-only";
import { getSlackConfig } from "./config";
import { ExportError, fromFetchError } from "./errors";
import type { ExportResult, SlackMessagePayload, TicketAdapter } from "./types";

const TIMEOUT_MS = 10_000;

/**
 * Slack Incoming Webhook adapter (secondary): share approved items.
 * Not configured -> dry-run returning the message payload.
 * The webhook URL is a secret: it is never returned, logged or stored.
 */
export const slackAdapter: TicketAdapter<SlackMessagePayload, SlackMessagePayload> = {
  provider: "slack",

  isLive() {
    return getSlackConfig().live;
  },

  async send(message): Promise<ExportResult<SlackMessagePayload>> {
    const config = getSlackConfig();
    if (!config.live) {
      return { provider: "slack", externalId: null, externalUrl: null, dryRun: true, previewPayload: message };
    }

    let res: Response;
    try {
      res = await fetch(config.webhookUrl, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(message),
        signal: AbortSignal.timeout(TIMEOUT_MS),
        cache: "no-store",
      });
    } catch (error) {
      throw fromFetchError(error);
    }

    if (!res.ok) {
      const body = (await res.text().catch(() => "")).slice(0, 200);
      const detail = `Slack ${res.status}: ${body}`;
      if (res.status === 429) throw new ExportError("rate_limit", detail, res.status);
      if (res.status === 403 || res.status === 401) throw new ExportError("auth", detail, res.status);
      if (res.status === 404 || res.status === 410) throw new ExportError("not_found", detail, res.status);
      if (res.status === 400) throw new ExportError("validation", detail, res.status);
      if (res.status >= 500) throw new ExportError("provider_error", detail, res.status);
      throw new ExportError("unknown", detail, res.status);
    }

    return { provider: "slack", externalId: null, externalUrl: null, dryRun: false, previewPayload: message };
  },
};
