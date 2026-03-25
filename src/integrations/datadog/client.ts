import type { Logger } from "pino";
import type {
  AppConfig,
  DatadogClient,
  MetricResult,
  MonitorStatus,
} from "../../types.js";

export class DatadogClientImpl implements DatadogClient {
  private readonly apiKey: string;
  private readonly appKey: string;
  private readonly site: string;
  private readonly logger: Logger;

  constructor(config: AppConfig["integrations"]["datadog"], logger: Logger) {
    this.apiKey = config.api_key;
    this.appKey = config.app_key;
    this.site = config.site;
    this.logger = logger.child({ integration: "datadog" });
  }

  private get baseUrl(): string {
    return `https://api.${this.site}`;
  }

  private get headers(): Record<string, string> {
    return {
      "DD-API-KEY": this.apiKey,
      "DD-APPLICATION-KEY": this.appKey,
      "Content-Type": "application/json",
    };
  }

  /**
   * Fetch monitor statuses filtered by service tags.
   * GET /api/v1/monitor?monitor_tags=<tags>
   *
   * Returns an empty array on API failure rather than throwing,
   * since monitor status is supplementary context — not a blocker.
   */
  async getMonitorStatus(serviceTags: string[]): Promise<MonitorStatus[]> {
    const tagQuery = serviceTags
      .map((t) => `monitor_tags:${t}`)
      .join(",");
    const url = `${this.baseUrl}/api/v1/monitor?monitor_tags=${encodeURIComponent(tagQuery)}`;
    this.logger.debug({ url, serviceTags }, "Fetching monitor status");

    try {
      const res = await fetch(url, { headers: this.headers });

      if (!res.ok) {
        this.logger.warn(
          { status: res.status, serviceTags },
          "Datadog monitor status request failed",
        );
        return [];
      }

      const data: unknown = await res.json();
      const monitors = Array.isArray(data) ? data : [];

      return monitors.map((m: Record<string, unknown>) => ({
        id: m.id as number,
        name: m.name as string,
        overall_state: m.overall_state as MonitorStatus["overall_state"],
        tags: (m.tags as string[]) ?? [],
      }));
    } catch (err) {
      this.logger.warn(
        { err, serviceTags },
        "Failed to fetch Datadog monitor status",
      );
      return [];
    }
  }

  /**
   * Query Datadog metrics.
   * GET /api/v1/query?query=<query>&from=<epoch>&to=<epoch>
   *
   * Returns empty series on failure — same rationale as getMonitorStatus.
   */
  async queryMetrics(
    query: string,
    from: number,
    to: number,
  ): Promise<MetricResult> {
    const url =
      `${this.baseUrl}/api/v1/query` +
      `?query=${encodeURIComponent(query)}` +
      `&from=${from}` +
      `&to=${to}`;
    this.logger.debug({ url, query, from, to }, "Querying Datadog metrics");

    try {
      const res = await fetch(url, { headers: this.headers });

      if (!res.ok) {
        this.logger.warn(
          { status: res.status, query },
          "Datadog metrics query failed",
        );
        return { series: [] };
      }

      return (await res.json()) as MetricResult;
    } catch (err) {
      this.logger.warn({ err, query }, "Failed to query Datadog metrics");
      return { series: [] };
    }
  }
}
