import type { Logger } from "pino";
import type {
  AppConfig,
  Deployment,
  DevtronApp,
  DevtronClient,
} from "../../types.js";

export class DevtronClientImpl implements DevtronClient {
  private readonly baseUrl: string;
  private readonly token: string;
  private readonly logger: Logger;

  constructor(config: AppConfig["integrations"]["devtron"], logger: Logger) {
    this.baseUrl = config.base_url.replace(/\/+$/, "");
    this.token = config.api_token;
    this.logger = logger.child({ integration: "devtron" });
  }

  private get headers(): Record<string, string> {
    return {
      token: this.token,
      "Content-Type": "application/json",
    };
  }

  /**
   * List all Devtron applications.
   * GET /orchestrator/app/list
   */
  async getApps(): Promise<DevtronApp[]> {
    const url = `${this.baseUrl}/orchestrator/app/list`;
    this.logger.debug({ url }, "Listing Devtron apps");

    try {
      const res = await fetch(url, { headers: this.headers });

      if (!res.ok) {
        this.logger.warn(
          { status: res.status },
          "Devtron app list request failed",
        );
        return [];
      }

      const data = (await res.json()) as {
        result?: Array<{ id: number; appName: string }>;
      };

      return (data.result ?? []).map((a) => ({
        id: a.id,
        appName: a.appName,
      }));
    } catch (err) {
      this.logger.warn({ err }, "Failed to list Devtron apps");
      return [];
    }
  }

  /**
   * Get deployment history for a named app, filtered to deployments
   * that finished on or after `since`.
   *
   * Flow: resolve app name → app ID via getApps(), then fetch
   * CD pipeline workflow history for that app.
   */
  async getDeployments(appName: string, since: Date): Promise<Deployment[]> {
    this.logger.debug({ appName, since: since.toISOString() }, "Fetching deployments");

    try {
      const apps = await this.getApps();
      const app = apps.find((a) => a.appName === appName);

      if (!app) {
        this.logger.debug({ appName }, "App not found in Devtron");
        return [];
      }

      const url = `${this.baseUrl}/orchestrator/app/cd-pipeline/${app.id}/workflow/history`;
      this.logger.debug({ url, appId: app.id }, "Fetching CD workflow history");

      const res = await fetch(url, { headers: this.headers });

      if (!res.ok) {
        this.logger.warn(
          { status: res.status, appName },
          "Devtron deployment history request failed",
        );
        return [];
      }

      const data = (await res.json()) as {
        result?: {
          cdWorkflowRuns?: Array<{
            id: number;
            status: string;
            finishedOn: string;
            environmentName: string;
            ciArtifact?: { commitHash?: string };
          }>;
        };
      };

      const runs = data.result?.cdWorkflowRuns ?? [];
      const sinceTime = since.getTime();

      return runs
        .filter((d) => new Date(d.finishedOn).getTime() >= sinceTime)
        .map((d) => ({
          id: d.id,
          appName,
          status: d.status,
          commitHash: d.ciArtifact?.commitHash ?? "",
          deployedAt: d.finishedOn,
          environment: d.environmentName,
        }));
    } catch (err) {
      this.logger.warn(
        { err, appName },
        "Failed to fetch Devtron deployments",
      );
      return [];
    }
  }
}
