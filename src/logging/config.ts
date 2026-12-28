// Logging config helpers read and normalize logger configuration.
import fs from "node:fs";
import { isRecord as isObjectRecord } from "@openclaw/normalization-core/record-coerce";
import JSON5 from "json5";
import { getCommandPathWithRootOptions } from "../cli/argv.js";
import { resolveConfigPath } from "../config/paths.js";
import type { OpenClawConfig } from "../config/types.openclaw.js";

// Lightweight logging-config reader used before the full config runtime is safe to load.
type LoggingConfig = OpenClawConfig["logging"];

let cachedLoggingConfig:
  | {
      path: string;
      logging: LoggingConfig | undefined;
    }
  | undefined;

const CONFIG_PATH_TTL_MS = 1_000;
const CONFIG_PATH_ENV_KEYS = [
  "OPENCLAW_CONFIG_PATH",
  "OPENCLAW_STATE_DIR",
  "OPENCLAW_HOME",
  "OPENCLAW_TEST_FAST",
  "HOME",
  "USERPROFILE",
] as const;

let recentConfigPath: { env: (string | undefined)[]; resolvedAt: number; path: string } | undefined;

/** Every log line asks for the path several times, and each lookup probes a list of files. */
function resolveRecentConfigPath(): string {
  const env = CONFIG_PATH_ENV_KEYS.map((key) => process.env[key]);
  const now = Date.now();
  const recent = recentConfigPath;
  if (
    recent &&
    now >= recent.resolvedAt &&
    now - recent.resolvedAt < CONFIG_PATH_TTL_MS &&
    env.every((value, index) => value === recent.env[index])
  ) {
    return recent.path;
  }
  const path = resolveConfigPath();
  recentConfigPath = { env, resolvedAt: now, path };
  return path;
}

/** Avoids config reads that can mutate or validate config while schema/config commands run. */
export function shouldSkipMutatingLoggingConfigRead(argv: string[] = process.argv): boolean {
  const [primary, secondary] = getCommandPathWithRootOptions(argv, 2);
  return primary === "config" && (secondary === "schema" || secondary === "validate");
}

/** Reads the logging block from config, caching by resolved config path. */
export function readLoggingConfig(): LoggingConfig | undefined {
  if (shouldSkipMutatingLoggingConfigRead()) {
    return undefined;
  }
  try {
    const configPath = resolveRecentConfigPath();
    if (cachedLoggingConfig?.path === configPath) {
      return cachedLoggingConfig.logging;
    }
    if (!fs.existsSync(configPath)) {
      return undefined;
    }
    // JSON5 mirrors the main config parser while keeping this early logger path dependency-light.
    const parsed = JSON5.parse(fs.readFileSync(configPath, "utf8"));
    const logging = isObjectRecord(parsed) ? parsed.logging : undefined;
    const resolved = isObjectRecord(logging) ? (logging as LoggingConfig) : undefined;
    cachedLoggingConfig = {
      path: configPath,
      logging: resolved,
    };
    return resolved;
  } catch {
    return undefined;
  }
}
