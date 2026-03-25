import { minimatch } from "minimatch";

export interface CodeOwnerRule {
  pattern: string;
  owners: string[];
}

/**
 * Parse a CODEOWNERS file into structured rules.
 *
 * Format (one rule per line):
 *   <glob-pattern>  @owner1  @owner2  ...
 *
 * Blank lines and lines starting with # are ignored.
 */
export function parseCodeOwners(content: string): CodeOwnerRule[] {
  return content
    .split("\n")
    .map((line) => line.trim())
    .filter((line) => line.length > 0 && !line.startsWith("#"))
    .map((line) => {
      const parts = line.split(/\s+/);
      return {
        pattern: parts[0],
        owners: parts.slice(1),
      };
    })
    .filter((rule) => rule.owners.length > 0);
}

/**
 * Given a CODEOWNERS file and a list of changed file paths, return
 * the set of required reviewer usernames.
 *
 * CODEOWNERS uses last-match-wins semantics (like .gitignore):
 * later rules override earlier ones. For each changed file we walk
 * the rules in reverse and take the first match. All matched owners
 * across all files are collected into a deduplicated set.
 */
export function getRequiredReviewers(
  codeownersContent: string,
  changedFiles: string[],
): string[] {
  const rules = parseCodeOwners(codeownersContent);
  if (rules.length === 0) return [];

  const ownerSet = new Set<string>();

  for (const file of changedFiles) {
    // Walk rules in reverse — last defined match wins for this file
    for (let i = rules.length - 1; i >= 0; i--) {
      if (minimatch(file, rules[i].pattern, { matchBase: true })) {
        for (const owner of rules[i].owners) {
          ownerSet.add(owner);
        }
        break;
      }
    }
  }

  return Array.from(ownerSet);
}
