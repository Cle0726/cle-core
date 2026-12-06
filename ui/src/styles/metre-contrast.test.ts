import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const cssPath = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "./metre-contrast.css");

const SCOPE = 'html[data-laolao-mode="metre"]';
const ESCALATION = ":not(#_m1):not(#_m2):not(#_m3)";
const DAY_BACKGROUNDS = ["#F7F6F3", "#EFEDE8"];
const NIGHT_BACKGROUNDS = ["#151514", "#1E1D1B"];

interface CssRule {
  selector: string;
  body: string;
  media: string | null;
}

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
  for (const match of body.matchAll(/(--[\w-]+)\s*:\s*([^;]+);/g)) {
    map.set(match[1], normalizeValue(match[2]));
  }
  return map;
}

function hexToRgb(hex: string): [number, number, number] {
  const value = hex.replace("#", "");
  return [
    Number.parseInt(value.slice(0, 2), 16),
    Number.parseInt(value.slice(2, 4), 16),
    Number.parseInt(value.slice(4, 6), 16),
  ];
}

function relativeLuminance([red, green, blue]: [number, number, number]): number {
  const channels = [red, green, blue].map((channel) => {
    const scaled = channel / 255;
    return scaled <= 0.03928 ? scaled / 12.92 : ((scaled + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * channels[0] + 0.7152 * channels[1] + 0.0722 * channels[2];
}

function contrastRatio(first: string, second: string): number {
  const lighter = Math.max(relativeLuminance(hexToRgb(first)), relativeLuminance(hexToRgb(second)));
  const darker = Math.min(relativeLuminance(hexToRgb(first)), relativeLuminance(hexToRgb(second)));
  return (lighter + 0.05) / (darker + 0.05);
}

function requireToken(tokens: Map<string, string>, name: string): string {
  const value = tokens.get(name);
  if (value === undefined) {
    throw new Error(`缺少令牌 ${name}`);
  }
  return value;
}

function requireHex(value: string): string {
  const match = value.match(/#[0-9a-fA-F]{6}/);
  if (match === null) {
    throw new Error(`令牌值不是十六进制颜色：${value}`);
  }
  return match[0];
}

function requireRule(rule: CssRule | undefined, label: string): CssRule {
  if (rule === undefined) {
    throw new Error(`未找到规则：${label}`);
  }
  return rule;
}

const source = readFileSync(cssPath, "utf8");
const stripped = stripComments(source);
const rules = collectRules(stripped);
const moreRules = rules.filter(
  (rule) => rule.media !== null && rule.media.includes("prefers-contrast: more"),
);
const dayMore = moreRules.find(
  (rule) => rule.body.includes("--metre-muted") && !rule.selector.includes("data-pinkie-night"),
);
const nightMore = moreRules.find(
  (rule) => rule.body.includes("--metre-muted") && rule.selector.includes("data-pinkie-night"),
);
const dayTokens = declarations(requireRule(dayMore, "日间高对比变量块").body);
const nightTokens = declarations(requireRule(nightMore, "夜间高对比变量块").body);

describe("metre-contrast.css 静态契约", () => {
  it("不包含 !important 强制覆盖", () => {
    expect(stripped).not.toContain("!important");
  });

  it("不包含 light-dark( 颜色函数", () => {
    expect(stripped).not.toContain("light-dark(");
  });

  it("所有规则都严格限定在 metre 模式选择器下", () => {
    expect(rules.length).toBeGreaterThan(0);
    for (const rule of rules) {
      expect(rule.selector.startsWith(SCOPE), `选择器未限定：${rule.selector}`).toBe(true);
    }
  });

  it("所有规则都用 :not(#_m1):not(#_m2):not(#_m3) 提权", () => {
    for (const rule of rules) {
      expect(rule.selector.includes(ESCALATION), `选择器缺少提权：${rule.selector}`).toBe(true);
    }
  });

  it("存在 prefers-contrast: more 媒体查询块", () => {
    expect(moreRules.length).toBeGreaterThan(0);
    for (const rule of moreRules) {
      expect(rule.media).toContain("prefers-contrast: more");
    }
  });

  it("夜间侧栏常态规则写入墨色令牌", () => {
    const base = requireRule(
      rules.find(
        (rule) =>
          rule.media === null &&
          rule.selector.includes("data-pinkie-night") &&
          rule.body.includes("--sb-ink"),
      ),
      "夜间侧栏常态变量块",
    );
    const tokens = declarations(base.body);
    expect(tokens.get("--sb-ink")).toBe("var(--metre-text)");
    expect(tokens.get("--sb-ink-active")).toBe("var(--metre-text)");
  });

  it("夜间侧栏常态把日期/时间/分组标签/计数设为不透明", () => {
    const base = requireRule(
      rules.find((rule) => rule.media === null && rule.selector.includes("aside.sidebar")),
      "夜间侧栏不透明规则",
    );
    expect(base.body).toContain("opacity: 1");
    for (const className of [
      ".pinkie-session-date",
      ".pinkie-session-time",
      ".laolao-group__label",
      ".laolao-group__count",
    ]) {
      expect(base.selector).toContain(className);
    }
  });

  it("高对比媒体查询内日间令牌精确", () => {
    expect(dayTokens.get("--metre-muted")).toBe("#5e5a53");
    expect(dayTokens.get("--metre-line")).toBe("#86827a");
    expect(dayTokens.get("--metre-line-strong")).toBe("#6b675f");
    expect(dayTokens.get("--bs-off")).toBe("#6b675f");
    expect(dayTokens.get("--bs-rule")).toBe("#86827a");
    expect(dayTokens.get("--sb-ink")).toBe("var(--metre-text)");
  });

  it("高对比媒体查询内夜间令牌精确", () => {
    expect(nightTokens.get("--metre-muted")).toBe("#ada9a0");
    expect(nightTokens.get("--metre-line")).toBe("#85827a");
    expect(nightTokens.get("--metre-line-strong")).toBe("#ada9a0");
    expect(nightTokens.get("--bs-off")).toBe("#ada9a0");
    expect(nightTokens.get("--bs-rule")).toBe("#85827a");
    expect(nightTokens.get("--sb-ink-active")).toBe("var(--metre-text)");
  });

  it("高对比媒体查询内调整记忆层背景", () => {
    const memory = requireRule(
      moreRules.find((rule) => rule.selector.includes(".laolao-memory-layer")),
      "记忆层背景规则",
    );
    expect(memory.body).toContain("background: rgba(27, 26, 24, 0.36)");
  });

  it("高对比媒体查询内把侧栏次要文字设为不透明", () => {
    const sidebar = requireRule(
      moreRules.find((rule) => rule.selector.includes("aside.sidebar")),
      "侧栏不透明规则",
    );
    expect(sidebar.body).toContain("opacity: 1");
  });
});

describe("metre-contrast.css WCAG 2.1 对比度", () => {
  it("相对亮度与对比度辅助函数符合 WCAG 定义", () => {
    expect(relativeLuminance(hexToRgb("#000000"))).toBeCloseTo(0, 5);
    expect(relativeLuminance(hexToRgb("#FFFFFF"))).toBeCloseTo(1, 5);
    expect(contrastRatio("#000000", "#FFFFFF")).toBeCloseTo(21, 2);
    expect(contrastRatio("#FFFFFF", "#000000")).toBeCloseTo(21, 2);
  });

  it("日间弱化色对各日间底 ≥ 4.5:1", () => {
    const muted = requireHex(requireToken(dayTokens, "--metre-muted"));
    for (const background of DAY_BACKGROUNDS) {
      expect(contrastRatio(muted, background), `${muted} on ${background}`).toBeGreaterThanOrEqual(
        4.5,
      );
    }
  });

  it("日间分隔线对各日间底 ≥ 3.0:1", () => {
    const line = requireHex(requireToken(dayTokens, "--metre-line"));
    for (const background of DAY_BACKGROUNDS) {
      expect(contrastRatio(line, background), `${line} on ${background}`).toBeGreaterThanOrEqual(3);
    }
  });

  it("日间深线对各日间底 ≥ 3.0:1", () => {
    const strong = requireHex(requireToken(dayTokens, "--metre-line-strong"));
    for (const background of DAY_BACKGROUNDS) {
      expect(
        contrastRatio(strong, background),
        `${strong} on ${background}`,
      ).toBeGreaterThanOrEqual(3);
    }
  });

  it("夜间弱化色对各夜间底 ≥ 4.5:1", () => {
    const muted = requireHex(requireToken(nightTokens, "--metre-muted"));
    for (const background of NIGHT_BACKGROUNDS) {
      expect(contrastRatio(muted, background), `${muted} on ${background}`).toBeGreaterThanOrEqual(
        4.5,
      );
    }
  });

  it("夜间分隔线对各夜间底 ≥ 3.0:1", () => {
    const line = requireHex(requireToken(nightTokens, "--metre-line"));
    for (const background of NIGHT_BACKGROUNDS) {
      expect(contrastRatio(line, background), `${line} on ${background}`).toBeGreaterThanOrEqual(3);
    }
  });

  it("夜间深线对各夜间底 ≥ 3.0:1", () => {
    const strong = requireHex(requireToken(nightTokens, "--metre-line-strong"));
    for (const background of NIGHT_BACKGROUNDS) {
      expect(
        contrastRatio(strong, background),
        `${strong} on ${background}`,
      ).toBeGreaterThanOrEqual(3);
    }
  });
});
