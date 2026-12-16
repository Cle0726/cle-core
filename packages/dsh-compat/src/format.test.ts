// Tests the install preview and tool catalog text formatting.
import { describe, expect, it } from "vitest";
import { formatInstallPreview, formatToolCatalog } from "./format.js";
import type { ToolSummary } from "./host.js";
import type { InstallPreview } from "./manager.js";

function makePreview(
  inspection: Record<string, unknown> = {},
  preview: Record<string, unknown> = {},
): InstallPreview {
  return {
    id: "demo",
    sourceSpec: "npm:demo",
    source: {
      kind: "npm",
      name: "demo",
      version: "1.0.0",
      integrity: "sha512-abcdefghijklmnopqrstuvwxyz",
      tarball: "u",
    },
    requiredPermissions: [],
    alreadyInstalled: false,
    expiresAt: "2030-01-01T00:00:00Z",
    inspection: {
      packageName: "demo-plugin",
      version: "1.0.0",
      description: "",
      license: "MIT",
      entry: "lib/index.js",
      files: [],
      totalBytes: 0,
      requiredServices: [],
      optionalServices: [],
      hostEvents: [],
      hasClientPart: false,
      permissions: { credentials: [], filesystem: [], network: [], exec: [] },
      tools: [],
      supported: true,
      refusals: [],
      notes: [],
      ...inspection,
    },
    ...preview,
  } as unknown as InstallPreview;
}

describe("formatInstallPreview", () => {
  it("renders header fields and the supported marker", () => {
    const text = formatInstallPreview(makePreview({ description: "一个插件" }));
    expect(text).toContain("社区插件：demo-plugin 1.0.0（编号 demo）");
    expect(text).toContain("说明：一个插件");
    expect(text).toContain("来源：npm demo@1.0.0（sha512-abcdefghijklmnopq…）");
    expect(text).toContain("许可证：MIT");
    expect(text).toContain("入口：lib/index.js");
    expect(text).toContain("需要的宿主服务：（无）");
    expect(text).toContain("✓ 是工具类插件，可以安装。");
  });

  it("omits description and falls back for missing license, entry and version", () => {
    const text = formatInstallPreview(makePreview({ version: "", license: "", entry: "" }));
    expect(text).not.toContain("说明：");
    expect(text).toContain("社区插件：demo-plugin（编号 demo）");
    expect(text).toContain("许可证：未声明");
    expect(text).toContain("入口：（无）");
  });

  it("joins required services with the Chinese separator", () => {
    const text = formatInstallPreview(makePreview({ requiredServices: ["http", "tools"] }));
    expect(text).toContain("需要的宿主服务：http、tools");
  });

  it("lists refusals for unsupported plugins", () => {
    const text = formatInstallPreview(
      makePreview({ supported: false, refusals: ["原因甲", "原因乙"] }),
    );
    expect(text).toContain("✗ 不支持，不能安装：");
    expect(text).toContain("  - 原因甲");
    expect(text).toContain("  - 原因乙");
    expect(text).not.toContain("可以安装");
  });

  it("reports already installed plugins", () => {
    const text = formatInstallPreview(makePreview({}, { alreadyInstalled: true }));
    expect(text).toContain("✗ demo 已经装过了。");
    expect(text).not.toContain("可以安装");
  });

  it("prints notes", () => {
    expect(formatInstallPreview(makePreview({ notes: ["备注一"] }))).toContain("  · 备注一");
  });

  it("states no permissions found when none are flagged", () => {
    expect(formatInstallPreview(makePreview())).toContain("权限：静态检查没有发现");
  });

  it("lists flagged permissions with file:line evidence and omits line 0", () => {
    const text = formatInstallPreview(
      makePreview({
        permissions: {
          credentials: [],
          filesystem: [{ file: "a.js", line: 3, text: "fs.readFile" }],
          network: [{ file: "b.js", line: 0, text: "fetch" }],
          exec: [],
        },
      }),
    );
    expect(text).toContain("⚠ 权限提示");
    expect(text).toContain("[filesystem]");
    expect(text).toContain("a.js:3  fs.readFile");
    expect(text).toContain("[network]");
    expect(text).toContain("b.js  fetch");
    expect(text).not.toContain("b.js:0");
    expect(text).not.toContain("[exec]");
  });

  it("formats file sizes, code markers and truncated sha256", () => {
    const sha = "0123456789abcdef0123";
    const text = formatInstallPreview(
      makePreview({
        totalBytes: 3 * 1024 * 1024,
        files: [
          { path: "index.js", size: 512, sha256: sha },
          { path: "big.mjs", size: 2048, sha256: sha },
          { path: "data.json", size: 5 * 1024 * 1024, sha256: sha },
        ],
      }),
    );
    expect(text).toContain("文件（3 个，共 3.0 MB）：");
    expect(text).toContain("index.js  512 B  sha256:0123456789ab  [代码]");
    expect(text).toContain("big.mjs  2.0 KB  sha256:0123456789ab  [代码]");
    expect(text).toContain("data.json  5.0 MB  sha256:0123456789ab");
    expect(text).not.toContain("data.json  5.0 MB  sha256:0123456789ab  [代码]");
  });

  it("caps the file list at 60 and reports the remainder", () => {
    const files = Array.from({ length: 65 }, (_, i) => ({
      path: `f${i}.txt`,
      size: 1,
      sha256: "x",
    }));
    const text = formatInstallPreview(makePreview({ files }));
    expect(text).toContain("f59.txt");
    expect(text).not.toContain("f60.txt");
    expect(text).toContain("…还有 5 个文件");
  });

  it("describes github sources with an optional subdir", () => {
    const text = formatInstallPreview(
      makePreview(
        {},
        { source: { kind: "github", repo: "o/r", commit: "abc", subdir: "pkg", url: "u" } },
      ),
    );
    expect(text).toContain("GitHub o/r@abc（子目录 pkg）");
  });
});

describe("formatToolCatalog", () => {
  const tool = (over: Partial<ToolSummary> = {}): ToolSummary => ({
    id: "p/t",
    pluginId: "p",
    name: "t",
    description: "does  a\n thing",
    ...over,
  });

  it("always includes the header and collapses description whitespace", () => {
    const text = formatToolCatalog([tool()]);
    expect(text).toContain("可用工具：");
    expect(text).toContain("- p/t：does a thing");
  });

  it("inlines short parameter schemas", () => {
    const text = formatToolCatalog([tool({ parameters: { type: "object" } })]);
    expect(text).toContain('  参数：{"type":"object"}');
  });

  it("replaces long parameter schemas with a describe hint", () => {
    const text = formatToolCatalog([tool({ parameters: { blob: "x".repeat(1300) } })]);
    expect(text).toContain("参数：（较长，先用 describe: true 查询）");
    expect(text).not.toContain("xxxxxxxxxx");
  });

  it("truncates the catalog and reports how many tools were left out", () => {
    const tools = Array.from({ length: 200 }, (_, i) =>
      tool({ id: `p/t${i}`, name: `t${i}`, description: "d".repeat(300) }),
    );
    const text = formatToolCatalog(tools);
    expect(text).toMatch(/- …还有 \d+ 个工具，用 describe: true 查询/);
    expect(text.length).toBeLessThan(25_500);
  });

  it("handles an empty tool list", () => {
    expect(formatToolCatalog([])).toContain("可用工具：");
  });
});
