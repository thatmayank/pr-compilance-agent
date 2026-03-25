import type Anthropic from "@anthropic-ai/sdk";
import type { SharedContext } from "../types.js";

/**
 * Shape of a single extracted review pattern.
 */
export interface ExtractedPattern {
  type:
    | "design"
    | "correctness"
    | "style"
    | "security"
    | "testing"
    | "performance"
    | "other";
  description: string;
  suggested_check: string;
  language: string | null;
}

const EXTRACTION_SYSTEM_PROMPT = `Analyze these code review comments and extract recurring patterns.
For each distinct piece of feedback, output JSON (no markdown fences):
{"patterns": [{"type": "design|correctness|style|security|testing|performance|other", "description": "what the reviewer is asking for", "suggested_check": "what to look for in future PRs", "language": "java|typescript|sql|etc or null"}]}

Rules:
- Only extract actionable patterns, not conversational comments like "LGTM", "nice work", or "looks good".
- Merge similar comments into a single pattern.
- Keep descriptions concise (1-2 sentences).
- suggested_check should be a concrete, automatable check description.
- If a comment is about a specific library or framework, include it in the description.`;

/**
 * Use Claude to analyze reviewer comments and extract actionable patterns.
 *
 * Returns an empty array if Claude's response can't be parsed.
 */
export async function extractPatternsFromComments(
  ctx: SharedContext,
  commentTexts: string[],
): Promise<ExtractedPattern[]> {
  if (commentTexts.length === 0) return [];

  const { claude, config, logger } = ctx;

  try {
    const response: Anthropic.Message = await claude.messages.create({
      model: config.integrations.claude.default_model,
      max_tokens: 2000,
      system: EXTRACTION_SYSTEM_PROMPT,
      messages: [
        { role: "user", content: JSON.stringify(commentTexts) },
      ],
    });

    const text = response.content
      .filter((block): block is Anthropic.TextBlock => block.type === "text")
      .map((block) => block.text)
      .join("");

    // Strip markdown fences if present
    let cleaned = text.trim();
    if (cleaned.startsWith("```")) {
      const nl = cleaned.indexOf("\n");
      if (nl !== -1) cleaned = cleaned.slice(nl + 1);
    }
    if (cleaned.endsWith("```")) {
      cleaned = cleaned.slice(0, -3).trim();
    }

    const parsed = JSON.parse(cleaned) as {
      patterns?: ExtractedPattern[];
    };
    return parsed.patterns ?? [];
  } catch (err) {
    logger.warn(
      { err },
      "Failed to extract review patterns from comments",
    );
    return [];
  }
}
