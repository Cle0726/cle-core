// M-gray: secondary grey text contrast, Pinkie mode and Metre mode, 1440 / 820, day / night.
//   Pinkie: composer placeholder + sidebar time (the Pinkie list never writes 刚刚 -> 刚刚 is N/A here)
//   Metre:  composer placeholder + Rest + sidebar 刚刚
// Each target is measured twice in the real browser: the computed colour (text alpha x every
// ancestor opacity) against the background composited up to the first opaque layer, and the
// real pixels of an element screenshot (the inkiest pixel against the dominant one). Both must
// be >= 4.5:1.
//
// Every cell (mode x width x theme) runs to the end and every measurement is collected before
// anything is thrown: a target that is not in the DOM, an empty session list or a text that is
// not the expected one is a failure, never a silent skip. Sidebar targets at 820 first open the
// real drawer (.topbar-nav-toggle); a drawer that will not open is reported, not skipped.
// The rules under test live in ui/src/styles/boot/897-m-gray-contrast.css (auto-collected by
// ui/src/boot/registry.ts); skin-theme.css / metre-contrast.css never reach the control-ui bundle.
// Run with:
//   SHOTS_MODE=pinkie node --import tsx tools/pr-shots/m-gray-contrast.mjs --out shots
import { captureShots } from "./lib.mjs";

if ((process.env.SHOTS_MODE || "pinkie") !== "pinkie") {
  throw new Error("m-gray-contrast.mjs needs SHOTS_MODE=pinkie");
}
const MIN = 4.5;
const TARGETS = ["#57534c", "#b0a0a9"];
const TOKENS = [
  "--fog-muted",
  "--muted",
  "--muted-strong",
  "--metre-muted",
  "--metre-side-muted",
  "--sb-muted",
];
// ui/src/lib/classic-shell/classic-shell.ts:37-77 (same table in laolao-classic-shell.js:291-296)
const COMPOSER_HINT = {
  chat: "和碧琪聊点什么吧～",
  project: "这次要碧琪做什么？",
  thinking: "有什么想法，说给碧琪听听",
  learning: "今天想学点什么？",
  unrestricted: "想说什么都可以～",
  metre: "要做什么？",
};

function scenario(sessionKey, agentId) {
  // Per cell, not per module: the sidebar labels are relative ("刚刚" / "3 分钟前"), so a
  // module-level timestamp makes the last cells miss the 刚刚 target just because the run is slow.
  const now = Date.now();
  return {
    assistantName: "Pinkie",
    sessionKey,
    models: [{ provider: "openai", id: "gpt-5.5", name: "GPT-5.5" }],
    historyMessages: [
      {
        role: "user",
        content: [{ type: "text", text: "把昨天的笔记整理一下。" }],
        timestamp: now - 130_000,
      },
      {
        role: "assistant",
        model: "gpt-5.5",
        provider: "openai",
        content: [{ type: "text", text: "好的，已经按日期整理好了。" }],
        stopReason: "stop",
        timestamp: now - 120_000,
      },
    ],
    methodResponses: {
      "skills.status": {
        workspaceDir: "/mock/workspace",
        managedSkillsDir: "/mock/skills",
        skills: [],
      },
      "pinkie.session.lineage": { children: {}, states: {}, away: {} },
      "pinkie.session.title.metadata": { rows: {} },
      "pinkie.guard.metreStatus": { locked: false, required: false, unlocked: true },
      "pinkie.metre.today": { ok: true },
      "sessions.list": {
        count: 2,
        defaults: { model: "gpt-5.5", modelProvider: "openai", contextTokens: null },
        path: "",
        ts: now,
        sessions: [sessionKey, `agent:${agentId}:older`].map((key, index) => ({
          key,
          agentId,
          kind: "direct",
          label: index ? "上一个对话" : "当前对话",
          displayName: index ? "上一个对话" : "当前对话",
          model: "gpt-5.5",
          modelProvider: "openai",
          lastMessagePreview: "已经按日期整理好了。",
          updatedAt: now - index * 1000,
        })),
      },
    },
  };
}

