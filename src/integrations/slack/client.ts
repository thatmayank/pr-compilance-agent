import type { Logger } from "pino";
import type { AppConfig, SlackClient } from "../../types.js";

const SLACK_API = "https://slack.com/api";

export class SlackClientImpl implements SlackClient {
  private readonly token: string;
  private readonly logger: Logger;

  constructor(config: AppConfig["integrations"]["slack"], logger: Logger) {
    this.token = config.bot_token;
    this.logger = logger.child({ integration: "slack" });
  }

  private get headers(): Record<string, string> {
    return {
      Authorization: `Bearer ${this.token}`,
      "Content-Type": "application/json",
    };
  }

  /**
   * Post a plain-text message to a Slack channel.
   */
  async post(channel: string, message: string): Promise<void> {
    const url = `${SLACK_API}/chat.postMessage`;
    this.logger.debug({ url, channel }, "Posting Slack message");

    try {
      const res = await fetch(url, {
        method: "POST",
        headers: this.headers,
        body: JSON.stringify({ channel, text: message }),
      });

      if (!res.ok) {
        const text = await res.text();
        throw new Error(
          `Slack chat.postMessage HTTP error (${res.status}): ${text}`,
        );
      }

      const data = (await res.json()) as { ok: boolean; error?: string };
      if (!data.ok) {
        throw new Error(`Slack API error: ${data.error ?? "unknown"}`);
      }
    } catch (err) {
      this.logger.error(
        { err, channel },
        "Failed to post Slack message",
      );
      throw new Error(
        `Failed to post to Slack channel ${channel}: ${err instanceof Error ? err.message : String(err)}`,
      );
    }
  }

  /**
   * Post a Block Kit message to a Slack channel.
   */
  async postBlocks(channel: string, blocks: unknown[]): Promise<void> {
    const url = `${SLACK_API}/chat.postMessage`;
    this.logger.debug({ url, channel, blockCount: blocks.length }, "Posting Slack blocks");

    try {
      const res = await fetch(url, {
        method: "POST",
        headers: this.headers,
        body: JSON.stringify({ channel, blocks }),
      });

      if (!res.ok) {
        const text = await res.text();
        throw new Error(
          `Slack chat.postMessage HTTP error (${res.status}): ${text}`,
        );
      }

      const data = (await res.json()) as { ok: boolean; error?: string };
      if (!data.ok) {
        throw new Error(`Slack API error: ${data.error ?? "unknown"}`);
      }
    } catch (err) {
      this.logger.error(
        { err, channel },
        "Failed to post Slack blocks",
      );
      throw new Error(
        `Failed to post blocks to Slack channel ${channel}: ${err instanceof Error ? err.message : String(err)}`,
      );
    }
  }
}
