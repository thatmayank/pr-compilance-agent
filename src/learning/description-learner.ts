/**
 * Compare auto-generated description with the final human-edited version.
 *
 * Returns a simple line-level diff showing what was added by humans.
 * This is used to improve future auto-generated descriptions by learning
 * what patterns humans consistently add or change.
 */
export function computeDescriptionDiff(
  original: string,
  edited: string,
): string {
  if (!original || !edited) return "No comparison available";
  if (original === edited) return "No edits made";

  const origLines = new Set(
    original
      .split("\n")
      .map((l) => l.trim())
      .filter(Boolean),
  );

  const editedLines = edited
    .split("\n")
    .map((l) => l.trim())
    .filter(Boolean);

  const added = editedLines.filter((l) => !origLines.has(l));
  const removedSet = new Set(editedLines);
  const removed = [...origLines].filter((l) => !removedSet.has(l));

  const parts: string[] = [];

  if (added.length > 0) {
    parts.push(`+++ Added by human:\n${added.join("\n")}`);
  }
  if (removed.length > 0) {
    parts.push(`--- Removed by human:\n${removed.join("\n")}`);
  }

  return parts.length > 0 ? parts.join("\n\n") : "No significant edits";
}