// Runs in the page: everything measurable about one target.
function inspectTarget({ selector, text, placeholder, tokens, targets }) {
  const splitTop = (input) => {
    const out = [];
    let depth = 0;
    let cur = "";
    for (const ch of input) {
      if (ch === "(") depth += 1;
      if (ch === ")") depth -= 1;
      if (ch === "," && depth === 0) {
        out.push(cur.trim());
        cur = "";
        continue;
      }
      cur += ch;
    }
    if (cur.trim()) out.push(cur.trim());
    return out;
  };
  const parse = (value) => {
    const raw = String(value ?? "").trim();
    if (!raw) return null;
    if (raw.startsWith("#")) {
      const body = raw.slice(1);
      const full = body.length === 3 ? [...body].map((c) => c + c).join("") : body.slice(0, 6);
      if (!/^[0-9a-f]{6}$/i.test(full)) return null;
      return { rgb: [0, 2, 4].map((i) => Number.parseInt(full.slice(i, i + 2), 16)), a: 1 };
    }
    const mix = raw.match(/^color-mix\(\s*in srgb\s*,\s*([\s\S]+)\)$/i);
    if (mix) {
      const parts = splitTop(mix[1]);
      if (parts.length !== 2) return null;
      const read = (part) => {
        const m = part.match(/^([\s\S]+?)\s+([\d.]+)%$/);
        return m
          ? { color: parse(m[1]), weight: Number(m[2]) / 100 }
          : { color: parse(part), weight: null };
      };
      const a = read(parts[0]);
      const b = read(parts[1]);
      if (!a.color || !b.color) return null;
      const wa = a.weight ?? (b.weight === null ? 0.5 : 1 - b.weight);
      const wb = b.weight ?? 1 - wa;
      const sum = wa + wb || 1;
      return { rgb: a.color.rgb.map((v, i) => (v * wa + b.color.rgb[i] * wb) / sum), a: 1 };
    }
    const n = raw.match(/[\d.]+/g)?.map(Number) ?? [];
    if (n.length < 3) return null;
    const srgb = /^color\(srgb/.test(raw);
    return { rgb: n.slice(0, 3).map((v) => (srgb ? v * 255 : v)), a: n.length > 3 ? n[3] : 1 };
  };
  const hex = (rgb) =>
    "#" +
    rgb
      .map((v) =>
        Math.max(0, Math.min(255, Math.round(v)))
          .toString(16)
          .padStart(2, "0"),
      )
      .join("");
  const over = (top, a, bottom) => top.map((v, i) => v * a + bottom[i] * (1 - a));
  const lum = (rgb) => {
    const [r, g, b] = rgb.map((v) => {
      const c = v / 255;
      return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
    });
    return 0.2126 * r + 0.7152 * g + 0.0722 * b;
  };
  const ratio = (x, y) => (Math.max(lum(x), lum(y)) + 0.05) / (Math.min(lum(x), lum(y)) + 0.05);

  const all = [...document.querySelectorAll(selector)];
  const visible = all.filter((node) => node.getClientRects().length > 0);
  const wanted = text
    ? visible.filter((node) => (node.textContent || "").trim() === text)
    : visible;
  const evidence = {
    matched: all.length,
    visible: visible.length,
    texts: visible.slice(0, 8).map((node) => ({
      text: (node.textContent || "").trim().slice(0, 24),
      placeholder: node.getAttribute("placeholder"),
      at: node.dataset ? (node.dataset.at ?? null) : null,
    })),
  };
  const el = wanted[0];
  if (!el) return { ...evidence, missing: true };

  const style = getComputedStyle(el, placeholder ? "::placeholder" : null);
  const fill = style.webkitTextFillColor;
  const fgRaw = fill && !/rgba?\(0, 0, 0, 0\)/.test(fill) ? fill : style.color;
  const fg = parse(fgRaw) ?? { rgb: [0, 0, 0], a: 1 };
  const ownOpacity = placeholder ? Number(style.opacity || 1) : 1;
  let alpha = fg.a * ownOpacity;
  const layers = [];
  for (let node = el; node; node = node.parentElement) {
    const s = getComputedStyle(node);
    alpha *= Number(s.opacity);
    const bg = parse(s.backgroundColor);
    if (bg && bg.a > 0) layers.push(bg);
    if (bg && bg.a >= 1) break;
  }
  let base = parse(getComputedStyle(document.body).backgroundColor)?.rgb ?? [255, 255, 255];
  for (const layer of layers.toReversed()) base = over(layer.rgb, layer.a, base);
  const painted = over(fg.rgb, alpha, base);
  const box = el.getBoundingClientRect();
  const tokensOut = {};
  for (const name of tokens) {
    const raw = getComputedStyle(el).getPropertyValue(name).trim();
    const c = parse(raw);
    tokensOut[name] = { raw, hex: c ? hex(c.rgb) : null };
  }
  const fgHex = hex(fg.rgb);
  const paintedHex = hex(painted);
  return {
    ...evidence,
    missing: false,
    actualText: placeholder ? el.getAttribute("placeholder") || "" : (el.textContent || "").trim(),
    value: placeholder ? (el.value ?? "") : null,
    ariaDisabled: Boolean(el.closest('[aria-disabled="true"]')),
    fgRaw,
    fgHex,
    fgAlpha: Number(fg.a.toFixed(3)),
    opacityChain: Number(alpha.toFixed(3)),
    placeholderOpacity: placeholder ? ownOpacity : null,
    paintedFgHex: paintedHex,
    bgHex: hex(base),
    computed: Number(ratio(painted, base).toFixed(2)),
    tokens: tokensOut,
    equalsTarget: targets.filter((t) => t === fgHex || t === paintedHex),
    clip: { x: box.x, y: box.y, width: Math.max(1, box.width), height: Math.max(1, box.height) },
    inViewport:
      box.top >= 0 && box.left >= 0 && box.bottom <= innerHeight && box.right <= innerWidth,
  };
}

// Runs in the page: inkiest pixel against the dominant (background) pixel of a PNG.
async function pixelContrast(base64) {
  const bitmap = await createImageBitmap(
    await (await fetch(`data:image/png;base64,${base64}`)).blob(),
  );
  const canvas = new OffscreenCanvas(bitmap.width, bitmap.height);
  const ctx = canvas.getContext("2d");
  ctx.drawImage(bitmap, 0, 0);
  const data = ctx.getImageData(0, 0, bitmap.width, bitmap.height).data;
  const lum = (r, g, b) =>
    [r, g, b]
      .map((v) => (v / 255 <= 0.04045 ? v / 255 / 12.92 : ((v / 255 + 0.055) / 1.055) ** 2.4))
      .reduce((sum, c, i) => sum + c * [0.2126, 0.7152, 0.0722][i], 0);
  const hexOf = (key) =>
    "#" +
    [key >> 16, (key >> 8) & 255, key & 255].map((v) => v.toString(16).padStart(2, "0")).join("");
  const counts = new Map();
  for (let i = 0; i < data.length; i += 4) {
    const key = (data[i] << 16) | (data[i + 1] << 8) | data[i + 2];
    counts.set(key, (counts.get(key) ?? 0) + 1);
  }
  const bgKey = [...counts].toSorted((a, b) => b[1] - a[1])[0][0];
  const bg = lum(bgKey >> 16, (bgKey >> 8) & 255, bgKey & 255);
  let best = 1;
  let inkKey = bgKey;
  for (let i = 0; i < data.length; i += 4) {
    const l = lum(data[i], data[i + 1], data[i + 2]);
    const r = (Math.max(l, bg) + 0.05) / (Math.min(l, bg) + 0.05);
    if (r > best) {
      best = r;
      inkKey = (data[i] << 16) | (data[i + 1] << 8) | data[i + 2];
    }
  }
  return { ratio: Number(best.toFixed(2)), bg: hexOf(bgKey), ink: hexOf(inkKey) };
}

// Runs in the page: which of this change's declarations are actually in the loaded stylesheets.
function cssEvidence() {
  const out = {
    sheets: 0,
    hrefs: [],
    rules: 0,
    fogMutedOnComposer: 0,
    metreMutedOnComposer: 0,
    sbMutedOnTime: 0,
    metreSideMutedOnSidebar: 0,
    placeholderFill: 0,
    placeholderColor: 0,
  };
  const walk = (list, depth) => {
    for (const rule of list) {
      if (rule.cssRules && depth < 3) {
        walk(rule.cssRules, depth + 1);
        continue;
      }
      if (!rule.selectorText || !rule.style) continue;
      out.rules += 1;
      const sel = rule.selectorText;
      const css = rule.style.cssText;
      if (sel.includes("agent-chat__composer-combobox") && css.includes("--fog-muted")) {
        out.fogMutedOnComposer += 1;
      }
      if (sel.includes("agent-chat__composer-combobox") && css.includes("--metre-muted")) {
        out.metreMutedOnComposer += 1;
      }
      if (sel.includes("pinkie-session-time") && css.includes("--sb-muted")) {
        out.sbMutedOnTime += 1;
      }
      if (sel.includes("aside.sidebar") && css.includes("--metre-side-muted")) {
        out.metreSideMutedOnSidebar += 1;
      }
      if (sel.includes("::placeholder") && css.includes("-webkit-text-fill-color")) {
        out.placeholderFill += 1;
      }
      if (sel.includes("::placeholder") && css.includes("color")) {
        out.placeholderColor += 1;
      }
    }
  };
  for (const sheet of document.styleSheets) {
    out.sheets += 1;
    if (sheet.href) out.hrefs.push(sheet.href.split("/").pop().slice(0, 40));
    let rules = null;
    try {
      rules = sheet.cssRules;
    } catch {
      continue;
    }
    if (rules) walk(rules, 0);
  }
  out.hrefs = out.hrefs.slice(0, 12);
  const root = document.documentElement;
  out.attrs = {
    mode: root.getAttribute("data-laolao-mode"),
    themeMode: root.getAttribute("data-theme-mode"),
    theme: root.getAttribute("data-theme"),
    night: root.getAttribute("data-pinkie-night"),
    plainComposer: root.getAttribute("data-laolao-plain-composer"),
  };
  return out;
}

// Runs in the page: is the sidebar session list really populated, and what do its time labels say?
function listProbe() {
  const rows = [...document.querySelectorAll(".session-row-host[data-session-key]")];
  const times = [
    ...document.querySelectorAll(
      "aside.sidebar .pinkie-session-time, .sidebar .pinkie-session-time",
    ),
  ];
  const side = document.querySelector("aside.sidebar");
  const box = side ? side.getBoundingClientRect() : null;
  return {
    mode: document.documentElement.getAttribute("data-laolao-mode"),
    rows: rows.length,
    rowKeys: rows.slice(0, 5).map((n) => n.dataset.sessionKey),
    times: times.slice(0, 8).map((n) => ({
      text: (n.textContent || "").trim().slice(0, 16),
      at: n.dataset.at ?? null,
      visible: n.getClientRects().length > 0,
    })),
    anyTimes: document.querySelectorAll(".pinkie-session-time").length,
    anyTimesWithAt: document.querySelectorAll(".pinkie-session-time[data-at]").length,
    sidebar: Boolean(side),
    sidebarBox: box ? { w: Math.round(box.width), h: Math.round(box.height) } : null,
    manager: Boolean(document.querySelector("#laolao-session-manager")),
  };
}

// 820 的「关抽屉」输入区实拍自检：抽屉关着时 .shell-nav 不接收事件、.shell-nav-backdrop 不画
// （ui/src/styles/layout.mobile.css:108-149）。这张图要当输入区验收，所以先把「抽屉确实关着、
// 顶层元素没被遮罩 / 抽屉盖住」量出来写进日志；任何一条不成立都按失败算，不把带遮罩的图当输入区验收。
function closedDrawerCheck({ selector, text }) {
  const toggle = document.querySelector(".topbar-nav-toggle");
  const backdrop = document.querySelector(".shell-nav-backdrop");
  const side = document.querySelector("aside.sidebar");
  const sideBox = side ? side.getBoundingClientRect() : null;
  const backdropStyle = backdrop ? getComputedStyle(backdrop) : null;
  const all = [...document.querySelectorAll(selector)];
  const visible = all.filter((node) => node.getClientRects().length > 0);
  const wanted = text
    ? visible.filter((node) => (node.textContent || "").trim() === text)
    : visible;
  const el = wanted[0] ?? null;
  const box = el ? el.getBoundingClientRect() : null;
  const top = box ? document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2) : null;
  return {
    drawerOpenClass: Boolean(document.querySelector(".shell--nav-drawer-open")),
    ariaExpanded: toggle ? toggle.getAttribute("aria-expanded") : null,
    backdrop: backdropStyle
      ? { opacity: backdropStyle.opacity, pointerEvents: backdropStyle.pointerEvents }
      : null,
    sidebarLeft: sideBox ? Math.round(sideBox.left) : null,
    topmost: top
      ? {
          tag: top.tagName.toLowerCase(),
          cls: String(top.className || "").slice(0, 60),
          inMask: Boolean(top.closest(".shell-nav-backdrop, .shell-nav")),
        }
      : null,
  };
}
const message = (error) => String(error?.message ?? error);

