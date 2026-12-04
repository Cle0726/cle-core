import { describe, expect, it } from "vitest";
import {
  buildCatalogConnectorConfig,
  buildCustomConnectorConfig,
  CONNECTOR_RECIPES,
  describeConnectorServerState,
  deriveConnectorNameStem,
  isValidConnectorName,
  parseConnectorEnvText,
  recipeForServer,
  resolveConnectorSaveName,
  uniqueConnectorName,
} from "./index.ts";

describe("CONNECTOR_RECIPES", () => {
  it("lists the four built-in recipes in grid order", () => {
    expect(CONNECTOR_RECIPES.map((r) => r.id)).toEqual(["github", "notion", "files", "custom"]);
  });
});

describe("recipeForServer", () => {
  it("matches a server by its exact recipe id", () => {
    expect(recipeForServer({ name: "github" }).id).toBe("github");
  });

  it("strips a disambiguation suffix before matching", () => {
    expect(recipeForServer({ name: "notion-2" }).id).toBe("notion");
    expect(recipeForServer({ name: "files-13" }).id).toBe("files");
  });

  it("falls back to the last recipe (custom) when nothing matches", () => {
    expect(recipeForServer({ name: "my-tools" }).id).toBe("custom");
  });
});

describe("uniqueConnectorName", () => {
  it("returns the base name unchanged when it is free", () => {
    expect(uniqueConnectorName("github", [])).toBe("github");
  });

  it("appends -2, -3, ... until a free name is found", () => {
    const existing = [{ name: "github" }, { name: "github-2" }];
    expect(uniqueConnectorName("github", existing)).toBe("github-3");
  });
});

describe("describeConnectorServerState", () => {
  it("reports off when the server is disabled, regardless of probe", () => {
    expect(describeConnectorServerState({ enabled: false }, { ok: true, tools: 3 })).toEqual({
      state: "off",
    });
  });

  it("reports on with tool count when the last probe succeeded", () => {
    expect(describeConnectorServerState({ enabled: true }, { ok: true, tools: 5 })).toEqual({
      state: "on",
      toolCount: 5,
    });
  });

  it("defaults the tool count to 0 when the probe omits it", () => {
    expect(describeConnectorServerState({ enabled: true }, { ok: true })).toEqual({
      state: "on",
      toolCount: 0,
    });
  });

  it("reports bad when the last probe failed", () => {
    expect(describeConnectorServerState({ enabled: true }, { ok: false })).toEqual({
      state: "bad",
    });
  });

  it("reports idle when there has been no probe yet", () => {
    expect(describeConnectorServerState({ enabled: true }, undefined)).toEqual({ state: "idle" });
  });
});

describe("isValidConnectorName", () => {
  it("accepts letters, digits, hyphen and underscore up to 64 chars", () => {
    expect(isValidConnectorName("my-tools_1")).toBe(true);
  });

  it("rejects a name starting with a symbol", () => {
    expect(isValidConnectorName("-my-tools")).toBe(false);
  });

  it("rejects a name over 64 characters", () => {
    expect(isValidConnectorName("a".repeat(65))).toBe(false);
  });

  it("rejects an empty name", () => {
    expect(isValidConnectorName("")).toBe(false);
  });
});

describe("parseConnectorEnvText", () => {
  it("parses one KEY=VALUE pair per line", () => {
    expect(parseConnectorEnvText("A=1\nB=two")).toEqual({ A: "1", B: "two" });
  });

  it("skips blank lines", () => {
    expect(parseConnectorEnvText("A=1\n\n\nB=2")).toEqual({ A: "1", B: "2" });
  });

  it("returns an empty object for blank input", () => {
    expect(parseConnectorEnvText("   \n  ")).toEqual({});
  });

  it("keeps everything after the first = as the value", () => {
    expect(parseConnectorEnvText("URL=https://x/y=z")).toEqual({ URL: "https://x/y=z" });
  });

  it("throws when a non-blank line has no =", () => {
    expect(() => parseConnectorEnvText("NOPE")).toThrow("KEY=VALUE");
  });

  it("throws when = is the first character", () => {
    expect(() => parseConnectorEnvText("=value")).toThrow("KEY=VALUE");
  });
});

