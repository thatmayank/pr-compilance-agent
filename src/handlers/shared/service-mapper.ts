import { minimatch } from "minimatch";
import type { ServiceMapping } from "../../types.js";

/**
 * Match changed file paths against service mapping definitions.
 *
 * Returns a deduplicated list of services affected by the changed files.
 * Each service appears at most once, even if multiple files match it.
 */
export function mapFilesToServices(
  changedFiles: string[],
  serviceMappings: ServiceMapping[],
): ServiceMapping[] {
  const matched = new Set<string>();
  const results: ServiceMapping[] = [];

  for (const file of changedFiles) {
    for (const mapping of serviceMappings) {
      if (matched.has(mapping.service)) continue;

      if (minimatch(file, mapping.path, { matchBase: true })) {
        matched.add(mapping.service);
        results.push(mapping);
      }
    }
  }

  return results;
}
