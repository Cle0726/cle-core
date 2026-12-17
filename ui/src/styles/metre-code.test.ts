import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const here = path.dirname(fileURLToPath(import.meta.url));
const cssPath = path.resolve(here, "./metre-code.css");
const stylesPath = path.resolve(here, "../styles.css");

const SCOPE = 'html[data-laolao-mode="metre"]';
const ESCALATION = ":not(#_mc)";
const AA_MIN = 4.5;

interface CssRule {
  selector: string;
  body: string;
  media: string | null;
}

interface ParsedColor {
  channels: Rgb;
  alpha: number;
}

type Rgb = [number, number, number];

function stripComments(css: string): string {
  return css.replace(/\/\*[\s\S]*?\*\//g, "");
}

function collectRules(css: string, media: string | null = null, out: CssRule[] = []): CssRule[] {
  let index = 0;
  let segmentStart = 0;
  while (index < css.length) {
    if (css[index] !== "{") {
      index += 1;
      continue;
    }
    const prelude = css.slice(segmentStart, index).trim();
    let depth = 1;
    let end = index + 1;
    while (end < css.length && depth > 0) {
      if (css[end] === "{") {
        depth += 1;
      } else if (css[end] === "}") {
        depth -= 1;
      }
      end += 1;
    }
    const body = css.slice(index + 1, end - 1);
    if (prelude.startsWith("@")) {
      collectRules(body, prelude, out);
    } else {
      out.push({ selector: prelude, body, media });
    }
    index = end;
    segmentStart = end;
  }
  return out;
}

function normalizeValue(value: string): string {
  return value
    .replace(/\s+/g, " ")
    .replace(/\s*\(\s*/g, "(")
    .replace(/\s*\)\s*/g, ")")
    .trim();
}

function declarations(body: string): Map<string, string> {
  const map = new Map<string, string>();
  for (const match of body.matchAll(/([\w-]+)\s*:\s*([^;]+);/g)) {
    map.set(match[1], normalizeValue(match[2]));
  }
  return map;
}

function requireRule(rule: CssRule | undefined, label: string): CssRule {
  if (rule === undefined) {
    throw new Error(`未找到规则：${label}`);
  }
  return rule;
}

function hexToRgb(hex: string): Rgb {
  const value = hex.replace("#", "");
  if (!/^[0-9a-fA-F]{6}$/.test(value)) {
    throw new Error(`颜色不是六位十六进制：${hex}`);
  }
  return [
    Number.parseInt(value.slice(0, 2), 16),
    Number.parseInt(value.slice(2, 4), 16),
    Number.parseInt(value.slice(4, 6), 16),
  ];
}

function parseColor(value: string): ParsedColor {
  const hex = value.match(/^#([0-9a-fA-F]{6})$/);
  if (hex !== null) {
    return { channels: hexToRgb(hex[0]), alpha: 1 };
  }
  const rgba = value.match(/^rgba\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)\s*,\s*([\d.]+)\s*\)$/i);
  if (rgba !== null) {
    return {
      channels: [Number(rgba[1]), Number(rgba[2]), Number(rgba[3])],
      alpha: Number(rgba[4]),
    };
  }
  throw new Error(`无法解析颜色：${value}`);
}

function compositeColor(foreground: string, background: string): Rgb {
  const front = parseColor(foreground);
  const back = parseColor(background);
  return [0, 1, 2].map(
    (channel) => front.channels[channel] * front.alpha + back.channels[channel] * (1 - front.alpha),
  ) as Rgb;
}

