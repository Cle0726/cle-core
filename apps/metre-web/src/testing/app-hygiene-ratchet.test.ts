import { parseSync, Visitor } from "vite";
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
  // §1.3 / §5.3：原四项继续扫整份去注释源码；短名只查文案，不把 T3 变量、
  // EST3A、Mausoleum 等技术标识或普通英文当成品牌。中文紧邻短名仍须命中。
  const BANNED_BRAND_WORDS = ["OpenClaw", "OpenMaus", "T3 Code", "Artifacts"];
  const shortName = /(?<![\w$])(?:T3(?:\.codes)?|Maus)(?![\w$])/i;
  const menuEntry = /^(?:09-about|第三方许可)$/i;

  function brandHits(path: string, raw: string): string[] {
    const css = path.endsWith(".css");
    let body = css ? stripCssComments(raw) : stripTsComments(raw);
    // 只免真实文件里的这一个 WS client.id 默认值；同文件第二处和 UI 复用都报错。
    if (path === "transport/gateway-client.ts") {
      body = body.replace(
        /^[ \t]*id: this\.ports\.clientId \?\? "openclaw-control-ui",[ \t]*$/m,
        "",
      );
    }
    const lower = body.toLowerCase();
    const hits = BANNED_BRAND_WORDS.filter((word) => lower.includes(word.toLowerCase()));
    if (!shortName.test(raw) && !/09-about|第三方许可/i.test(raw)) {
      return hits;
    }

    function check(text: string) {
      const word = shortName.exec(text)?.[0] ?? menuEntry.exec(text.trim())?.[0];
      if (word) {
        hits.push(word);
      }
    }

    function checkCss(text: string) {
      for (const match of stripCssComments(text).matchAll(
        /(?:^|[;{])\s*content\s*:\s*(["'])(.*?)\1/gis,
      )) {
        check(match[2] ?? "");
      }
    }

    if (css) {
      checkCss(body);
      return hits;
    }

    // 只读 Lit 片段。先定位正文或展示属性，再代入该位置的直接字符串字面量；
    // 其他插值不求值，协议键、class、data-* 也不能被当成可见标签。
    new Visitor({
      TaggedTemplateExpression({ tag, quasi }) {
        if (tag.type !== "Identifier") {
          return;
        }
        const parts = quasi.quasis.map(({ value }) => value.cooked ?? value.raw);
        if (tag.name === "css") {
          checkCss(parts.join("\uFFFC"));
          return;
        }
        if (tag.name !== "html" && tag.name !== "svg") {
          return;
        }
        function checkLabel(value: string) {
          check(
            value.replace(/\uFFFC(\d+)\uFFFC/g, (_, index: string) => {
              const arg = quasi.expressions[Number(index)];
              return arg?.type === "Literal" && typeof arg.value === "string"
                ? arg.value
                : "\uFFFC";
            }),
          );
        }

        const markup = parts.map((part, i) => (i ? `\uFFFC${i - 1}\uFFFC` : "") + part).join("");
        const uiKey =
          /^(?:aria-label|aria-description|aria-valuetext|\.ariaLabel|\.?(?:title|label|placeholder|alt))$/i;
        const tokens = /<(?:"[^"]*"|'[^']*'|[^"'<>])*>|[^<>]+/g;
        for (const [part] of markup.replace(/<!--[\s\S]*?-->/g, "").matchAll(tokens)) {
          if (!part.startsWith("<")) {
            checkLabel(part);
            continue;
          }
          for (const attr of part.matchAll(/\s([^\s=]+)\s*=\s*(?:(["'])(.*?)\2|([^\s>]+))/gs)) {
            if (uiKey.test(attr[1] ?? "")) {
              checkLabel(attr[3] ?? attr[4] ?? "");
            }
          }
        }
      },
    }).visit(parseSync(path, raw).program);
    return hits;
  }

  it("no source file contains a banned brand word outside the documented internal protocol id", () => {
    const offenders: string[] = [];
    for (const f of [...tsFiles, ...cssFiles]) {
      const raw = readFileSync(f, "utf8");
      for (const word of brandHits(relPath(f), raw)) {
        offenders.push(`${relPath(f)}: ${word}`);
      }
    }
    expect(offenders).toEqual([]);
  });

  const menu = "components/engine-menu/metre-engine-menu.ts";
  it.each([
    "<button>T3</button>",
    '<button aria-label="t3.codes">引擎</button>',
    '<button title="T3 Tools">引擎</button>',
    '<button aria-label="${model}引擎 T3">${label}</button>',
    '<button aria-description="T3 Connect">引擎</button>',
    '<input placeholder="使用Maus引擎">',
    '<button>${"Maus"}</button>',
    '<button aria-label=${"Maus"}>引擎</button>',
    '<button .ariaLabel=${"T3"}>引擎</button>',
    '<button .title=${"第三方许可"}>关于</button>',
    '<button data-id=${"C.le."} aria-label="引擎${"Maus"}">引擎</button>',
    '<button>${"09-about"}</button>',
    "<button>第三方许可</button>",
    '<button aria-label="09-about">关于</button>',
    '<button aria-label="openclaw-control-ui">引擎</button>',
  ])("rejects a synthetic toolbar label: %s", (markup) => {
    expect(brandHits(menu, "html`" + markup + "`")).not.toEqual([]);
  });

  it("keeps technical names, comments, providers and license text distinct from toolbar copy", () => {
    const source = [
      "// T3 Tools / Maus / 第三方许可",
      "const T3 = 'EST3A'; /* T3 Connect */",
      'html`<button class="maus" aria-label="Metre / OpenAI">Mausoleum</button>`',
      'const notice = "第三方许可证见 THIRD_PARTY_NOTICES.md";',
    ].join("\n");
    expect(brandHits(menu, source)).toEqual([]);
    expect(brandHits("toolbar.css", '/* T3 */ .menu > .maus { content: "C.le."; }')).toEqual([]);
    expect(brandHits("toolbar.css", '.tip::after { content: "Maus"; }')).toEqual(["Maus"]);
  });

  it.each([
    'const internalProviderKey = "T3";',
    'const wireInternal = "Maus";',
    'const wire = { name: "Maus", label: "T3", title: "09-about" };',
    'const licenseKey = "第三方许可";',
    "const topic = `Maus`;",
    'html`<button data-id=${"Maus"} class=${"T3"}>引擎</button>`',
    'html`<button data-info=${"> T3"}>引擎</button>`',
    'html`<button data-info=${" aria-label=\\"Maus\\""}>引擎</button>`',
    'css`.menu > .maus { --content: "T3"; }`',
  ])("does not read protocol or metadata values as UI labels: %s", (source) => {
    expect(brandHits(menu, source)).toEqual([]);
  });

  it("checks CSS generated text in a Lit style", () => {
    expect(brandHits(menu, 'css`.tip::after { content: "T3"; }`')).toEqual(["T3"]);
  });

  it("exempts only the transport default, not other occurrences of its literal", () => {
    const path = "transport/gateway-client.ts";
    const id = '  id: this.ports.clientId ?? "openclaw-control-ui",';
    expect(brandHits(path, id)).toEqual([]);
    expect(brandHits(menu, id)).toEqual(["OpenClaw"]);
    expect(brandHits(path, id + '\nconst title = "openclaw-control-ui";')).toEqual(["OpenClaw"]);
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
