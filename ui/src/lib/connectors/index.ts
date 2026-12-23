// Pure Pinkie connector-panel helpers (K6-14, laolao-capabilities.js connector piece).
//
// Ported 1:1 from the Pinkie injection's connector-recipe list and connect-sheet
// logic: deciding a connect config from form input, deriving/validating a unique
// server name, and summarizing a server row's state. No DOM, no gateway calls,
// no window globals: the caller supplies the catalog item / existing server list
// and reads the result back into its own request/render loop.

export type ConnectorRecipeKind = "token" | "oauth" | "folder" | "custom";

export interface ConnectorRecipe {
  id: string;
  title: string;
  kind: ConnectorRecipeKind;
}

export interface ConnectorServerSummary {
  name: string;
  enabled?: boolean;
}

export interface ConnectorCatalogItem {
  id: string;
  source?: string;
  config: Record<string, unknown>;
}

/** Built-in connector recipes, in the order the recipe grid renders them. */
export const CONNECTOR_RECIPES: readonly ConnectorRecipe[] = Object.freeze([
  { id: "github", title: "GitHub", kind: "token" },
  { id: "notion", title: "Notion", kind: "oauth" },
  { id: "files", title: "本地资料夹", kind: "folder" },
  { id: "custom", title: "其他服务", kind: "custom" },
]);

/**
 * Matches a saved server to the recipe it was created from, by stripping a
 * trailing "-<n>" disambiguation suffix off its name. Falls back to the last
 * recipe (the open-ended "custom" recipe) when nothing matches.
 */
export function recipeForServer(
  server: Pick<ConnectorServerSummary, "name">,
  recipes: readonly ConnectorRecipe[] = CONNECTOR_RECIPES,
): ConnectorRecipe {
  const base = server.name.replace(/-\d+$/, "");
  return recipes.find((recipe) => recipe.id === base) ?? recipes[recipes.length - 1]!;
}

/** Appends "-2", "-3", … to `base` until the name is not already taken. */
export function uniqueConnectorName(
  base: string,
  existing: readonly Pick<ConnectorServerSummary, "name">[],
): string {
  let name = base;
  let suffix = 2;
  while (existing.some((server) => server.name === name)) {
    name = `${base}-${suffix}`;
    suffix += 1;
  }
  return name;
}

export type ConnectorServerState = "off" | "on" | "bad" | "idle";

export interface ConnectorProbeResult {
  ok: boolean;
  tools?: number;
}

export interface ConnectorServerStateInfo {
  state: ConnectorServerState;
  toolCount?: number;
}

/** Maps a server's enabled flag plus its last probe result onto a state badge. */
export function describeConnectorServerState(
  server: Pick<ConnectorServerSummary, "enabled">,
  probe: ConnectorProbeResult | undefined,
): ConnectorServerStateInfo {
  if (server.enabled === false) {
    return { state: "off" };
  }
  if (probe?.ok) {
    return { state: "on", toolCount: probe.tools ?? 0 };
  }
  if (probe) {
    return { state: "bad" };
  }
  return { state: "idle" };
}

const CONNECTOR_NAME_PATTERN = /^[a-z0-9][a-z0-9_-]{0,63}$/i;

/** A typed server name must be 1-64 letters/digits/hyphen/underscore, starting alnum. */
export function isValidConnectorName(name: string): boolean {
  return CONNECTOR_NAME_PATTERN.test(name);
}

/** Parses "KEY=VALUE" lines (one per row) into an env object. Blank rows are skipped. */
export function parseConnectorEnvText(text: string): Record<string, string> {
  const pairs = text
    .split("\n")
    .map((row) => row.trim())
    .filter(Boolean)
    .map((row): [string, string] => {
      const splitAt = row.indexOf("=");
      if (splitAt < 1) {
        throw new Error("环境变量一行一个，写成 KEY=VALUE。");
      }
      return [row.slice(0, splitAt).trim(), row.slice(splitAt + 1).trim()];
    });
  return Object.fromEntries(pairs);
}

export interface BuildCustomConnectorConfigInput {
  jsonText: string;
  command: string;
  argsText: string;
  envText: string;
  url: string;
  authToken: string;
}