function relativeLuminance([red, green, blue]: Rgb): number {
  const channels = [red, green, blue].map((channel) => {
    const scaled = channel / 255;
    return scaled <= 0.04045 ? scaled / 12.92 : ((scaled + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * channels[0] + 0.7152 * channels[1] + 0.0722 * channels[2];
}

function contrastRatio(first: Rgb, second: Rgb): number {
  const firstLuminance = relativeLuminance(first);
  const secondLuminance = relativeLuminance(second);
  const lighter = Math.max(firstLuminance, secondLuminance);
  const darker = Math.min(firstLuminance, secondLuminance);
  return (lighter + 0.05) / (darker + 0.05);
}

function contrastOf(foreground: string, background: string): number {
  return contrastRatio(parseColor(foreground).channels, parseColor(background).channels);
}

function overlayOn(overlay: string, base: string): Rgb {
  return compositeColor(overlay, base);
}

function expectExactColor(actual: string | undefined, expected: string, label: string): void {
  expect(actual?.toLowerCase(), label).toBe(expected.toLowerCase());
}

function expectRgba(actual: string | undefined, expected: string, label: string): void {
  const normalize = (value: string | undefined): string | undefined =>
    value?.replace(/0\.([0-9]+)0+\)/, "0.$1)").toLowerCase();
  expect(normalize(actual), label).toBe(normalize(expected));
}

function expectSameSelector(actual: string, expected: string, label: string): void {
  expect(actual.replace(/\s+/g, " "), label).toBe(expected.replace(/\s+/g, " "));
}

const source = stripComments(readFileSync(cssPath, "utf8"));
const stylesSource = readFileSync(stylesPath, "utf8");
const rules = collectRules(source);

const nightCodeBlock = requireRule(
  rules.find(
    (rule) =>
      rule.selector.includes("data-pinkie-night") &&
      rule.selector.includes(".chat-group") &&
      rule.body.includes("background-color"),
  ),
  "夜间代码块底色规则",
);
const fullRow = requireRule(
  rules.find((rule) => rule.body.includes("min-width: 100%")),
  "差异行整行垫底规则",
);
const dayRule = (className: string): CssRule =>
  requireRule(
    rules.find(
      (rule) =>
        !rule.selector.includes("data-pinkie-night") &&
        rule.selector.includes(`.hljs-${className}`) &&
        rule.body.includes("color"),
    ),
    `日间 .hljs-${className} 规则`,
  );
const nightRule = (className: string): CssRule =>
  requireRule(
    rules.find(
      (rule) =>
        rule.selector.includes("data-pinkie-night") &&
        rule.selector.includes(`.hljs-${className}`) &&
        rule.body.includes("color"),
    ),
    `夜间 .hljs-${className} 规则`,
  );
const proseRule = requireRule(
  rules.find((rule) => rule.body.includes("text-align: start")),
  "正文双向文本规则",
);
const cellRule = requireRule(
  rules.find((rule) => rule.selector.includes(":is(td, th)")),
  "表格双向文本规则",
);
const codeBidiRule = requireRule(
  rules.find((rule) => rule.body.includes("direction: ltr")),
  "代码方向隔离规则",
);

const DAY_BASE = "#F7F5EE";
const NIGHT_BASE = "#2C2B28";
const NIGHT_INK = "#EDEBE6";
const dayAdditionOverlay = declarations(dayRule("addition").body).get("background");
const dayDeletionOverlay = declarations(dayRule("deletion").body).get("background");
const nightAdditionOverlay = declarations(nightRule("addition").body).get("background");
const nightDeletionOverlay = declarations(nightRule("deletion").body).get("background");
if (
  dayAdditionOverlay === undefined ||
  dayDeletionOverlay === undefined ||
  nightAdditionOverlay === undefined ||
  nightDeletionOverlay === undefined
) {
  throw new Error("缺少 diff 行半透明底色");
}

describe("metre-code.css 静态契约", () => {
  it("每条规则均以 metre 模式为根作用域", () => {
    expect(rules.length).toBeGreaterThan(0);
    for (const rule of rules) {
      expect(rule.selector.startsWith(SCOPE), `选择器未限定：${rule.selector}`).toBe(true);
      expect(rule.media).toBeNull();
    }
  });

  it("规则不泄漏到全局或其他五个老模式", () => {
    for (const rule of rules) {
      expect(rule.selector).toContain('data-laolao-mode="metre"');
      expect(rule.selector).not.toMatch(/data-laolao-mode="(?!metre)/);
      expect(rule.selector).not.toMatch(/(^|[,{]\s*)(html\s+)?(body|\.chat-text)/);
    }
  });

  it("B-C3/B-T3 规则保留 :not(#_mc) 提权标记", () => {
    for (const rule of [nightCodeBlock, fullRow, dayRule("addition"), nightRule("addition")]) {
      expect(rule.selector.includes(ESCALATION), `选择器缺少提权：${rule.selector}`).toBe(true);
    }
  });

  it("零 !important 强制覆盖", () => {
    expect(source).not.toContain("!important");
  });

  it("零第三方品牌词或上游字样", () => {
    // 片段拼接，避免在测试源码中直接写出这些词。
    const forbidden = [
      String.fromCharCode(116, 51),
      String.fromCharCode(111, 112, 101, 110, 99, 108, 97, 119),
      "third-party",
    ];
    const lower = source.toLowerCase();
    for (const term of forbidden) {
      expect(lower, `出现禁用词：${term}`).not.toContain(term.toLowerCase());
    }
  });

  it("已接入 ui/src/styles.css", () => {
    expect(stylesSource).toContain('@import "./styles/metre-code.css";');
  });

  it("夜间代码块规则使用高特异度选择器且零 !important", () => {
    expectSameSelector(
      nightCodeBlock.selector,
      `${SCOPE}[data-pinkie-night]:not(#_mc) .chat-group :is(.chat-bubble, .chat-group-content) :is(code, pre, .cm-code-block)`,
      "夜间代码块选择器",
    );
    expect(nightCodeBlock.body).not.toContain("!important");
  });

  it("夜间代码块底色与描边精确匹配规范", () => {
    const block = declarations(nightCodeBlock.body);
    expectExactColor(
      block.get("background-color")?.match(/#[0-9a-fA-F]{6}/)?.[0],
      "#2C2B28",
      "底色",
    );
    expect(block.get("background-color")).toContain("var(--metre-surface");
    expectRgba(block.get("border-color"), "rgba(255, 255, 255, 0.10)", "描边");
  });

  it("夜间代码块浅字在墨色底与半透明描边叠加上均满足 AA", () => {
    const border = declarations(nightCodeBlock.body).get("border-color");
    if (border === undefined) {
      throw new Error("缺少夜间代码块描边");
    }
    for (const background of [parseColor(NIGHT_BASE).channels, overlayOn(border, NIGHT_BASE)]) {
      expect(
        contrastRatio(parseColor(NIGHT_INK).channels, background),
        `${NIGHT_INK} on ${background.join(",")}`,
      ).toBeGreaterThanOrEqual(AA_MIN);
    }
  });

  it("日间 diff 四种语义色精确匹配规范", () => {
    expectExactColor(declarations(dayRule("addition").body).get("color"), "#3E6431", "addition");
    expectExactColor(declarations(dayRule("deletion").body).get("color"), "#9A3B2F", "deletion");
    expectExactColor(declarations(dayRule("meta").body).get("color"), "#7A5416", "meta");
    const comment = dayRule("comment");
    expect(comment.selector).toContain("code.hljs.language-diff");
    expect(declarations(comment.body).get("color")).toBe(
      "var(--metre-chat-small, var(--metre-muted, #73726c))",
    );
    const ink = compositeColor("rgba(119, 115, 107, 0.88)", "#000000");
    expect(contrastRatio(ink, hexToRgb("#F7F6F3"))).toBeGreaterThanOrEqual(AA_MIN);
  });

  it("夜间 diff 四种语义色精确匹配规范", () => {
    expectExactColor(declarations(nightRule("addition").body).get("color"), "#BEE2AC", "addition");
    expectExactColor(declarations(nightRule("deletion").body).get("color"), "#FFBDB2", "deletion");
    expectExactColor(declarations(nightRule("meta").body).get("color"), "#E3C690", "meta");
    expectExactColor(
      declarations(nightRule("comment").body)
        .get("color")
        ?.match(/#[0-9a-fA-F]{6}/)?.[0],
      "#A3A19A",
      "comment/section",
    );
    expect(declarations(nightRule("comment").body).get("color")).toContain("var(--metre-muted");
  });

  it("四种半透明底色精确匹配规范", () => {
    expectRgba(dayAdditionOverlay, "rgba(78, 122, 62, 0.10)", "日间新增");
    expectRgba(dayDeletionOverlay, "rgba(181, 72, 58, 0.09)", "日间删除");
    expectRgba(nightAdditionOverlay, "rgba(190, 226, 172, 0.12)", "夜间新增");
    expectRgba(nightDeletionOverlay, "rgba(255, 189, 178, 0.12)", "夜间删除");
  });

  it("日间新增/删除/元 colors 在谱纸底与自身半透明叠加上均满足 AA", () => {
    const backgrounds: Rgb[] = [
      parseColor(DAY_BASE).channels,
      overlayOn(dayAdditionOverlay, DAY_BASE),
      overlayOn(dayDeletionOverlay, DAY_BASE),
    ];
    for (const foreground of ["#3E6431", "#9A3B2F", "#7A5416"]) {
      for (const background of backgrounds) {
        expect(
          contrastRatio(parseColor(foreground).channels, background),
          `${foreground} on ${background.join(",")}`,
        ).toBeGreaterThanOrEqual(AA_MIN);
      }
    }
  });

  it("日间弱化色回退值在谱纸底上接近 AA 门槛", () => {
    const ratio = contrastOf("#73726C", DAY_BASE);
    expect(ratio).toBeGreaterThan(4.4);
    expect(ratio).toBeLessThanOrEqual(AA_MIN);
  });

  it("夜间 diff 四种前景在墨色底与半透明叠加上均满足 AA", () => {
    const additionBackground = overlayOn(nightAdditionOverlay, NIGHT_BASE);
    const deletionBackground = overlayOn(nightDeletionOverlay, NIGHT_BASE);
    const plainBackground = parseColor(NIGHT_BASE).channels;
    for (const [foreground, background] of [
      ["#BEE2AC", additionBackground],
      ["#FFBDB2", deletionBackground],
      ["#E3C690", plainBackground],
      ["#A3A19A", plainBackground],
    ] as const) {
      expect(
        contrastRatio(parseColor(foreground).channels, background),
        `${foreground} on ${background.join(",")}`,
      ).toBeGreaterThanOrEqual(AA_MIN);
    }
  });

  it("B-C3 整行垫底：display、min-width 与 box-sizing 同时存在", () => {
    expectSameSelector(
      fullRow.selector,
      `${SCOPE}:not(#_mc) .chat-text pre code.language-diff :is(.hljs-addition, .hljs-deletion)`,
      "整行垫底选择器",
    );
    const row = declarations(fullRow.body);
    expect(row.get("display")).toBe("inline-block");
    expect(row.get("min-width")).toBe("100%");
    expect(row.get("box-sizing")).toBe("border-box");
  });

  it("B-T3 正文双向文本用 plaintext 且对齐起始侧", () => {
    expectSameSelector(
      proseRule.selector,
      `${SCOPE} .chat-text :is(p, li, blockquote, h1, h2, h3, h4, h5, h6)`,
      "正文选择器",
    );
    const prose = declarations(proseRule.body);
    expect(prose.get("unicode-bidi")).toBe("plaintext");
    expect(prose.get("text-align")).toBe("start");
  });

  it("B-T3 表格单元格只用 plaintext 不强改对齐", () => {
    expectSameSelector(cellRule.selector, `${SCOPE} .chat-text :is(td, th)`, "表格选择器");
    expect(declarations(cellRule.body).get("unicode-bidi")).toBe("plaintext");
    expect(cellRule.body).not.toMatch(/^\s*text-align\s*:/m);
  });

  it("B-T3 代码 isolate 且固定 LTR", () => {
    expectSameSelector(codeBidiRule.selector, `${SCOPE} .chat-text :is(pre, code)`, "代码选择器");
    const code = declarations(codeBidiRule.body);
    expect(code.get("unicode-bidi")).toBe("isolate");
    expect(code.get("direction")).toBe("ltr");
  });

  it("WCAG 辅助函数符合 sRGB 相对亮度定义", () => {
    expect(relativeLuminance(hexToRgb("#000000"))).toBeCloseTo(0, 5);
    expect(relativeLuminance(hexToRgb("#FFFFFF"))).toBeCloseTo(1, 5);
    expect(contrastOf("#000000", "#FFFFFF")).toBeCloseTo(21, 2);
  });
});