// 820 下侧栏是抽屉（ui/src/styles/layout.mobile.css），默认收起：先点顶栏的真抽屉键
// （app-topbar.ts:51-60 的 .topbar-nav-toggle，aria-expanded=false 时才点），把抽屉打开再量侧栏时间。
// 打不开就照实记下来，由 measureTarget 判失败，不把「量不到」变成跳过。
async function openSidebarDrawer(page) {
  const probe = () =>
    page.evaluate(() => {
      const toggle = document.querySelector(".topbar-nav-toggle");
      const side = document.querySelector("aside.sidebar");
      const box = side ? side.getBoundingClientRect() : null;
      return {
        hasToggle: Boolean(toggle),
        expanded: toggle ? toggle.getAttribute("aria-expanded") : null,
        collapsed: Boolean(document.querySelector(".sidebar--collapsed")),
        sidebarLeft: box ? Math.round(box.left) : null,
        sidebarWidth: box ? Math.round(box.width) : null,
      };
    });
  const before = await probe();
  // Only touch the toggle when the sidebar really is off-screen: on desktop widths the rail
  // toggle is present but hidden, and clicking it would just burn the 30s action timeout.
  const sidebarVisible =
    before.sidebarLeft !== null && before.sidebarLeft >= 0 && before.sidebarWidth > 0;
  const clicked = !sidebarVisible && before.hasToggle && before.expanded === "false";
  if (clicked) {
    await page.locator(".topbar-nav-toggle").first().click();
  }
  let opened = false;
  try {
    await page.waitForFunction(
      () => {
        const side = document.querySelector("aside.sidebar");
        if (!side) return false;
        const box = side.getBoundingClientRect();
        return box.width > 0 && box.left >= 0;
      },
      null,
      { timeout: 10000 },
    );
    opened = true;
  } catch {
    opened = false;
  }
  await page.waitForTimeout(300);
  return { before, clicked, opened, after: await probe() };
}

