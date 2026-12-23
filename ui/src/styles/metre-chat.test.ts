import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const cssPath = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "./metre-chat.css");
const css = readFileSync(cssPath, "utf8");

const SCOPE = 'html[data-laolao-mode="metre"]';

type Block = { header: string; body: string };

/** 去掉注释，避免注释里的括号 / 逗号干扰选择器解析。 */
const stripped = css.replace(/\/\*[\s\S]*?\*\//g, "");

/** 在给定文本里按顶层（括号 / 方括号深度为 0）切成 { header, body } 块。 */
function topLevelBlocks(text: string): Block[] {
  const blocks: Block[] = [];
  let depthParen = 0;
  let depthBracket = 0;
  let depthBrace = 0;
  let headerStart = 0;
  let bodyStart = -1;
  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i];
    if (ch === "(") {
      depthParen += 1;
    } else if (ch === ")") {
      depthParen -= 1;
    } else if (ch === "[") {
      depthBracket += 1;
    } else if (ch === "]") {
      depthBracket -= 1;
    } else if (ch === "{" && depthParen === 0 && depthBracket === 0) {
      if (depthBrace === 0) {
        bodyStart = i + 1;
      }
      depthBrace += 1;
    } else if (ch === "}" && depthParen === 0 && depthBracket === 0) {
      depthBrace -= 1;
      if (depthBrace === 0) {
        blocks.push({
          header: text.slice(headerStart, bodyStart - 1).trim(),
          body: text.slice(bodyStart, i),
        });
        headerStart = i + 1;
        bodyStart = -1;
      }
    }
  }
  return blocks;
}

/** 选择器归一化：折叠空白，并去掉 :is( 后 / ) 前的空白，便于与期望字符串逐字比较。 */
function normalizeSelector(selector: string): string {
  return selector.replace(/\s+/g, " ").replace(/\(\s+/g, "(").replace(/\s+\)/g, ")").trim();
}

/** 按顶层逗号拆分选择器列表（:is(...) / [attr="a,b"] 里的逗号不拆）。 */
function splitSelectors(selectorList: string): string[] {
  const out: string[] = [];
  let depthParen = 0;
  let depthBracket = 0;
  let start = 0;
  for (let i = 0; i < selectorList.length; i += 1) {
    const ch = selectorList[i];
    if (ch === "(") {
      depthParen += 1;
    } else if (ch === ")") {
      depthParen -= 1;
    } else if (ch === "[") {
      depthBracket += 1;
    } else if (ch === "]") {
      depthBracket -= 1;
    } else if (ch === "," && depthParen === 0 && depthBracket === 0) {
      out.push(normalizeSelector(selectorList.slice(start, i)));
      start = i + 1;
    }
  }
  out.push(normalizeSelector(selectorList.slice(start)));
  return out.filter(Boolean);
}

/** 所有真实样式规则（展开 @media 包装，跳过 @keyframes 及其步骤）。 */
function styleRules(): Block[] {
  const rules: Block[] = [];
  for (const block of topLevelBlocks(stripped)) {
    if (block.header.startsWith("@media")) {
      for (const inner of topLevelBlocks(block.body)) {
        if (!inner.header.startsWith("@")) {
          rules.push(inner);
        }
      }
    } else if (block.header.startsWith("@keyframes")) {
      continue;
    } else {
      rules.push(block);
    }
  }
  return rules;
}

/** 按选择器文本取第一条匹配规则的声明块。 */
function declarationsFor(selector: string): string {
  const wanted = normalizeSelector(selector);
  const rule = styleRules().find((candidate) => splitSelectors(candidate.header).includes(wanted));
  expect(rule, `缺少规则：${selector}`).toBeDefined();
  return rule!.body;
}

function declarationsOf(selector: string): string {
  return declarationsFor(selector).replace(/\s+/g, " ").trim();
}

function expectRuleContains(selector: string, snippet: string): void {
  expect(declarationsOf(selector), `规则 ${selector} 应包含 ${snippet}`).toContain(snippet);
}

/** 含该选择器子串的全部规则声明块（用于同一选择器出现多条规则的情形）。 */
function declarationBlocksMatching(selector: string): string[] {
  return styleRules()
    .filter((rule) => splitSelectors(rule.header).some((candidate) => candidate.includes(selector)))
    .map((rule) => rule.body.replace(/\s+/g, " "));
}

