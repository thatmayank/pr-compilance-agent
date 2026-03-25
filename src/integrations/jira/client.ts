import type { Logger } from "pino";
import type { AppConfig, JiraClient, JiraTicket } from "../../types.js";

// =============================================================================
// ADF (Atlassian Document Format) types — just enough for conversion
// =============================================================================

interface AdfNode {
  type: string;
  text?: string;
  content?: AdfNode[];
  attrs?: Record<string, unknown>;
  marks?: Array<{ type: string }>;
}

// =============================================================================
// ADF → Markdown converter
// =============================================================================

function extractInlineText(nodes: AdfNode[] | undefined): string {
  if (!nodes) return "";
  return nodes
    .map((node) => {
      if (node.type === "text") {
        let text = node.text ?? "";
        if (node.marks) {
          for (const mark of node.marks) {
            if (mark.type === "strong") text = `**${text}**`;
            if (mark.type === "em") text = `_${text}_`;
            if (mark.type === "code") text = `\`${text}\``;
            if (mark.type === "strike") text = `~~${text}~~`;
          }
        }
        return text;
      }
      if (node.type === "hardBreak") return "\n";
      if (node.type === "mention") return `@${(node.attrs?.text as string) ?? "user"}`;
      if (node.type === "inlineCard") return (node.attrs?.url as string) ?? "";
      return "";
    })
    .join("");
}

/**
 * Convert an Atlassian Document Format (ADF) document to Markdown.
 * Handles: paragraphs, headings (h1-h6), bullet lists, ordered lists,
 * code blocks, blockquotes, inline marks (bold, italic, code, strike).
 */
function adfToMarkdown(adf: AdfNode): string {
  if (!adf?.content) return "";

  return adf.content
    .map((block) => {
      switch (block.type) {
        case "paragraph":
          return extractInlineText(block.content);

        case "heading": {
          const level = (block.attrs?.level as number) ?? 1;
          return "#".repeat(level) + " " + extractInlineText(block.content);
        }

        case "bulletList":
          return (block.content ?? [])
            .map((li) => {
              const text =
                li.content?.[0]?.content
                  ? extractInlineText(li.content[0].content)
                  : "";
              return `- ${text}`;
            })
            .join("\n");

        case "orderedList":
          return (block.content ?? [])
            .map((li, idx) => {
              const text =
                li.content?.[0]?.content
                  ? extractInlineText(li.content[0].content)
                  : "";
              return `${idx + 1}. ${text}`;
            })
            .join("\n");

        case "codeBlock": {
          const lang = (block.attrs?.language as string) ?? "";
          const code = extractInlineText(block.content);
          return "```" + lang + "\n" + code + "\n```";
        }

        case "blockquote":
          return (block.content ?? [])
            .map((child) => {
              const text = extractInlineText(child.content);
              return `> ${text}`;
            })
            .join("\n");

        case "rule":
          return "---";

        default:
          return extractInlineText(block.content);
      }
    })
    .filter((line) => line !== "")
    .join("\n\n");
}

// =============================================================================
// Jira Client Implementation
// =============================================================================

export class JiraClientImpl implements JiraClient {
  private readonly baseUrl: string;
  private readonly authHeader: string;
  private readonly customFields: AppConfig["integrations"]["jira"]["custom_fields"];
  private readonly logger: Logger;

  constructor(config: AppConfig["integrations"]["jira"], logger: Logger) {
    this.baseUrl = config.base_url.replace(/\/+$/, "");
    this.authHeader =
      "Basic " +
      Buffer.from(`${config.auth.email}:${config.auth.api_token}`).toString(
        "base64",
      );
    this.customFields = config.custom_fields;
    this.logger = logger.child({ integration: "jira" });
  }

  // ---------------------------------------------------------------------------
  // Generic request helper
  // ---------------------------------------------------------------------------

  private async request(
    method: string,
    path: string,
    body?: unknown,
  ): Promise<unknown> {
    const url = `${this.baseUrl}${path}`;
    this.logger.debug({ method, url }, "Jira API request");

    try {
      const res = await fetch(url, {
        method,
        headers: {
          Authorization: this.authHeader,
          "Content-Type": "application/json",
          Accept: "application/json",
        },
        body: body !== undefined ? JSON.stringify(body) : undefined,
      });

      if (!res.ok) {
        const text = await res.text();
        throw new Error(
          `Jira API ${method} ${path} failed (${res.status}): ${text}`,
        );
      }

      if (res.status === 204) return null;
      return await res.json();
    } catch (err) {
      if (err instanceof Error && err.message.startsWith("Jira API")) {
        throw err;
      }
      throw new Error(
        `Jira API ${method} ${path} network error: ${err instanceof Error ? err.message : String(err)}`,
      );
    }
  }