const cells = [];

function targetsFor(mode, inputOnly = false) {
  const composer = {
    id: "placeholder",
    selector: ".agent-chat__composer-combobox textarea",
    placeholder: true,
  };
  const rest = { id: "rest", selector: ".pk-stash__btn", text: "Rest" };
  // 本单的侧栏规则只写在「没选中的会话行」上（高亮行 / 组日期 / 高对比都不动），
  // 所以闸门也只量没选中行里的「刚刚」；量不到就照实判失败，不换目标。
  const row = ".sidebar-recent-session:not(.sidebar-recent-session--active) .pinkie-session-time";
  const justNow = {
    id: "just-now",
    selector: `aside.sidebar ${row}, .sidebar ${row}`,
    text: "刚刚",
  };
  const sideTime = {
    id: "sidebar-time",
    selector: "aside.sidebar .pinkie-session-time, .sidebar .pinkie-session-time",
    optional: true,
  };
  if (inputOnly) {
    return mode === "metre" ? [composer, rest] : [composer];
  }
  return mode === "metre"
    ? [composer, rest, justNow]
    : [composer, { ...justNow, na: true }, sideTime];
}

async function measureTarget(page, cell, target) {
  const entry = {
    id: target.id,
    label: cell.label,
    gated: !target.optional,
    status: "fail",
    reason: "",
    data: null,
    pixel: null,
  };
  try {
    if (target.id === "just-now" || target.id === "sidebar-time") {
      entry.drawer = await openSidebarDrawer(page);
      // 抽屉打开后重探一次列表：na 判定要看「打开抽屉后」的真实可见时间文案
      cell.list = await page.evaluate(listProbe);
    }
    if (target.id === "rest") {
      // laolao-metre-stash.js:104-148 mounts .pk-stash on these events only.
      await page.evaluate(() => {
        const input = document.querySelector(".agent-chat__composer-combobox textarea");
        input?.dispatchEvent(new Event("input", { bubbles: true }));
        for (const type of [
          "pinkie:composer-chips",
          "pinkie:run-view",
          "laolao:modechange",
          "resize",
        ]) {
          window.dispatchEvent(new Event(type));
        }
        window.dispatchEvent(new CustomEvent("pinkie:session-selected"));
      });
      await page.locator(".pk-stash__btn").first().waitFor({ timeout: 15000 });
      await page.waitForTimeout(300);
    }
    const data = await page.evaluate(inspectTarget, {
      selector: target.selector,
      text: target.text ?? null,
      placeholder: Boolean(target.placeholder),
      tokens: TOKENS,
      targets: TARGETS,
    });
    entry.data = data;
    if (target.na) {
      const list = cell.list;
      const seen = (list?.times ?? []).filter((t) => t.visible);
      if (!list || list.rows === 0) {
        entry.reason = "侧栏会话列表为空，不能当作测过";
        return entry;
      }
      if (!seen.length) {
        entry.reason = `侧栏有 ${list.rows} 行但没有可见的 .pinkie-session-time，证明不了本模式无「刚刚」`;
        return entry;
      }
      if (seen.some((t) => t.text === "刚刚")) {
        entry.reason = "本模式出现了「刚刚」，必须实测而不是判不适用";
        return entry;
      }
      entry.status = "na";
      entry.reason =
        `不适用（本模式无此元素）：侧栏 ${list.rows} 行，时间文案 ` +
        `${JSON.stringify(seen.map((t) => t.text))}，data-at ${JSON.stringify(seen.map((t) => t.at))}；` +
        "laolao-session-list.js:292-299 dateLabel 只出 HH:MM / 周X / M/D";
      return entry;
    }
    if (data.missing) {
      if (target.optional) {
        entry.status = "info-missing";
        entry.reason = `未找到（仅记录）：匹配 ${data.matched} 个，可见 ${data.visible} 个`;
        return entry;
      }
      entry.reason =
        `目标不在 DOM：匹配 ${data.matched} 个，可见 ${data.visible} 个，` +
        `文案 ${JSON.stringify(data.texts)}`;
      return entry;
    }
    if (cell.inputOnly) {
      entry.closedDrawer = await page.evaluate(closedDrawerCheck, {
        selector: target.selector,
        text: target.text ?? null,
      });
      const area = entry.closedDrawer;
      const drawerOpen = area.drawerOpenClass || area.ariaExpanded === "true";
      const backdropPainted =
        Boolean(area.backdrop) &&
        (Number(area.backdrop.opacity) > 0 || area.backdrop.pointerEvents !== "none");
      const masked = Boolean(area.topmost?.inMask);
      if (drawerOpen || backdropPainted || masked) {
        entry.reason =
          `关抽屉实拍不成立：抽屉开着=${drawerOpen}，遮罩在画=${backdropPainted}，` +
          `顶层被遮罩 / 抽屉盖住=${masked}；自检 ${JSON.stringify(area)}`;
        return entry;
      }
    }
    if (target.placeholder) {
      const expected = COMPOSER_HINT[cell.list?.mode ?? ""];
      if (!expected) {
        entry.reason = `html[data-laolao-mode]=${JSON.stringify(cell.list?.mode ?? null)} 不在 classic-shell 模式表里`;
        return entry;
      }
      if (data.actualText !== expected) {
        entry.reason = `占位符文案是 ${JSON.stringify(data.actualText)}，本模式应为 ${JSON.stringify(expected)}`;
        return entry;
      }
      if (data.value !== "") {
        entry.reason = `输入框非空（${JSON.stringify(data.value)}），占位符没画出来`;
        return entry;
      }
    }
    if (target.id === "rest" && !data.ariaDisabled) {
      entry.reason = "Rest 不在禁用态（没走 --metre-muted），本单目标没测到";
      return entry;
    }
    if (!data.inViewport) {
      entry.reason =
        `元素不在视口内（clip ${JSON.stringify(data.clip)}），像素对比测不了` +
        (entry.drawer ? `；抽屉 ${JSON.stringify(entry.drawer)}` : "");
      return entry;
    }
    const png = await page.screenshot({
      clip: {
        x: Math.max(0, Math.floor(data.clip.x)),
        y: Math.max(0, Math.floor(data.clip.y)),
        width: Math.ceil(data.clip.width),
        height: Math.ceil(data.clip.height),
      },
    });
    entry.pixel = await page.evaluate(pixelContrast, png.toString("base64"));
    if (target.optional) {
      entry.status = "info";
      return entry;
    }
    if (data.computed < MIN || entry.pixel.ratio < MIN) {
      entry.reason = `低于 ${MIN}:1（computed ${data.computed} / pixels ${entry.pixel.ratio}）`;
      return entry;
    }
    entry.status = "pass";
    return entry;
  } catch (error) {
    entry.reason = message(error);
    return entry;
  }
}

