import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const here = path.dirname(fileURLToPath(import.meta.url));
const layoutCss = readFileSync(path.resolve(here, "./layout.css"), "utf8");
const shotScript = readFileSync(
  path.resolve(here, "../../../../tools/pr-shots/composer-close-dot-gap.mjs"),
  "utf8",
);

// Metre 皮肤注入（laolao-metre-skin.css）里画节拍点的那条规则的几何与特异性。
const SKIN_DOT_LEFT = 2;
const SKIN_DOT_WIDTH = 4;
const SKIN_SELECTOR =
  'html[data-laolao-mode="metre"]:not(#_m1):not(#_m2):not(#_m3):not(#_m4):not(#_m5) .agent-chat__input .pinkie-effort-trigger';
const PICKER_SELECTOR =
  "html:not(#_pinkie-model-surface):not(#_pinkie-model-surface-override):not(#_pinkie-model-night) .pinkie-effort-trigger";

const BANNED = [["!", "important"].join(""), [":host", "-context("].join("")];

function stripComments(css: string): string {
  return css.replace(/\/\*[\s\S]*?\*\//g, "");
}

function findRule(css: string, test: (selector: string) => boolean) {
  const plain = stripComments(css);
  const re = /([^{}]+)\{([^{}]*)\}/g;
  for (let m = re.exec(plain); m; m = re.exec(plain)) {
    const selector = m[1].replace(/\s+/g, " ").trim();
    if (test(selector)) {
      return { selector, body: m[2] };
    }
  }
  return null;
}

/** 只覆盖本文件用到的选择器语法：#id、.class、[attr]、:not(…)、元素名。 */
function specificity(selector: string): [number, number, number] {
  const flat = selector.replace(/:not\(([^()]*)\)/g, " $1 ");
  const ids = (flat.match(/#[\w-]+/g) || []).length;
  const classes = (flat.match(/\.[\w-]+/g) || []).length + (flat.match(/\[[^\]]+\]/g) || []).length;
  const bare = flat.replace(/\[[^\]]+\]/g, "").replace(/[#.][\w-]+/g, "");
  const types = (bare.match(/(?:^|\s)[a-z][\w-]*/gi) || []).length;
  return [ids, classes, types];
}

function beats(a: [number, number, number], b: [number, number, number]): boolean {
  for (let i = 0; i < 3; i += 1) {
    if (a[i] !== b[i]) {
      return a[i] > b[i];
    }
  }
  return false;
}

const rule = findRule(
  layoutCss,
  (s) => s.includes(".pinkie-effort-trigger") && s.includes(":not(#_m6)"),
);

describe("composer「• 关闭」档位点与文字间距", () => {
  it("layout.css 里有专门的 Metre 档位按钮左内边距规则", () => {
    expect(rule).not.toBeNull();
    expect(rule?.selector).toContain('html[data-laolao-mode="metre"]');
    expect(rule?.selector).toContain(".agent-chat__input .pinkie-effort-trigger");
  });

  it("点右缘到文字左缘 >= 4px", () => {
    const padding = Number(/padding-left:\s*([\d.]+)px/.exec(rule?.body || "")?.[1]);
    expect(Number.isFinite(padding)).toBe(true);
    const gap = padding - (SKIN_DOT_LEFT + SKIN_DOT_WIDTH);
    expect(gap).toBeGreaterThanOrEqual(4);
    expect(gap).toBeLessThanOrEqual(6);
  });

  it("特异性压过 Metre 皮肤与碧琪选择器注入，无需强制标记", () => {
    const ours = specificity(rule?.selector || "");
    expect(ours).toEqual([6, 3, 1]);
    expect(specificity(SKIN_SELECTOR)).toEqual([5, 3, 1]);
    expect(beats(ours, specificity(SKIN_SELECTOR))).toBe(true);
    expect(beats(ours, specificity(PICKER_SELECTOR))).toBe(true);
  });

  it("新规则与截图脚本不含禁用写法", () => {
    const tail = layoutCss.slice(layoutCss.indexOf("M-close"));
    for (const literal of BANNED) {
      expect(tail).not.toContain(literal);
      expect(shotScript).not.toContain(literal);
    }
    expect(shotScript).not.toContain(["process", ".cwd("].join(""));
    expect(shotScript).not.toContain(["Mutation", "Observer"].join(""));
  });

  it("截图脚本实测间距并断言 >= 4px，且等开屏隐藏", () => {
    expect(shotScript).toContain("#laolao-splash");
    expect(shotScript).toMatch(/gap\s*<\s*4/);
  });
});
