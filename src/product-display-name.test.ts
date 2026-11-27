// K4: user-visible product name is "C.le."; technical names stay "openclaw".
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { formatCliBannerLine } from "./cli/banner.js";
import { formatCliParseErrorOutput } from "./cli/program/error-output.js";
import { DEFAULT_TAGLINE } from "./cli/tagline.js";
import { PRODUCT_DISPLAY_NAME } from "./product-display-name.js";

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const read = (rel: string) => fs.readFileSync(path.join(repoRoot, rel), "utf8");

describe("K4 display name", () => {
  it("is C.le. and has no trailing-dot technical use", () => {
    expect(PRODUCT_DISPLAY_NAME).toBe("C.le.");
  });

  it("shows C.le. in the banner, tagline and CLI parse errors", () => {
    const banner = formatCliBannerLine("9.9.9", {
      commit: "abc1234",
      env: { TERM: "xterm-256color" },
      isTty: true,
      platform: "linux",
      richTty: false,
      mode: "default",
    });
    expect(banner).toBe("C.le. 9.9.9 (abc1234) — All your chats, one C.le.");
    expect(DEFAULT_TAGLINE).not.toContain("OpenClaw");
    for (const raw of ["error: unknown command 'wat'", "error: unknown option '--wat'", "weird"]) {
      const out = formatCliParseErrorOutput(raw, { argv: ["node", "openclaw", "wat"] });
      expect(out.split("\n")[0]).toMatch(/^C\.le\. /);
      expect(out).not.toMatch(/(?<![\w.-])OpenClaw(?![\w-])/);
    }
  });

  it("prints C.le. <version> from the launcher --version fast path", () => {
    const result = spawnSync(process.execPath, [path.join(repoRoot, "openclaw.mjs"), "--version"], {
      cwd: repoRoot,
      encoding: "utf8",
      env: { ...process.env, OPENCLAW_CONTAINER: "" },
    });
    expect(result.status).toBe(0);
    expect(result.stdout).toMatch(/^C\.le\. \d{4}\.\d+\.\d+(?:-\d+)?(?: \([0-9a-f]+\))?\n$/);
  });

  it("keeps every user-visible line on the shared constant, not a hardcoded upstream name", () => {
    const sources: Array<[string, RegExp]> = [
      ["src/entry.version-fast-path.ts", /`\$\{PRODUCT_DISPLAY_NAME\} \$\{VERSION\}`/],
      ["src/cli/program/help.ts", /`\$\{PRODUCT_DISPLAY_NAME\} \$\{ctx\.programVersion\}`/],
      ["src/status/status-message.ts", /`\u{1F99E} \$\{PRODUCT_DISPLAY_NAME\} \$\{VERSION\}/u],
      ["src/cli/run-main.ts", /`Loading \$\{PRODUCT_DISPLAY_NAME\} CLI…`/],
      ["src/cli/run-main.ts", /`\$\{PRODUCT_DISPLAY_NAME\} hit an unexpected runtime error\.`/],
      ["src/index.ts", /`\$\{PRODUCT_DISPLAY_NAME\} hit an unexpected runtime error\.`/],
    ];
    for (const [rel, pattern] of sources) {
      expect(read(rel), rel).toMatch(pattern);
    }
    expect(read("openclaw.mjs")).toContain("`C.le. ${version} (${commit})\\n`");
  });

  it("does not touch technical names (package, binary, data dir, env vars)", () => {
    const pkg = JSON.parse(read("package.json")) as { name: string; bin?: Record<string, string> };
    expect(pkg.name).toBe("openclaw");
    expect(pkg.bin?.openclaw).toBe("openclaw.mjs");
    expect(read("src/cli/cli-name.ts")).toContain('const DEFAULT_CLI_NAME = "openclaw";');
    expect(read("src/cli/program/help.ts")).toContain("~/.openclaw-dev");
    expect(read("openclaw.mjs")).toContain("process.env.OPENCLAW_CONTAINER");
    expect(read("src/cli/tagline.ts")).toContain("env?.OPENCLAW_TAGLINE_INDEX");
  });
});