async function runCell({ page, mode, width, theme, inputOnly = false }) {
  const label = `${mode} ${width} ${theme}${inputOnly ? " input" : ""}`;
  const cell = {
    label,
    mode,
    width,
    theme,
    inputOnly,
    error: null,
    env: null,
    list: null,
    entries: [],
  };
  try {
    await page.locator("#laolao-splash").waitFor({ state: "hidden", timeout: 30000 });
    if (mode === "metre") {
      await page.waitForFunction(
        () => document.documentElement.dataset.laolaoMode === "metre",
        null,
        { timeout: 30000 },
      );
    }
    await page.locator("#laolao-session-manager").waitFor({ timeout: 30000 });
    const box = page.locator(".agent-chat__composer-combobox textarea").first();
    await box.waitFor({ timeout: 30000 });
    await box.fill("");
    await page.mouse.move(Math.round(width / 2), 200);
    await page.waitForTimeout(400);
  } catch (error) {
    cell.error = `readiness: ${message(error)}`;
  }
  try {
    cell.env = await page.evaluate(cssEvidence);
    cell.list = await page.evaluate(listProbe);
  } catch (error) {
    cell.error = cell.error
      ? `${cell.error} / probe: ${message(error)}`
      : `probe: ${message(error)}`;
  }
  for (const target of targetsFor(mode, inputOnly)) {
    cell.entries.push(await measureTarget(page, cell, target));
  }
  return cell;
}