/**
 * Builds the MCP server config for the open-ended "custom" recipe: a pasted
 * JSON blob wins outright; otherwise a local command (+ args/env) or a remote
 * URL (+ optional bearer token), matching the original form's three-way branch.
 */
export function buildCustomConnectorConfig(
  input: BuildCustomConnectorConfigInput,
): Record<string, unknown> {
  const json = input.jsonText.trim();
  if (json) {
    try {
      const parsed: unknown = JSON.parse(json);
      if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
        return parsed as Record<string, unknown>;
      }
    } catch {
      // Syntax errors and non-object payloads share the same form feedback.
    }
    throw new Error("这段配置不是有效的 JSON。");
  }
  const command = input.command.trim();
  if (command) {
    const config: Record<string, unknown> = {
      command,
      args: input.argsText.trim() ? input.argsText.trim().split(/\s+/) : [],
    };
    const env = parseConnectorEnvText(input.envText);
    if (Object.keys(env).length > 0) {
      config.env = env;
    }
    return config;
  }
  const url = input.url.trim();
  if (!/^https?:\/\//.test(url)) {
    throw new Error("填一下服务地址。");
  }
  const config: Record<string, unknown> = { url, transport: "streamable-http" };
  const authToken = input.authToken.trim();
  if (authToken) {
    config.headers = { Authorization: `Bearer ${authToken}` };
  }
  return config;
}

export interface BuildCatalogConnectorConfigInput {
  token?: string;
  folder?: string;
}

/**
 * Builds the MCP server config for a catalog recipe (github/notion/files): a
 * deep clone of the catalog item's base config, patched with the recipe's
 * single required field (bearer token or read-only folder path).
 */
export function buildCatalogConnectorConfig(
  recipe: ConnectorRecipe,
  item: ConnectorCatalogItem | undefined,
  input: BuildCatalogConnectorConfigInput,
): Record<string, unknown> {
  if (!item) {
    throw new Error("列表还没读到，稍等再试。");
  }
  const config = structuredClone(item.config);
  if (recipe.kind === "token") {
    const token = input.token?.trim();
    if (!token) {
      throw new Error("贴一下你的 GitHub 令牌。");
    }
    config.headers = { Authorization: `Bearer ${token}` };
  }
  if (recipe.kind === "folder") {
    const folder = input.folder?.trim();
    if (!folder || !folder.startsWith("/")) {
      throw new Error("选一个文件夹，或者贴完整路径。");
    }
    const existingArgs = Array.isArray(config.args) ? (config.args as unknown[]) : [];
    config.args = [...existingArgs, folder];
  }
  return config;
}

/**
 * Derives the default name stem for a saved server: the recipe id for a
 * catalog recipe, or (for "custom") the config's URL second-level domain,
 * falling back to the launch command's basename, falling back to "service".
 */
export function deriveConnectorNameStem(
  recipe: ConnectorRecipe,
  config: Record<string, unknown>,
): string {
  if (recipe.kind !== "custom") {
    return recipe.id;
  }
  let host: string;
  try {
    host =
      typeof config.url === "string" && config.url
        ? (new URL(config.url).hostname.split(".").slice(-2, -1)[0] ?? "")
        : "";
  } catch {
    host = "";
  }
  const command = typeof config.command === "string" ? config.command : "";
  const commandStem = command
    ? (command
        .replace(/\.(cmd|exe|bat)$/i, "")
        .split(/[\\/]/)
        .pop() ?? "")
    : "";
  const stem = host || commandStem;
  return (
    (stem || "service")
      .toLowerCase()
      .replace(/[^a-z0-9_-]/g, "")
      .slice(0, 40) || "service"
  );
}

/**
 * Resolves the final name to save a connector under: the user's typed name
 * (validated) if given, otherwise the derived stem, disambiguated against the
 * existing server list.
 */
export function resolveConnectorSaveName(
  typedName: string,
  nameStem: string,
  existing: readonly Pick<ConnectorServerSummary, "name">[],
): string {
  const typed = typedName.trim();
  if (typed && !isValidConnectorName(typed)) {
    throw new Error("名称请用 1–64 个字母、数字、短横线或下划线。");
  }
  return uniqueConnectorName(typed || nameStem, existing);
}