describe("buildCustomConnectorConfig", () => {
  const base = { jsonText: "", command: "", argsText: "", envText: "", url: "", authToken: "" };

  it("parses a pasted JSON blob when present", () => {
    const config = buildCustomConnectorConfig({ ...base, jsonText: '{"command":"npx"}' });
    expect(config).toEqual({ command: "npx" });
  });

  it("throws a friendly error for invalid JSON", () => {
    expect(() => buildCustomConnectorConfig({ ...base, jsonText: "{not json" })).toThrow(
      "有效的 JSON",
    );
  });

  it("builds a local-command config with split args and env", () => {
    const config = buildCustomConnectorConfig({
      ...base,
      command: "npx",
      argsText: "-y  tool",
      envText: "A=1\nB=2",
    });
    expect(config).toEqual({ command: "npx", args: ["-y", "tool"], env: { A: "1", B: "2" } });
  });

  it("omits env entirely when no pairs are given", () => {
    const config = buildCustomConnectorConfig({ ...base, command: "npx" });
    expect(config).toEqual({ command: "npx", args: [] });
  });

  it("builds a remote-URL config with a bearer token", () => {
    const config = buildCustomConnectorConfig({
      ...base,
      url: "https://example.com/mcp",
      authToken: "secret",
    });
    expect(config).toEqual({
      url: "https://example.com/mcp",
      transport: "streamable-http",
      headers: { Authorization: "Bearer secret" },
    });
  });

  it("omits headers when no token is given", () => {
    const config = buildCustomConnectorConfig({ ...base, url: "https://example.com/mcp" });
    expect(config).toEqual({ url: "https://example.com/mcp", transport: "streamable-http" });
  });

  it("throws when the URL branch has no http(s) URL", () => {
    expect(() => buildCustomConnectorConfig(base)).toThrow("服务地址");
  });
});

describe("buildCatalogConnectorConfig", () => {
  const githubRecipe = CONNECTOR_RECIPES[0]!;
  const filesRecipe = CONNECTOR_RECIPES[2]!;
  const notionRecipe = CONNECTOR_RECIPES[1]!;

  it("throws when the catalog item has not loaded yet", () => {
    expect(() => buildCatalogConnectorConfig(githubRecipe, undefined, {})).toThrow("稍等再试");
  });

  it("deep clones the catalog item's base config", () => {
    const item = { id: "notion", config: { foo: "bar" } };
    const config = buildCatalogConnectorConfig(notionRecipe, item, {});
    expect(config).toEqual({ foo: "bar" });
    expect(config).not.toBe(item.config);
  });

  it("adds a bearer-token header for the token recipe", () => {
    const item = { id: "github", config: {} };
    const config = buildCatalogConnectorConfig(githubRecipe, item, { token: "ghp_abc" });
    expect(config).toEqual({ headers: { Authorization: "Bearer ghp_abc" } });
  });

  it("throws when the token recipe has no token", () => {
    const item = { id: "github", config: {} };
    expect(() => buildCatalogConnectorConfig(githubRecipe, item, {})).toThrow("GitHub 令牌");
  });

  it("appends the chosen folder path to args for the folder recipe", () => {
    const item = { id: "files", config: { args: ["--read-only"] } };
    const config = buildCatalogConnectorConfig(filesRecipe, item, { folder: "/Users/me/docs" });
    expect(config).toEqual({ args: ["--read-only", "/Users/me/docs"] });
  });

  it("throws when the folder recipe has no absolute path", () => {
    const item = { id: "files", config: { args: [] } };
    expect(() => buildCatalogConnectorConfig(filesRecipe, item, { folder: "docs" })).toThrow(
      "选一个文件夹",
    );
  });
});

describe("deriveConnectorNameStem", () => {
  const customRecipe = CONNECTOR_RECIPES[3]!;
  const githubRecipe = CONNECTOR_RECIPES[0]!;

  it("uses the recipe id outright for a non-custom recipe", () => {
    expect(deriveConnectorNameStem(githubRecipe, {})).toBe("github");
  });

  it("derives the stem from the URL's second-level domain", () => {
    expect(deriveConnectorNameStem(customRecipe, { url: "https://api.example.com/mcp" })).toBe(
      "example",
    );
  });

  it("falls back to the command basename when there is no URL", () => {
    expect(deriveConnectorNameStem(customRecipe, { command: "C:\\tools\\my-cli.exe" })).toBe(
      "my-cli",
    );
  });

  it("falls back to 'service' when nothing is derivable", () => {
    expect(deriveConnectorNameStem(customRecipe, {})).toBe("service");
  });

  it("strips characters outside [a-z0-9_-] and lowercases", () => {
    expect(deriveConnectorNameStem(customRecipe, { command: "My Tool!!.exe" })).toBe("mytool");
  });
});

describe("resolveConnectorSaveName", () => {
  it("uses the typed name when it is valid and free", () => {
    expect(resolveConnectorSaveName("my-tools", "service", [])).toBe("my-tools");
  });

  it("falls back to the derived stem when nothing was typed", () => {
    expect(resolveConnectorSaveName("", "github", [])).toBe("github");
  });

  it("disambiguates against existing servers", () => {
    expect(resolveConnectorSaveName("", "github", [{ name: "github" }])).toBe("github-2");
  });

  it("rejects an invalid typed name", () => {
    expect(() => resolveConnectorSaveName("!!!", "github", [])).toThrow("字母、数字");
  });
});
