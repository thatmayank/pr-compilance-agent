import Anthropic from "@anthropic-ai/sdk";
import type { Logger } from "pino";
import type { AppConfig } from "../../types.js";

/** Default retry config for rate-limited requests. */
const MAX_RETRIES = 3;
const BASE_DELAY_MS = 1000;

export interface ClaudeRequestOptions {
  model?: string;
  system?: string;
  messages: Array<{ role: "user" | "assistant"; content: string }>;
  maxTokens?: number;
  temperature?: number;
}

export interface ClaudeResponse {
  content: string;
  model: string;
  inputTokens: number;
  outputTokens: number;
  stopReason: string | null;
}

/**
 * Thin wrapper around the Anthropic SDK that adds:
 * - Retry with exponential backoff for rate limits (429) and server errors (5xx)
 * - Markdown fence stripping for JSON responses
 * - Token usage logging for cost tracking
 */
export class ClaudeClient {
  readonly sdk: Anthropic;
  private readonly defaultModel: string;
  private readonly deepModel: string;
  private readonly threshold: AppConfig["integrations"]["claude"]["deep_analysis_threshold"];
  private readonly logger: Logger;

  constructor(config: AppConfig["integrations"]["claude"], logger: Logger) {
    this.sdk = new Anthropic({ apiKey: config.api_key });
    this.defaultModel = config.default_model;
    this.deepModel = config.deep_analysis_model;
    this.threshold = config.deep_analysis_threshold;
    this.logger = logger.child({ integration: "claude" });
  }

  /**
   * Choose the appropriate model based on PR complexity signals.
   * Uses the deep analysis model when any threshold is exceeded.
   */
  selectModel(signals: {
    diffLines?: number;
    serviceCount?: number;
    riskScore?: number;
  }): string {
    if (
      (signals.diffLines !== undefined && signals.diffLines > this.threshold.lines) ||
      (signals.serviceCount !== undefined && signals.serviceCount > this.threshold.services) ||
      (signals.riskScore !== undefined && signals.riskScore > this.threshold.risk_score)
    ) {
      this.logger.info(
        { signals, model: this.deepModel },
        "Using deep analysis model",
      );
      return this.deepModel;
    }
    return this.defaultModel;
  }

  /**
   * Send a message to Claude with automatic retry on transient failures.
   *
   * Retries up to 3 times with exponential backoff (1s, 2s, 4s) for:
   * - 429 Too Many Requests (rate limit)
   * - 529 Overloaded
   * - 500+ Server errors
   */
  async send(options: ClaudeRequestOptions): Promise<ClaudeResponse> {
    const model = options.model ?? this.defaultModel;
    const maxTokens = options.maxTokens ?? 4096;

    this.logger.debug(
      { model, messageCount: options.messages.length, maxTokens },
      "Sending Claude request",
    );

    let lastError: Error | undefined;

    for (let attempt = 0; attempt < MAX_RETRIES; attempt++) {
      try {
        const response = await this.sdk.messages.create({
          model,
          max_tokens: maxTokens,
          ...(options.system ? { system: options.system } : {}),
          ...(options.temperature !== undefined
            ? { temperature: options.temperature }
            : {}),
          messages: options.messages,
        });

        const content = response.content
          .filter((block): block is Anthropic.TextBlock => block.type === "text")
          .map((block) => block.text)
          .join("");

        const result: ClaudeResponse = {
          content,
          model: response.model,
          inputTokens: response.usage.input_tokens,
          outputTokens: response.usage.output_tokens,
          stopReason: response.stop_reason,
        };

        this.logger.info(
          {
            model: result.model,
            inputTokens: result.inputTokens,
            outputTokens: result.outputTokens,
            stopReason: result.stopReason,
          },
          "Claude response received",
        );

        return result;
      } catch (err) {
        lastError = err instanceof Error ? err : new Error(String(err));

        if (isRetryable(err) && attempt < MAX_RETRIES - 1) {
          const delay = BASE_DELAY_MS * Math.pow(2, attempt);
          this.logger.warn(
            { attempt: attempt + 1, delay, error: lastError.message },
            "Retrying Claude request",
          );
          await sleep(delay);
          continue;
        }

        break;
      }
    }

    throw new Error(
      `Claude API request failed after ${MAX_RETRIES} attempts: ${lastError?.message ?? "unknown error"}`,
    );
  }

  /**
   * Convenience: send a request and parse the response as JSON.
   * Strips markdown code fences before parsing (Claude sometimes
   * wraps JSON in ```json ... ``` despite instructions).
   */
  async sendAndParseJSON<T = unknown>(
    options: ClaudeRequestOptions,
  ): Promise<{ data: T; response: ClaudeResponse }> {
    const response = await this.send(options);
    const cleaned = stripMarkdownFences(response.content);

    try {
      const data = JSON.parse(cleaned) as T;
      return { data, response };
    } catch {
      this.logger.error(
        { raw: response.content.slice(0, 500) },
        "Failed to parse Claude response as JSON",
      );
      throw new Error(
        `Claude returned invalid JSON. First 200 chars: ${response.content.slice(0, 200)}`,
      );
    }
  }
}

/**
 * Check whether an error is retryable (rate limit or server error).
 */
function isRetryable(err: unknown): boolean {
  if (err instanceof Anthropic.RateLimitError) return true;
  if (err instanceof Anthropic.InternalServerError) return true;

  // Anthropic SDK may also throw APIError with status codes
  if (err instanceof Anthropic.APIError) {
    const status = err.status ?? 0;
    return status === 429 || status === 529 || (status >= 500 && status < 600);
  }

  return false;
}

/**
 * Strip markdown code fences that Claude sometimes adds around JSON.
 * Handles: ```json\n...\n```, ```\n...\n```, and leading/trailing whitespace.
 */
function stripMarkdownFences(text: string): string {
  let cleaned = text.trim();

  // Remove opening fence: ```json or ```
  if (cleaned.startsWith("```")) {
    const firstNewline = cleaned.indexOf("\n");
    if (firstNewline !== -1) {
      cleaned = cleaned.slice(firstNewline + 1);
    }
  }

  // Remove closing fence
  if (cleaned.endsWith("```")) {
    cleaned = cleaned.slice(0, -3);
  }

  return cleaned.trim();
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}