const describe = (entry) => {
  const d = entry.data;
  if (!d || d.missing) return `${entry.id}: ${entry.status}`;
  const tokens = Object.entries(d.tokens)
    .map(([name, v]) => `${name}=${v.hex ?? v.raw ?? "（未定义）"}`)
    .join(" ");
  const pixel = entry.pixel
    ? `pixels ${entry.pixel.ratio}:1 (ink ${entry.pixel.ink} / bg ${entry.pixel.bg})`
    : "pixels 未测";
  return [
    `${entry.id} «${d.actualText}»: computed ${d.computed}:1, ${pixel}`,
    `fg ${d.fgHex} (${d.fgRaw}, alpha ${d.fgAlpha}, 不透明度链 ${d.opacityChain}) 叠底后 ${d.paintedFgHex} / bg ${d.bgHex}`,
    `tokens ${tokens}`,
    `目标色 ${d.equalsTarget.length ? d.equalsTarget.join(",") : "（不等于 #57534c / #b0a0a9）"}`,
    d.ariaDisabled ? "aria-disabled=true" : "",
    entry.drawer ? `抽屉 ${JSON.stringify(entry.drawer)}` : "",
    entry.closedDrawer ? `关抽屉自检 ${JSON.stringify(entry.closedDrawer)}` : "",
  ]
    .filter(Boolean)
    .join(" | ");
};

