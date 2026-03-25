import type { DiffFile } from "../../types.js";

/**
 * Map file extensions to language plugin names.
 * Keys must match the language keys in config/languages.yml and defaults.ts.
 */
const EXT_TO_LANGUAGE: Record<string, string> = {
  // Java
  ".java": "java",

  // TypeScript
  ".ts": "typescript",
  ".tsx": "typescript",

  // JavaScript
  ".js": "javascript",
  ".jsx": "javascript",
  ".mjs": "javascript",
  ".cjs": "javascript",

  // Python
  ".py": "python",

  // SQL
  ".sql": "sql",

  // YAML / K8s / Config
  ".yml": "yaml_config",
  ".yaml": "yaml_config",

  // CSS
  ".css": "css",
  ".scss": "css",
  ".less": "css",

  // Other languages (no built-in plugin, but detected for context)
  ".html": "html",
  ".xml": "xml",
  ".json": "json",
  ".kt": "kotlin",
  ".go": "go",
  ".rs": "rust",
  ".rb": "ruby",
  ".php": "php",
  ".swift": "swift",
  ".sh": "shell",
  ".bash": "shell",
  ".tf": "terraform",
  ".proto": "protobuf",
};

/**
 * Detect unique languages present in a set of diff files.
 * Skips generated and binary files since they don't need review.
 */
export function detectLanguages(files: DiffFile[]): string[] {
  const langs = new Set<string>();

  for (const file of files) {
    if (file.isGenerated || file.isBinary) continue;

    const lastDot = file.path.lastIndexOf(".");
    if (lastDot === -1) continue;

    const ext = file.path.slice(lastDot).toLowerCase();
    const lang = EXT_TO_LANGUAGE[ext];
    if (lang) langs.add(lang);
  }

  return Array.from(langs);
}