  // ---------------------------------------------------------------------------
  // Ticket operations
  // ---------------------------------------------------------------------------

  async getTicket(key: string): Promise<JiraTicket> {
    this.logger.debug({ key }, "Fetching Jira ticket");

    try {
      const data = (await this.request(
        "GET",
        `/rest/api/3/issue/${encodeURIComponent(key)}?expand=renderedFields`,
      )) as Record<string, unknown>;

      const fields = data.fields as Record<string, unknown>;
      const renderedFields = (data.renderedFields ?? {}) as Record<
        string,
        unknown
      >;

      // Extract description: prefer ADF→markdown, fall back to rendered HTML
      let description = "";
      if (fields.description && typeof fields.description === "object") {
        description = adfToMarkdown(fields.description as AdfNode);
      }
      if (!description && typeof renderedFields.description === "string") {
        description = renderedFields.description;
      }

      // Extract linked issues (both outward and inward)
      const issueLinks = (fields.issuelinks ?? []) as Array<{
        outwardIssue?: { key: string };
        inwardIssue?: { key: string };
      }>;
      const linkedIssues = issueLinks
        .map((l) => l.outwardIssue?.key ?? l.inwardIssue?.key)
        .filter((k): k is string => k !== undefined);

      // Story points and sprint come from configurable custom fields
      const storyPointsRaw = fields[this.customFields.story_points];
      const sprintRaw = fields[this.customFields.sprint] as {
        name?: string;
      } | null;

      // Acceptance criteria — common custom field, may vary per instance
      const acceptanceCriteria =
        (fields.customfield_10037 as string) ?? "";

      return {
        key: data.key as string,
        summary: (fields.summary as string) ?? "",
        description,
        status:
          ((fields.status as { name?: string })?.name as string) ?? "",
        assignee:
          ((fields.assignee as { displayName?: string })?.displayName as string) ??
          "Unassigned",
        storyPoints:
          typeof storyPointsRaw === "number" ? storyPointsRaw : null,
        acceptanceCriteria,
        linkedIssues,
        epic:
          ((fields.parent as { key?: string })?.key as string) ?? null,
        sprint: sprintRaw?.name ?? null,
      };
    } catch (err) {
      throw new Error(
        `Failed to fetch Jira ticket ${key}: ${err instanceof Error ? err.message : String(err)}`,
      );
    }
  }

  // ---------------------------------------------------------------------------
  // Comments (uses ADF format required by Jira API v3)
  // ---------------------------------------------------------------------------

  async addComment(key: string, body: string): Promise<void> {
    this.logger.debug({ key }, "Adding comment to Jira ticket");

    try {
      await this.request(
        "POST",
        `/rest/api/3/issue/${encodeURIComponent(key)}/comment`,
        {
          body: {
            type: "doc",
            version: 1,
            content: [
              {
                type: "paragraph",
                content: [{ type: "text", text: body }],
              },
            ],
          },
        },
      );
    } catch (err) {
      throw new Error(
        `Failed to add comment to ${key}: ${err instanceof Error ? err.message : String(err)}`,
      );
    }
  }

  // ---------------------------------------------------------------------------
  // Transitions
  // ---------------------------------------------------------------------------

  async transition(key: string, transitionName: string): Promise<void> {
    this.logger.debug({ key, transitionName }, "Transitioning Jira ticket");

    try {
      const result = (await this.request(
        "GET",
        `/rest/api/3/issue/${encodeURIComponent(key)}/transitions`,
      )) as { transitions: Array<{ id: string; name: string }> };

      const match = result.transitions.find(
        (t) => t.name.toLowerCase() === transitionName.toLowerCase(),
      );

      if (!match) {
        const available = result.transitions
          .map((t) => `"${t.name}"`)
          .join(", ");
        throw new Error(
          `Transition "${transitionName}" not found for ${key}. Available: ${available}`,
        );
      }

      await this.request(
        "POST",
        `/rest/api/3/issue/${encodeURIComponent(key)}/transitions`,
        { transition: { id: match.id } },
      );
    } catch (err) {
      if (
        err instanceof Error &&
        err.message.startsWith(`Transition "`)
      ) {
        throw err;
      }
      throw new Error(
        `Failed to transition ${key} to "${transitionName}": ${err instanceof Error ? err.message : String(err)}`,
      );
    }
  }
}
