import { describe, expect, it } from "vitest";
import { readFileSync, readdirSync } from "node:fs";
import { basename, dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

// K8-3 全应用静态红线棘轮测试。
//
// 这是单文件、只读扫描器：遍历 apps/metre-web/src 下全部 *.ts / *.css（排除
// *.test.ts 本身与本文件），对已合入的组件/状态/样式代码断言 5 条硬红线。
// 任何未来 PR 一旦踩线，这里就会第一时间报红并精确列出文件路径（与行号，若适用）。
//
// 设计原则：
//   - 零第三方品牌词、零 !important、零 innerHTML/unsafeHTML/eval 等危险操作。
//   - 先剥离注释（// 与 /* */）再匹配，避免把"说明性注释里提到红线词汇"误判为
//     真实违规——与 styles/contrast-contract.test.ts 的做法一致。
//   - 仅有一条文档化的例外：transport/gateway-client.ts 的网关 WS clientId 字面量
//     "openclaw-control-ui" 属于跨协议兼容所需的内部技术标识符（从不渲染给用户），
//     依据仓库铁律"内部技术名字一律不改"永久保留，不计入品牌词红线。这不是放宽
//     检查范围，而是让红线精确对准"用户可见文案"这一真实意图。

const herePath = dirname(fileURLToPath(import.meta.url));
const srcRoot = join(herePath, "..");

function walk(dir: string, out: string[] = []): string[] {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) {
      walk(full, out);
    } else if (entry.isFile() && (full.endsWith(".ts") || full.endsWith(".css"))) {
      out.push(full);
    }
  }
  return out;
}

function relPath(absPath: string): string {
  return absPath.slice(srcRoot.length + 1).replace(/\\/g, "/");
}

function stripCssComments(css: string): string {
  return css.replace(/\/\*[\s\S]*?\*\//g, "");
}

function stripTsComments(ts: string): string {
  return ts
    .replace(/\/\*[\s\S]*?\*\//g, "")
    .replace(/(^|[^:])\/\/.*$/gm, "$1");
}

const allFiles = walk(srcRoot);
// 本文件自身是 *.test.ts，天然被排除；这里再显式排除全部 *.test.ts，
// 只扫描真正合入运行时/样式的源码。
const nonTestFiles = allFiles.filter((f) => !f.endsWith(".test.ts"));
const cssFiles = nonTestFiles.filter((f) => f.endsWith(".css"));
const tsFiles = nonTestFiles.filter((f) => f.endsWith(".ts"));
const storeStateFiles = tsFiles.filter((f) => {
  const name = basename(f);
  return name.endsWith("-store.ts") || name.endsWith("-state.ts");
});

describe("app-hygiene-ratchet scan coverage is not vacuous", () => {
  it("found a substantial number of source files to scan", () => {
    expect(tsFiles.length).toBeGreaterThan(50);
    expect(cssFiles.length).toBeGreaterThan(0);
  });

  it("found at least one *-store.ts/*-state.ts file", () => {
    expect(storeStateFiles.length).toBeGreaterThan(0);
  });
});

describe("red line 1: zero !important across all styles", () => {
  it("no .css file declares !important", () => {
    const offenders = cssFiles
      .map((f) => ({ f, body: stripCssComments(readFileSync(f, "utf8")) }))
      .filter(({ body }) => body.includes("!important"))
      .map(({ f }) => relPath(f));
    expect(offenders).toEqual([]);
  });

  it("no .ts component style (css template literal) declares !important", () => {
    const offenders = tsFiles
      .map((f) => ({ f, body: stripTsComments(readFileSync(f, "utf8")) }))
      .filter(({ body }) => body.includes("!important"))
      .map(({ f }) => relPath(f));
    expect(offenders).toEqual([]);
  });
});

describe("red line 2: zero third-party brand words in user-visible copy", () => {
  // §K8-3 统一禁用品牌词清单，与 testing/scenarios.test.ts 的 FORBIDDEN_BRAND_WORDS
  // 保持一致（该文件自身因是 *.test.ts 被排除在本扫描之外，不会自我命中）。
  const BANNED_BRAND_WORDS = ["OpenClaw", "OpenMaus", "T3 Code", "Artifacts"];

  // 唯一文档化豁免：见文件头注释。只剥离这一个已知、非用户可见的字面量，
  // 不放宽其余任何匹配。
  const KNOWN_NON_USER_FACING_LITERAL = "openclaw-control-ui";

  it("no source file contains a banned brand word outside the documented internal protocol id", () => {
    const offenders: string[] = [];
    for (const f of [...tsFiles, ...cssFiles]) {
      const raw = readFileSync(f, "utf8");
      const stripped = f.endsWith(".css") ? stripCssComments(raw) : stripTsComments(raw);
      const body = stripped.split(KNOWN_NON_USER_FACING_LITERAL).join("");
      const lower = body.toLowerCase();
      for (const word of BANNED_BRAND_WORDS) {
        if (lower.includes(word.toLowerCase())) {
          offenders.push(`${relPath(f)}: ${word}`);
        }
      }
    }
    expect(offenders).toEqual([]);
  });
});

describe("red line 3: zero unsafe DOM/eval sinks", () => {
  it("no non-test source file uses innerHTML, unsafeHTML(, eval(, or new Function(", () => {
    const offenders: string[] = [];
    const sinkPattern = /innerHTML|unsafeHTML\(|\beval\(|new Function\(/;
    for (const f of tsFiles) {
      const body = stripTsComments(readFileSync(f, "utf8"));
      const lines = body.split("\n");
      lines.forEach((line: string, idx: number) => {
        if (sinkPattern.test(line)) {
          offenders.push(`${relPath(f)}:${idx + 1}`);
        }
      });
    }
    expect(offenders).toEqual([]);
  });
});

describe("red line 4: every custom element tag name starts with metre-", () => {
  it("customElements.define(...) and @customElement(...) only register metre-* tags", () => {
    const offenders: string[] = [];
    for (const f of tsFiles) {
      const body = stripTsComments(readFileSync(f, "utf8"));
      const tagPattern = /(?:customElements\.define|@customElement)\(\s*["']([^"']+)["']/g;
      let match;
      while ((match = tagPattern.exec(body)) !== null) {
        const tag = match[1] ?? "";
        if (!tag.startsWith("metre-")) {
          offenders.push(`${relPath(f)}: ${tag}`);
        }
      }
    }
    expect(offenders).toEqual([]);
  });
});

describe("red line 5: pure state files never touch the global window/document directly", () => {
  it("*-store.ts and *-state.ts files contain no bare window. or document. access", () => {
    const offenders: string[] = [];
    const globalAccessPattern = /\bwindow\.|\bdocument\./;
    for (const f of storeStateFiles) {
      const body = stripTsComments(readFileSync(f, "utf8"));
      const lines = body.split("\n");
      lines.forEach((line: string, idx: number) => {
        if (globalAccessPattern.test(line)) {
          offenders.push(`${relPath(f)}:${idx + 1}`);
        }
      });
    }
    expect(offenders).toEqual([]);
  });
});
