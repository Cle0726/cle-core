import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

// M-gray：输入框占位字、Metre「Rest」、侧栏「刚刚」这几处次要灰字的颜色变量，
// 日 / 夜对实际底色 ≥ 4.8:1（WCAG 2.1 相对亮度；比 4.5 多留抗锯齿余量）。
// 规则住在 ui/src/styles/boot/897-m-gray-contrast.css（registry 自动收，级联末尾）；
// skin-theme.css / metre-contrast.css 不进 control-ui 产物，只在这里读它的 --accent / --muted-strong 配方。
const here = path.dirname(fileURLToPath(import.meta.url));
const read = (file: string) => readFileSync(path.join(here, file), "utf8");
const skin = read("../skin-theme.css");
const surface = read("../sidebar-surface.css");
const metre = read("../metre-contrast.css");
const boot = read("897-m-gray-contrast.css");
const shots = read("../../../../tools/pr-shots/m-gray-contrast.mjs");
const MIN = 4.8;

type Rgb = [number, number, number];

function hex(value: string): Rgb {
  const raw = value.replace("#", "");
  return [0, 2, 4].map((i) => Number.parseInt(raw.slice(i, i + 2), 16)) as Rgb;
}
function mix(a: Rgb, b: Rgb, weight: number): Rgb {
  return a.map((v, i) => Math.round(v * weight + b[i] * (1 - weight))) as Rgb;
}
function luminance(rgb: Rgb): number {
  const [r, g, b] = rgb.map((v) => {
    const c = v / 255;
    return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}
function contrast(a: Rgb, b: Rgb): number {
  const x = luminance(a);
  const y = luminance(b);
  return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05);
}
function minContrast(fg: Rgb, backgrounds: Rgb[]): number {
  return Math.min(...backgrounds.map((bg) => contrast(fg, bg)));
}
const normalize = (text: string) =>
  text.replace(/\s+/g, " ").replace(/\(\s+/g, "(").replace(/\s+\)/g, ")").trim();

/** 同一选择器（空白归一）所有规则的声明合并，后写的覆盖先写的；忽略注释。 */
function rule(css: string, selector: string): Map<string, string> {
  const want = normalize(selector);
  const out = new Map<string, string>();
  for (const match of css.replace(/\/\*[\s\S]*?\*\//g, "").matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
    if (normalize(match[1]) !== want) {
      continue;
    }
    for (const decl of match[2].split(";")) {
      const at = decl.indexOf(":");
      if (at > 0) {
        out.set(decl.slice(0, at).trim(), normalize(decl.slice(at + 1)).toLowerCase());
      }
    }
  }
  return out;
}

const WHITE = hex("#ffffff");
const BLACK = hex("#000000");
// skin-theme.css 六个模式（默认 / chat / project / thinking / learning / unrestricted）的强调色与 --muted-strong
const PINKIE = [
  ["#e94f91", "#805269"],
  ["#e94f91", "#815064"],
  ["#3f8f92", "#4c7478"],
  ["#9164ad", "#735a89"],
  ["#7d76b5", "#5e658e"],
  ["#d64f79", "#814a61"],
].map(([accent, strong]) => ({ accent, strong }));
// 日间：输入框 / 侧栏白底、悬停粉底、雾板最浓处（accent 26%）、选中行（accent 10%）
const pinkieDay = (a: Rgb) => [WHITE, hex("#ffe8f0"), mix(a, WHITE, 0.26), mix(a, WHITE, 0.1)];
// 夜间：雾板底 / 卡片底、雾板深处（accent 16%）、选中行、悬停（白 7%）
const pinkieNight = (a: Rgb) => [
  hex("#1d1621"),
  hex("#241b29"),
  mix(a, hex("#1d1621"), 0.16),
  mix(a, hex("#2a2030"), 0.1),
  mix(WHITE, hex("#241b29"), 0.07),
];

const P = "html:not([data-laolao-plain-composer])";
const NIGHT = ':is([data-pinkie-night], [data-theme-mode="dark"])';
const M = 'html[data-laolao-mode="metre"]:not(#_m1):not(#_m2):not(#_m3)';
const M_NIGHT = `${M}:is([data-pinkie-night], [data-theme="dark"])`;

describe("M-gray secondary gray contrast", () => {
  it("the rules live in styles/boot (auto-collected) and not in the frozen entry", () => {
    const registry = read("../../boot/registry.ts");
    expect(registry).toContain('import.meta.glob("../styles/boot/*.css", { eager: true })');
    const styles = read("../../styles.css");
    expect(styles).not.toMatch(/@import\s+["'][^"']*styles\/boot\//u);
    // 本单不再往这三个不进产物的文件里加规则
    expect(skin).not.toContain("M-gray");
    expect(surface).not.toContain("M-gray");
    expect(metre).not.toContain("M-gray");
  });

  it("Pinkie composer placeholder is >= 4.8:1 day and night in every mode", () => {
    const combo = ".agent-chat__composer-combobox textarea";
    expect(rule(boot, `${P} ${combo}`).get("--fog-muted")).toBe(
      "color-mix(in srgb, var(--muted-strong) 78%, #000)",
    );
    expect(rule(boot, `${P}${NIGHT} ${combo}`).get("--fog-muted")).toBe("#b0a0a9");
    const fill = rule(boot, `${P}:not([data-laolao-mode="metre"]) ${combo}::placeholder`);
    expect(fill.get("-webkit-text-fill-color")).toBe("var(--fog-muted)");
    for (const { accent, strong } of PINKIE) {
      expect(skin).toContain(`--accent: ${accent};`);
      expect(skin).toContain(`--muted-strong: ${strong};`);
      const day = mix(hex(strong), BLACK, 0.78);
      expect(minContrast(day, pinkieDay(hex(accent)))).toBeGreaterThanOrEqual(MIN);
      expect(minContrast(hex("#b0a0a9"), pinkieNight(hex(accent)))).toBeGreaterThanOrEqual(MIN);
    }
  });

  it("Metre placeholder (opacity .85), Rest and sidebar 刚刚 are >= 4.8:1 day and night", () => {
    const combo = ".agent-chat__composer-combobox";
    // 侧栏那条只写在「不开高对比」的媒体块里，rule() 按平铺文本解析，这里先把块取出来。
    const media = boot.slice(boot.indexOf("@media not all and (prefers-contrast: more)"));
    expect(media).toContain("@media not all and (prefers-contrast: more)");
    const sideRow =
      "aside.sidebar .sidebar-recent-session:not(.sidebar-recent-session--active) time.pinkie-session-time";
    const tokens = [
      rule(boot, `${M} ${combo}`).get("--metre-muted"),
      rule(boot, `${M_NIGHT} ${combo}`).get("--metre-muted"),
      rule(media, `${M} ${sideRow}`).get("--metre-side-muted"),
      rule(media, `${M_NIGHT} ${sideRow}`).get("--metre-side-muted"),
    ];
    expect(tokens).toEqual(["#57534c", "#ada9a0", "#5e5a53", "#ada9a0"]);
    // 收窄后的边界：组日期、高亮行、Pinkie 侧栏都不在本单里（各自吃 main 的 token）。
    const code = (text: string) => text.replace(/\/\*[\s\S]*?\*\//g, "");
    for (const text of [code(boot), code(media)]) {
      expect(text).not.toContain("pinkie-session-date");
      expect(text).not.toContain("--sb-muted");
    }
    expect(code(media)).not.toContain("sidebar-recent-session--active .pinkie-session-time");
    expect(code(boot)).not.toContain(".sidebar :is(");
    // 占位字：皮肤样式表 opacity .85 叠在输入框表面上
    expect(contrast(mix(hex("#57534c"), WHITE, 0.85), WHITE)).toBeGreaterThanOrEqual(MIN);
    const nightSurface = hex("#232321");
    expect(contrast(mix(hex("#ada9a0"), nightSurface, 0.85), nightSurface)).toBeGreaterThanOrEqual(
      MIN,
    );
    // 「Rest」不可用时实色：表面与悬停底
    expect(minContrast(hex("#57534c"), [WHITE, hex("#efede8")])).toBeGreaterThanOrEqual(MIN);
    expect(minContrast(hex("#ada9a0"), [nightSurface, hex("#1f1f1d")])).toBeGreaterThanOrEqual(MIN);
    // 侧栏底 / 悬停 / 选中行
    const sideDay = ["#f0efeb", "#e8e6e0", "#e1ded7"].map(hex);
    const sideNight = ["#111110", "#1c1c1b", "#292927"].map(hex);
    expect(minContrast(hex("#5e5a53"), sideDay)).toBeGreaterThanOrEqual(MIN);
    expect(minContrast(hex("#ada9a0"), sideNight)).toBeGreaterThanOrEqual(MIN);
  });

  it("keeps the touched files free of forced overrides and banned APIs", () => {
    const banned = [
      ["!", "important"],
      [":host", "-context("],
      ["Mutation", "Observer"],
      ["process", ".cwd("],
    ].map((parts) => parts.join(""));
    for (const text of [boot, shots, skin, surface, metre]) {
      for (const literal of banned) {
        expect(text.includes(literal)).toBe(false);
      }
    }
  });
});
