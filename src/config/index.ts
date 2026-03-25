import fs from "node:fs";
import path from "node:path";
import yaml from "js-yaml";
import { appConfigSchema } from "./schema.js";
import { getDefaultLanguagePlugins } from "./defaults.js";
import type { AppConfig, LanguagePlugin, ServiceMapping } from "../types.js";

/**
 * Recursively resolve ${ENV_VAR} references in config values.
 * Unresolved vars become empty strings — Zod validation catches
 * missing required credentials.
 */
function resolveEnvVars(obj: unknown): unknown {
  if (typeof obj === "string") {
    return obj.replace(/\$\{(\w+)\}/g, (_, key: string) => process.env[key] ?? "");
  }
  if (Array.isArray(obj)) {
    return obj.map(resolveEnvVars);
  }
  if (obj !== null && typeof obj === "object") {
    return Object.fromEntries(
      Object.entries(obj).map(([k, v]) => [k, resolveEnvVars(v)]),
    );
  }
  return obj;
}

/**
 * Load and validate the main config file.
 * Steps: read YAML -> resolve env vars -> validate with Zod.
 */
export function loadConfig(configPath: string): AppConfig {
  if (!fs.existsSync(configPath)) {
    throw new Error(`Config file not found: ${configPath}`);
  }
  const raw = fs.readFileSync(configPath, "utf-8");
  const parsed = yaml.load(raw);
  const resolved = resolveEnvVars(parsed);
  const result = appConfigSchema.safeParse(resolved);

  if (!result.success) {
    const issues = result.error.issues
      .map((i) => `  ${i.path.join(".")}: ${i.message}`)
      .join("\n");
    throw new Error(`Config validation failed:\n${issues}`);
  }

  return result.data as AppConfig;
}

/**
 * Load language plugins from languages.yml.
 * Falls back to built-in defaults if the file is missing.
 */
export function loadLanguagePlugins(
  configDir: string,
): Record<string, LanguagePlugin> {
  const filePath = path.join(configDir, "languages.yml");
  if (!fs.existsSync(filePath)) {
    return getDefaultLanguagePlugins();
  }

  const raw = fs.readFileSync(filePath, "utf-8");
  const parsed = yaml.load(raw) as Record<string, unknown> | null;

  if (!parsed || typeof parsed !== "object" || !("languages" in parsed)) {
    return getDefaultLanguagePlugins();
  }

  return (parsed as { languages: Record<string, LanguagePlugin> }).languages;
}

/**
 * Load service map from service-map.yml.
 * Returns empty array if file is missing.
 */
export function loadServiceMap(configDir: string): ServiceMapping[] {
  const filePath = path.join(configDir, "service-map.yml");
  if (!fs.existsSync(filePath)) {
    return [];
  }

  const raw = fs.readFileSync(filePath, "utf-8");
  const parsed = yaml.load(raw) as Record<string, unknown> | null;

  if (!parsed || typeof parsed !== "object" || !("mappings" in parsed)) {
    return [];
  }

  return (parsed as { mappings: ServiceMapping[] }).mappings;
}