function expectSomeBlockContains(selector: string, snippet: string): void {
  const blocks = declarationBlocksMatching(selector);
  expect(blocks.length, `缺少含 ${selector} 的规则`).toBeGreaterThan(0);
  expect(
    blocks.some((block) => block.includes(snippet)),
    `${selector} 应有 ${snippet}`,
  ).toBe(true);
}

const allRules = styleRules();
const allSelectors = allRules.flatMap((rule) => splitSelectors(rule.header));

describe("metre-chat.css 静态契约", () => {
  it("文件非空且体量合理", () => {
    expect(css.trim().length).toBeGreaterThan(4000);
    expect(allRules.length).toBeGreaterThanOrEqual(84);
  });

  it("不出现 !important", () => {
    expect(css).not.toContain("!important");
  });

  it("不出现 light-dark(", () => {
    expect(css).not.toContain("light-dark(");
  });

  it("注释与源码不含第三方品牌词", () => {
    const brands = [
      /t3/i,
      /openclaw/i,
      /claude/i,
      /anthropic/i,
      /github/i,
      /lucide/i,
      /openai/i,
      /gemini/i,
      /copilot/i,
    ];
    for (const brand of brands) {
      expect(css, `命中第三方品牌词 ${brand}`).not.toMatch(brand);
    }
  });

  it("不挂全局选择器（:root / body / * / html 裸选择器）", () => {
    for (const selector of allSelectors) {
      expect([":root", "body", "html", "*"]).not.toContain(selector);
    }
    expect(css).not.toContain(":root");
  });

  it('每条样式规则都被 html[data-laolao-mode="metre"] 限定', () => {
    expect(allSelectors.length).toBeGreaterThanOrEqual(87);
    for (const selector of allSelectors) {
      expect(selector.startsWith(SCOPE), `未限定作用域：${selector}`).toBe(true);
    }
  });

  it("data-laolao-mode 只取 metre，不泄露到其他五种模式", () => {
    // 只看去掉注释后的源码，注释里提到 mode 不算选择器
    expect(stripped).not.toMatch(/data-laolao-mode(?!="metre")/);
    expect(stripped).not.toMatch(/data-laolao-mode\s*[~|^$*]=/);
    expect(css).not.toMatch(/data-laolao-mode\s*=\s*["'](?!metre["'])/);
  });

  it("@media 里的规则同样带作用域，且尊重 reduced-motion", () => {
    const mediaBlocks = topLevelBlocks(stripped).filter((block) =>
      block.header.startsWith("@media"),
    );
    expect(mediaBlocks.length).toBeGreaterThan(0);
    const reduced = mediaBlocks.find((block) => block.header.includes("prefers-reduced-motion"));
    expect(reduced).toBeDefined();
    for (const inner of topLevelBlocks(reduced!.body)) {
      for (const selector of splitSelectors(inner.header)) {
        expect(selector.startsWith(SCOPE)).toBe(true);
      }
    }
    expectSomeBlockContains(`${SCOPE} .chat-group.pk-metre-pin-flash`, "animation-duration: 1ms");
  });

  it("日夜两套小字色都派生自 --metre-muted", () => {
    const day = declarationsFor(SCOPE);
    expect(day.replace(/\s+/g, " ")).toContain(
      "--metre-chat-small: color-mix(in srgb, var(--metre-muted) 88%, #000)",
    );
    const night = declarationsFor(`${SCOPE}:is([data-pinkie-night], [data-theme="dark"])`);
    expect(night.replace(/\s+/g, " ")).toContain(
      "--metre-chat-small: color-mix(in srgb, var(--metre-muted) 86%, #fff)",
    );
  });

  it("斜杠菜单换成谱纸底、墨线、钴蓝命令名与衬线分组名", () => {
    expectRuleContains(`${SCOPE} .slash-menu`, "background: var(--metre-surface)");
    expectRuleContains(`${SCOPE} .slash-menu`, "border: 1px solid var(--metre-line-strong)");
    expectRuleContains(`${SCOPE} .slash-menu`, "border-radius: 8px");
    expectRuleContains(`${SCOPE} .slash-menu`, "box-shadow: var(--metre-pop-shadow)");
    expectRuleContains(`${SCOPE} .slash-menu-group__label`, "font-family: var(--metre-serif)");
    expectRuleContains(`${SCOPE} .slash-menu-group__label`, "font-style: italic");
    expectRuleContains(`${SCOPE} .slash-menu-group__label`, "text-transform: none");
    expectRuleContains(`${SCOPE} .slash-menu-name`, "color: var(--metre-cobalt)");
    expectRuleContains(`${SCOPE} .slash-menu-name`, "font-family: var(--metre-mono)");
    expectRuleContains(`${SCOPE} .slash-menu-args`, "color: var(--metre-chat-small)");
    expectSomeBlockContains(`${SCOPE} .slash-menu-args`, "opacity: 1");
  });

  it("引用回复条：左侧钴蓝细线、不圆、小字色", () => {
    expectRuleContains(`${SCOPE} .chat-reply-pill`, "background: var(--metre-cobalt-soft)");
    expectRuleContains(`${SCOPE} .chat-reply-pill`, "border-left: 2px solid var(--metre-cobalt)");
    expectRuleContains(`${SCOPE} .chat-reply-pill`, "border-radius: 0 4px 4px 0");
    expectRuleContains(`${SCOPE} .chat-reply-pill`, "color: var(--metre-chat-small)");
    expectRuleContains(
      `${SCOPE} .chat-reply-preview`,
      "linear-gradient(var(--metre-cobalt-soft), var(--metre-cobalt-soft)) var(--metre-surface)",
    );
  });

  it("新消息签条：中文文案、隐藏原文、钴蓝图标与悬停态", () => {
    expectRuleContains(`${SCOPE} .chat-new-messages`, "font-size: 0");
    expectRuleContains(`${SCOPE} .chat-new-messages`, "border-radius: 4px");
    expectRuleContains(`${SCOPE} .chat-new-messages::after`, 'content: "有新消息，回到底部"');
    expectRuleContains(`${SCOPE} .chat-new-messages::after`, "font-size: 12px");
    expectRuleContains(`${SCOPE} .chat-new-messages svg`, "color: var(--metre-cobalt)");
    expectRuleContains(`${SCOPE} .chat-new-messages:hover`, "background: var(--metre-hover)");
    expectRuleContains(`${SCOPE} .chat-new-messages:hover`, "border-color: var(--metre-cobalt)");
  });

  it("长过程折叠：满铺内阴影盖悬停底，正文左线改用内阴影", () => {
    expectRuleContains(
      `${SCOPE} .chat-timeline-overflow > summary:hover`,
      "box-shadow: inset 0 0 0 999px var(--metre-hover)",
    );
    expectRuleContains(
      `${SCOPE} .chat-timeline-overflow > summary:hover`,
      "color: var(--metre-text)",
    );
    expectRuleContains(`${SCOPE} .chat-timeline-overflow__body`, "border-left-width: 0");
    expectRuleContains(
      `${SCOPE} .chat-timeline-overflow__body`,
      "box-shadow: inset 1px 0 0 var(--metre-line-strong)",
    );
    expectRuleContains(`${SCOPE} .chat-timeline-overflow > summary::before`, 'content: "▸ "');
    expectRuleContains(`${SCOPE} .chat-timeline-overflow[open] > summary::before`, 'content: "▾ "');
  });

  it("无用量时只让普通模型标签折长词，不动弹层摘要", () => {
    const label = `${SCOPE} .chat-group.assistant span.msg-meta__summary > .msg-meta__model`;
    expectRuleContains(label, "white-space: normal");
    expectRuleContains(label, "overflow-wrap: anywhere");
    const wrapping = allRules.filter(
      (rule) => rule.header.includes(".msg-meta__model") && rule.body.includes("overflow-wrap"),
    );
    expect(wrapping.flatMap((rule) => splitSelectors(rule.header))).toEqual([label]);
  });

  it("消息小字：弹层换皮、模型等宽、警告与危险色", () => {
    expectRuleContains(`${SCOPE} .msg-meta`, "color: var(--metre-chat-small)");
    expectRuleContains(`${SCOPE} .msg-meta__details`, "background: var(--metre-surface)");
    expectRuleContains(`${SCOPE} .msg-meta__details`, "font-family: var(--metre-mono)");
    expectRuleContains(`${SCOPE} .msg-meta__details`, "font-size: 11px");
    expectRuleContains(`${SCOPE} .msg-meta__model`, "background: var(--metre-hover)");
    expectRuleContains(`${SCOPE} .msg-meta__ctx--warn`, "color: var(--metre-v4)");
    expectRuleContains(`${SCOPE} .msg-meta__ctx--danger`, "color: var(--metre-danger)");
    expectRuleContains(`${SCOPE} .msg-meta__ctx--danger`, "font-weight: 600");
  });

  it("代码块：表头谱纸底、正文满铺内阴影、语法高亮映射声部色", () => {
    expectRuleContains(`${SCOPE} .chat-text .code-block-wrapper`, "border-radius: 6px");
    expectRuleContains(`${SCOPE} .chat-text .code-block-header`, "background: var(--metre-art)");
    expectRuleContains(`${SCOPE} .chat-text .code-block-lang`, "font-family: var(--metre-mono)");
    expectRuleContains(
      `${SCOPE} .chat-text .code-block-wrapper pre`,
      "box-shadow: inset 0 0 0 9999px var(--metre-bg)",
    );
    expectRuleContains(`${SCOPE} .chat-text .code-block-wrapper pre`, "border-width: 0");
    expectRuleContains(
      `${SCOPE} .chat-text .code-block-wrapper pre code`,
      "box-shadow: inset 0 0 0 9999px var(--metre-bg)",
    );
    const highlight = (selector: string): string =>
      declarationsOf(`${SCOPE} .chat-text .code-block-wrapper pre code.hljs ${selector}`);
    expect(
      highlight(
        ":is(.hljs-keyword, .hljs-selector-tag, .hljs-subst, .hljs-attr, .hljs-attribute, .hljs-name, .hljs-selector-class, .hljs-symbol, .hljs-bullet, .hljs-link)",
      ),
    ).toContain("color: var(--metre-v1)");
    expect(highlight(":is(.hljs-string, .hljs-doctag, .hljs-regexp)")).toContain(
      "color: var(--metre-v2)",
    );
    expect(
      highlight(":is(.hljs-number, .hljs-literal, .hljs-variable, .hljs-template-variable)"),
    ).toContain("color: var(--metre-v4)");
    expect(
      highlight(":is(.hljs-type, .hljs-built_in, .hljs-builtin-name, .hljs-class .hljs-title)"),
    ).toContain("color: var(--metre-v3)");
    expect(
      highlight(":is(.hljs-title, .hljs-section, .hljs-selector-id, .hljs-function .hljs-title)"),
    ).toContain("font-weight: 600");
    expect(highlight(":is(.hljs-comment, .hljs-quote, .hljs-meta)")).toContain(
      "font-style: normal",
    );
    expect(highlight(".hljs-deletion")).toContain("background: var(--metre-v4-soft)");
    expect(highlight(".hljs-addition")).toContain("background: var(--metre-v2-soft)");
  });

  it("会话目录：:not(#_m1) 压夜间阴影规则、谱纸底、不写圆角", () => {
    const selector = `${SCOPE}:not(#_m1) .pinkie-outline`;
    expectRuleContains(selector, "background: var(--metre-surface)");
    expectRuleContains(selector, "box-shadow: var(--metre-pop-shadow)");
    expect(declarationsFor(selector)).not.toContain("border-radius");
    expectRuleContains(`${SCOPE} .pinkie-outline__head`, "border-bottom-color: var(--metre-line)");
    expectRuleContains(
      `${SCOPE} .pinkie-outline__item:is(:hover, :focus-visible)`,
      "background: var(--metre-hover)",
    );
    expectRuleContains(`${SCOPE} .pinkie-outline__time`, "font-family: var(--metre-mono)");
  });

  it("长粘贴附件条：放宽宽度、方键关闭、聚焦环画在格子上", () => {
    expectRuleContains(`${SCOPE} .chat-attachment-thumb--file`, "width: max-content");
    expectRuleContains(`${SCOPE} .chat-attachment-thumb--file`, "max-width: min(360px, 100%)");
    expectRuleContains(`${SCOPE} .chat-attachment-thumb .chat-attachment-remove`, "width: 22px");
    expectRuleContains(
      `${SCOPE} .chat-attachment-thumb .chat-attachment-remove`,
      "border-radius: 3px",
    );
    expectRuleContains(`${SCOPE} .chat-attachment-thumb:has(> img:focus-visible)`, "z-index: 3");
    expectRuleContains(
      `${SCOPE} .chat-attachment-thumb:has(> img:focus-visible)`,
      "outline: 2px solid var(--metre-cobalt)",
    );
    expectRuleContains(
      `${SCOPE} .chat-attachment-thumb:has(> img:focus-visible)`,
      "outline-offset: 2px",
    );
  });

  it("置顶消息：静止隐藏、已置顶钴蓝并排到页脚最前、列表与取消键", () => {
    expectRuleContains(`${SCOPE} .chat-group-footer__meta > .pk-metre-pin`, "opacity: 0");
    expectSomeBlockContains(
      `${SCOPE} .chat-group-footer__meta > .pk-metre-pin[aria-pressed="true"]`,
      "color: var(--metre-cobalt)",
    );
    expectSomeBlockContains(
      `${SCOPE} .chat-group-footer__meta > .pk-metre-pin[aria-pressed="true"]`,
      "order: -1",
    );
    expectRuleContains(
      `${SCOPE} .chat-group.user .chat-group-footer__meta > .pk-metre-pin`,
      "margin-left: -5px",
    );
    expectRuleContains(`${SCOPE} .pk-metre-pins`, "width: min(760px, calc(100% - 32px))");
    expectRuleContains(`${SCOPE} .pk-metre-pins__list`, "max-height: 200px");
    expectRuleContains(`${SCOPE} .pk-metre-pins__x`, "min-height: 24px");
    expectRuleContains(`${SCOPE} .pk-metre-pins__status:empty`, "display: none");
  });

  it("Windows 经典外壳的 Metre 分屏标题仅保留 12px 右侧窗口键空间", () => {
    const selector = `${SCOPE}[data-pinkie-platform="windows"][data-laolao-classic-shell="1"] .chat-split-view__pane > .chat-pane__header`;
    expect(declarationsOf(selector)).toBe("--pinkie-caption-reserve: 12px;");
    const reserveRules = allRules.filter((rule) => rule.body.includes("--pinkie-caption-reserve:"));
    expect(reserveRules.map((rule) => splitSelectors(rule.header))).toEqual([[selector]]);
  });

  it("跳转闪烁动画使用钴蓝内阴影且不改写关键帧外的规则", () => {
    expectRuleContains(
      `${SCOPE} .chat-group.pk-metre-pin-flash`,
      "animation: pk-metre-pin-flash 1.2s ease-out",
    );
    expect(css).toContain("@keyframes pk-metre-pin-flash");
    const keyframes = topLevelBlocks(stripped).find(
      (block) => block.header === "@keyframes pk-metre-pin-flash",
    );
    expect(keyframes, "缺少 @keyframes pk-metre-pin-flash").toBeDefined();
    const steps = topLevelBlocks(keyframes!.body).map((step) => ({
      header: step.header,
      body: step.body.replace(/\s+/g, " ").trim(),
    }));
    expect(steps).toEqual([
      { header: "from", body: "box-shadow: inset 2px 0 0 var(--metre-cobalt);" },
      { header: "to", body: "box-shadow: inset 2px 0 0 transparent;" },
    ]);
  });

  it("悬停 / 夜间变量引用充足，全部走 Metre 变量而非硬编码颜色", () => {
    expect((css.match(/var\(--metre-hover\)/g) ?? []).length).toBeGreaterThanOrEqual(11);
    expect((css.match(/var\(--metre-cobalt\)/g) ?? []).length).toBeGreaterThanOrEqual(13);
    expect((css.match(/var\(--metre-chat-small\)/g) ?? []).length).toBeGreaterThanOrEqual(20);
    expect((css.match(/var\(--metre-line-strong\)/g) ?? []).length).toBeGreaterThanOrEqual(12);
    // 正文声明只允许小字色派生里的 #000 / #fff，实测色值只出现在注释里
    const hexes = stripped.match(/#[0-9a-fA-F]{3,8}\b/g) ?? [];
    expect(hexes.toSorted()).toEqual(["#000", "#fff"]);
    expect(css).toContain("#69655E");
    expect(css).toContain("#A09D95");
  });
});
