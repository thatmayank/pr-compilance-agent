import type { LintSuppression } from "../../types.js";

/**
 * Patterns that detect lint suppression comments across languages.
 * Each entry has a regex (applied per-line) and a human-readable type.
 *
 * The first capture group should contain the rule name(s) being suppressed.
 * If no capture group matches, the rule is recorded as "all".
 */
const SUPPRESSION_PATTERNS: ReadonlyArray<{
  regex: RegExp;
  type: string;
}> = [
  // JavaScript / TypeScript: // eslint-disable-next-line no-eval
  { regex: /\/\/\s*eslint-disable(?:-next-line)?(?:\s+(.+))?/, type: "eslint-disable" },

  // Python: # noqa: E501,W503
  { regex: /#\s*noqa(?::?\s*(.+))?/, type: "noqa" },

  // Go: // nolint:errcheck
  { regex: /\/\/\s*nolint(?::(.+))?/, type: "nolint" },

  // Java: @SuppressWarnings("unchecked")
  { regex: /@SuppressWarnings\s*\(\s*"([^"]+)"\s*\)/, type: "SuppressWarnings" },

  // CSS: /* stylelint-disable color-no-invalid-hex */
  { regex: /\/\*\s*stylelint-disable(?:\s+(.+))?\s*\*\//, type: "stylelint-disable" },

  // Terraform: // tflint-ignore: aws_instance_invalid_type
  { regex: /\/\/\s*tflint-ignore:\s*(.+)/, type: "tflint-ignore" },

  // IntelliJ: // noinspection SqlResolve
  { regex: /\/\/\s*noinspection\s+(\w+)/, type: "noinspection" },
];

/**
 * Scan the raw unified diff for NEW lines (additions) that contain lint
 * suppression comments.
 *
 * Only lines starting with "+" (excluding the "+++ b/..." header) are
 * checked, because we only care about suppressions added in this PR —
 * existing suppressions in unchanged code are not flagged.
 *
 * Line numbers are tracked from hunk headers (@@ -a,b +c,d @@) so
 * reported line numbers correspond to the new file, not the diff itself.
 */
export function findLintSuppressions(diffRaw: string): LintSuppression[] {
  const suppressions: LintSuppression[] = [];
  const fileBlocks = diffRaw.split(/^diff --git /m).filter(Boolean);

  for (const block of fileBlocks) {
    const pathMatch = block.match(/b\/(.+?)[\s\n]/);
    if (!pathMatch) continue;
    const filePath = pathMatch[1];

    const lines = block.split("\n");
    let lineNum = 0;

    for (const line of lines) {
      // Track hunk position from @@ headers
      const hunkMatch = line.match(/^@@ -\d+(?:,\d+)? \+(\d+)/);
      if (hunkMatch) {
        lineNum = parseInt(hunkMatch[1], 10) - 1; // -1 because we increment before checking
        continue;
      }

      // Only inspect added lines
      if (!line.startsWith("+") || line.startsWith("+++")) continue;

      lineNum++;
      const content = line.slice(1); // Strip the leading "+"

      for (const pattern of SUPPRESSION_PATTERNS) {
        const match = pattern.regex.exec(content);
        if (match) {
          suppressions.push({
            file: filePath,
            line: lineNum,
            rule: match[1]?.trim() || "all",
            type: pattern.type,
            content: content.trim(),
          });
        }
      }
    }
  }

  return suppressions;
}