const MODES = [
  {
    mode: "pinkie",
    name: "m-gray-contrast-pinkie",
    sessionKey: "agent:project:dashboard:current",
    agentId: "project",
  },
  {
    mode: "metre",
    name: "m-gray-contrast-metre",
    sessionKey: "agent:metre:main",
    agentId: "metre",
  },
];

for (const m of MODES) {
  for (const width of [1440, 820]) {
    for (const theme of ["light", "dark"]) {
      const label = `${m.mode} ${width} ${theme}`;
      try {
        await captureShots({
          name: m.name,
          route: "chat",
          scenario: scenario(m.sessionKey, m.agentId),
          widths: [width],
          themes: [theme],
          async setup({ page }) {
            cells.push(await runCell({ page, mode: m.mode, width, theme }));
          },
        });
      } catch (error) {
        const known = cells.find((cell) => cell.label === label);
        if (known) {
          known.error = known.error
            ? `${known.error} / captureShots: ${message(error)}`
            : `captureShots: ${message(error)}`;
        } else {
          cells.push({
            label,
            mode: m.mode,
            width,
            theme,
            error: `captureShots: ${message(error)}`,
            env: null,
            list: null,
            entries: [],
          });
        }
      }
    }
  }
}

// 820 下主循环量侧栏时间时抽屉是打开的（遮罩盖住输入区）。协调者 21:48：另补一组「抽屉关着」的
// 输入框 / Rest 实测与截图，避免拿遮罩图当输入区验收。新开页面默认就是收起状态，不点抽屉键。
for (const m of MODES) {
  for (const theme of ["light", "dark"]) {
    const label = `${m.mode} 820 ${theme} input`;
    try {
      await captureShots({
        name: `${m.name}-input`,
        route: "chat",
        scenario: scenario(m.sessionKey, m.agentId),
        widths: [820],
        themes: [theme],
        async setup({ page }) {
          cells.push(await runCell({ page, mode: m.mode, width: 820, theme, inputOnly: true }));
        },
      });
    } catch (error) {
      const known = cells.find((cell) => cell.label === label);
      if (known) {
        known.error = known.error
          ? `${known.error} / captureShots: ${message(error)}`
          : `captureShots: ${message(error)}`;
      } else {
        cells.push({
          label,
          mode: m.mode,
          width: 820,
          theme,
          error: `captureShots: ${message(error)}`,
          env: null,
          list: null,
          entries: [],
        });
      }
    }
  }
}

