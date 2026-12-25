import { readdirSync, readFileSync } from "node:fs";
import { join, relative, resolve } from "node:path";
import { describe, expect, it } from "vitest";

/*
 * 浏览器把所有「祖先:has(…) 目标」规则的目标合并成一张失效表：祖先里任何内容变化，
 * 表里列到的元素全部重算样式。目标只写标签（span、td）、* 或 :nth-child 时，长回复里
 * 每个字、每个单元格都算数，流式输出越长越卡（6 万字的回复只剩 5 帧/秒）。
 * 目标上带一个类名、id 或属性就没事；要直接写 span.类名，写成 span:where(.类名) 浏览器照样按 span 算。
 * b、i 不算：正文的加粗和斜体是 strong、em。
 */
const ROOT = resolve(import.meta.dirname, "..");
const CHAT_TAGS = new Set(
  "a blockquote br code dd del details div dl dt em h1 h2 h3 h4 h5 h6 hr img input li ol p pre s small span strong sub summary sup table tbody td tfoot th thead tr ul".split(
    " ",
  ),
);

function cssFiles(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name);
    return entry.isDirectory() ? cssFiles(path) : entry.name.endsWith(".css") ? [path] : [];
  });
}

/** 按顶层分隔符切开，括号里的不算。 */
function splitTop(text: string, isSeparator: (char: string) => boolean): string[] {
  const parts: string[] = [];
  let depth = 0;
  let quote = "";
  let current = "";
  for (const char of text) {
    if (quote) {
      quote = char === quote ? "" : quote;
    } else if (char === '"' || char === "'") {
      quote = char;
    } else if (char === "(" || char === "[") {
      depth += 1;
    } else if (char === ")" || char === "]") {
      depth -= 1;
    } else if (depth === 0 && isSeparator(char)) {
      parts.push(current);
      current = "";
      continue;
    }
    current += char;
  }
  parts.push(current);
  return parts.map((part) => part.trim()).filter(Boolean);
}

const compounds = (selector: string) => splitTop(selector, (char) => /[\s>+~]/.test(char));

/** 取出 :name(…) 的参数，并返回去掉它们后的文本。 */
function takePseudo(compound: string, names: string): { args: string[]; rest: string } {
  const args: string[] = [];
  let rest = compound;
  const opener = new RegExp(`:(?:${names})\\(`);
  for (let found = opener.exec(rest); found; found = opener.exec(rest)) {
    let depth = 1;
    let end = found.index + found[0].length;
    const start = end;
    while (end < rest.length && depth > 0) {
      depth += rest[end] === "(" ? 1 : rest[end] === ")" ? -1 : 0;
      end += 1;
    }
    args.push(rest.slice(start, end - 1));
    rest = rest.slice(0, found.index) + rest.slice(end);
  }
  return { args, rest };
}

/** 目标会不会落到聊天正文的普通元素上。 */
function hitsChatText(compound: string): boolean {
  const { rest: positive } = takePseudo(compound, "not|has|nth-child|nth-last-child|host");
  const { args, rest } = takePseudo(positive, "is|where|matches");
  if (/[.#[]/.test(rest)) {
    return false;
  }
  const tag = /^[a-z][a-z0-9-]*/i.exec(rest)?.[0].toLowerCase();
  if (tag) {
    return CHAT_TAGS.has(tag);
  }
  if (args.length > 0) {
    return args.every((arg) =>
      splitTop(arg, (char) => char === ",").some((branch) =>
        hitsChatText(compounds(branch).at(-1)!),
      ),
    );
  }
  return true;
}

export function broadHasSelectors(css: string): string[] {
  const text = css.replace(/\/\*[\s\S]*?\*\//g, "");
  return [...text.matchAll(/([^{};]+)\{/g)]
    .map((match) => match[1]!.trim())
    .filter((prelude) => prelude.includes(":has(") && !prelude.startsWith("@"))
    .flatMap((prelude) => splitTop(prelude, (char) => char === ","))
    .filter((selector) => {
      const parts = compounds(selector);
      return (
        parts.slice(0, -1).some((part) => part.includes(":has(")) && hitsChatText(parts.at(-1)!)
      );
    })
    .map((selector) => selector.replace(/\s+/g, " "));
}

describe("带 :has 的规则不拖慢流式回复", () => {
  it("认得出目标太宽的写法", () => {
    expect(broadHasSelectors("html:has(.x) .y span { color: red }")).toHaveLength(1);
    expect(broadHasSelectors("html:has(.x) .y > :nth-last-child(n+3) { color: red }")).toHaveLength(
      1,
    );
    expect(broadHasSelectors("table:has(tr) :is(th, td):nth-child(2) { color: red }")).toHaveLength(
      1,
    );
    expect(broadHasSelectors("html:has(.x) span:where(.y) { color: red }")).toHaveLength(1);
    expect(broadHasSelectors("html:has(.x) .y, a:has(b) { color: red }")).toHaveLength(0);
    expect(
      broadHasSelectors("html:has(.x) span.y, .a:has(b) :is(.c, .d) { color: red }"),
    ).toHaveLength(0);
  });

  it("样式表里没有新增目标太宽的 :has 规则", () => {
    const found = cssFiles(ROOT).flatMap((file) =>
      broadHasSelectors(readFileSync(file, "utf8")).map(
        (selector) => `${relative(ROOT, file).replaceAll("\\", "/")} ${selector}`,
      ),
    );
    expect(found).toEqual([]);
  });
});