for (const cell of cells) {
  console.log(`=== ${cell.label}`);
  if (cell.error) console.log(`  cell FAILED: ${cell.error}`);
  if (cell.env) console.log(`  env ${JSON.stringify(cell.env)}`);
  if (cell.list) console.log(`  list ${JSON.stringify(cell.list)}`);
  for (const entry of cell.entries) {
    console.log(
      `  [${entry.status}] ${describe(entry)}${entry.reason ? ` — ${entry.reason}` : ""}`,
    );
  }
}
console.log(
  "=== 表：cell | mode | width | theme | target | status | computed | pixels | 叠底后 fg | bg | 等于目标色",
);
for (const cell of cells) {
  for (const entry of cell.entries) {
    const d = entry.data;
    const ok = d && !d.missing;
    console.log(
      [
        cell.label,
        cell.mode,
        cell.width,
        cell.theme,
        entry.id,
        entry.status,
        ok ? d.computed : "-",
        entry.pixel ? entry.pixel.ratio : "-",
        ok ? d.paintedFgHex : "-",
        ok ? d.bgHex : "-",
        ok ? d.equalsTarget.join(",") || "否" : "-",
      ].join(" | "),
    );
  }
}

const failed = cells.flatMap((cell) => [
  ...(cell.error ? [{ label: cell.label, id: "cell", reason: cell.error }] : []),
  ...cell.entries
    .filter((entry) => entry.gated && entry.status === "fail")
    .map((entry) => ({
      label: entry.label,
      id: entry.id,
      reason: entry.reason,
      computed: entry.data?.computed ?? null,
      pixels: entry.pixel?.ratio ?? null,
    })),
]);
if (failed.length) {
  throw new Error(
    `m-gray-contrast: ${failed.length} 项未通过（阈值 ${MIN}:1；目标缺失 / 文案不符 / 列表为空同样算失败）：${JSON.stringify(failed)}`,
  );
}
