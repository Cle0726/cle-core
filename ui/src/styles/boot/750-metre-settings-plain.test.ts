// Metre settings: hide only static explanatory copy; every live status stays.
// Behavioural: the real CSS is loaded into the document and checked against a
// DOM that mirrors the settings builders (laolao-settings-user.js row()/card(),
// game-fx, the engine note, the feedback and installed-apps cards) plus a real
// mounted metre-allow card and a real connector panel (`pinkie-user-settings__` prefix).
// Re-widening the rule to whole classes, or dropping the connector entries, turns
// this red.
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createConnectorPanel, RECIPES } from "../../lib/connectors/connector-panel.ts";
import { createMetreAllow } from "../../lib/metre-allow/metre-allow.ts";

const css = readFileSync(
  path.resolve(path.dirname(fileURLToPath(import.meta.url)), "./750-metre-settings-plain.css"),
  "utf8",
);
const stripped = css.replace(/\/\*[\s\S]*?\*\//g, "");
const S = "pinkie-user-settings__";

function el(tag: string, cls: string, parent: Element, text = ""): HTMLElement {
  const node = document.createElement(tag);
  if (cls) {
    node.className = cls;
  }
  if (text) {
    node.textContent = text;
  }
  parent.append(node);
  return node;
}

function card(parent: Element, title: string, hint = "", extra = ""): HTMLElement {
  const section = el("section", `${S}card${extra ? ` ${extra}` : ""}`, parent);
  const header = el("header", `${S}card-header`, section);
  el("h3", `${S}card-title`, header, title);
  if (hint) {
    el("p", `${S}card-hint`, section, hint);
  }
  return section;
}

function row(parent: Element, title: string, hint = "") {
  const item = el("div", `${S}row`, parent);
  const copy = el("div", `${S}row-copy`, item);
  el("span", `${S}row-title`, copy, title);
  const hintEl = hint ? el("span", `${S}hint`, copy, hint) : null;
  const control = el("div", `${S}row-control`, item);
  return { item, copy, control, hint: hintEl };
}

/** Builds the settings page; returns the static copy and the live nodes. */
function buildSettings() {
  const root = el("div", "", document.body);
  root.id = "laolao-user-settings";
  const scroll = el("main", `${S}scroll`, root);
  const intro = el("div", `${S}intro`, scroll);
  el("h2", `${S}title`, intro, "碧琪的常用设置");
  const copy: Record<string, HTMLElement> = {};
  const live: Record<string, HTMLElement> = {};
  copy.introCopy = el("p", `${S}intro-copy`, intro, "把常用的几件事调成顺手的样子。");

  // card() hint + row() hint + the custom-style counter.
  const styleCard = card(scroll, "回答风格", "新聊天默认用的回答方式。");
  copy.cardHint = styleCard.querySelector(`.${S}card-hint`)!;
  copy.rowHint = row(styleCard, "默认风格", "会影响之后新建的聊天。").hint!;
  const customWrap = el("div", `${S}custom-style`, styleCard);
  live.counter = el("span", `${S}hint ${S}counter`, customWrap, "0 / 1000");

  // Permission card: preset details + the soft note after the preset grid.
  const permission = card(scroll, "权限", "选一个档位。");
  const grid = el("div", `${S}preset-grid`, permission);
  const preset = el("button", `${S}preset`, grid);
  el("span", `${S}preset-title`, preset, "稳妥");
  copy.presetDetail = el("span", `${S}preset-detail`, preset, "每次动手前先问你。");
  copy.permissionNote = el("p", `${S}soft-note`, permission, "权限修改会按现有设置流程应用。");
  live.permissionStatus = el("p", `${S}status`, permission, "已保存");

  // Appearance: game-fx host (reduced-motion note, custom details) + soft note.
  const appearance = card(scroll, "外观与声音", "只显示当前已有的外观设置。");
  const gamefx = el("div", `${S}gamefx`, appearance);
  copy.gamefxRowHint = row(gamefx, "游戏特效", "学习台游戏的画面档位。").hint!;
  live.gamefxReduced = el("p", `${S}soft-note pk-gamefx-reduced`, gamefx, "「减少动效」已打开");
  const details = el("details", "pk-gamefx-custom", gamefx);
  el("summary", "", details, "自定义细项");
  copy.gamefxDetailsNote = el("p", `${S}soft-note`, details, "我们在 M1 8GB 上测试用「标准」档。");
  copy.appearanceNote = el("p", `${S}soft-note`, appearance, "语音输入和朗读可在聊天输入区使用。");

  // Connections: QQ project note + connected project, QR guide, manual note,
  // the external-engine note (aria-live).
  const connect = card(scroll, "连接", "用手机聊天软件找碧琪。");
  const qq = el("div", `${S}messaging`, connect);
  copy.qqProjectNote = el("p", `${S}soft-note`, qq, "先选定 QQ 要处理的项目，再扫码连接。");
  live.messagingBound = el("p", `${S}soft-note ${S}messaging-bound`, qq, "当前连接的项目：/w");
  const panel = el("div", `${S}messaging-panel`, qq);
  live.qrGuide = el("p", `${S}soft-note`, panel, "先给 QQ 机器人发一条私信，再把配对码填在这里。");
  const wechat = el("div", `${S}wechat`, connect);
  live.wechatGuide = el("p", `${S}soft-note`, wechat, "用手机微信扫一扫，按手机上的提示确认。");
  const manual = el("details", `${S}messaging-manual`, qq);
  el("summary", `${S}channels-summary`, manual, "使用已有机器人");
  copy.manualNote = el("p", `${S}soft-note`, manual, "填入已有机器人的 App ID 和 App Secret。");
  const engines = el("div", `${S}engines`, connect);
  row(engines, "外部引擎");
  live.engineNote = el("p", `${S}soft-note pk-eng-settings-note`, engines, "正在准备外部引擎…");
  live.engineNote.setAttribute("aria-live", "polite");

  // Proxy: the effective value is a bare soft note right after the rows.
  const proxy = card(scroll, "浏览器代理", "只影响碧琪的浏览器。");
  copy.proxyRowHint = row(proxy, "代理地址", "例如 127.0.0.1:7890").hint!;
  live.proxyEffective = el("p", `${S}soft-note`, proxy, "直连 · 系统代理：127.0.0.1:7890");
  el("p", `${S}status`, proxy);

  // About: guard detail (shown on anomaly) and the kernel version line.
  const about = card(scroll, "关于与更新", "查看版本和本机累计用量。");
  const versionRow = row(about, "版本");
  live.version = el("span", `${S}value`, versionRow.control, "v2026.7.1-2-c.9");
  live.guardDetail = el("p", `${S}soft-note ${S}guard-detail`, about, "设定被改过");
  el("p", `${S}status`, about);
  live.kernelNote = el("p", `${S}soft-note`, about, "C.le. 内核 v2026.7.1-2-c.9");

  // Installed apps: static card hint; loading / per-app notes are live.
  const apps = card(scroll, "已装的应用", "从作品装到桌面的应用。", "pk-apps-card");
  copy.appsCardHint = apps.querySelector(`.${S}card-hint`)!;
  const appList = el("div", "pk-apps-list", apps);
  live.appsListHint = el("p", `${S}hint`, appList, "正在读…");
  const appRow = el("div", `${S}row pk-apps-row`, appList);
  const appCopy = el("div", `${S}row-copy`, appRow);
  el("span", `${S}row-title`, appCopy, "小游戏");
  live.appNote = el("span", `${S}hint`, appCopy, "有新版本");

  // Feedback card: every text node is rewritten by renderCard().
  const feedback = card(scroll, "帮碧琪变好", "读取中…");
  feedback.id = "pinkie-feedback-card";
  live.feedbackHint = feedback.querySelector(`.${S}card-hint`)!;
  live.feedbackToggleHint = row(feedback, "改进摘要上报", "默认关闭").hint!;

  // Metre prefs: a status note shaped like a row hint.
  const prefs = card(scroll, "对话");
  live.prefsNote = el("p", `${S}hint pk-metre-prefs__note`, prefs, "回到对话页就生效。");
  live.prefsNote.setAttribute("role", "status");

  // Labels and controls.
  live.cardTitle = styleCard.querySelector(`.${S}card-title`)!;
  live.rowTitle = styleCard.querySelector(`.${S}row-title`)!;
  return { root, scroll, copy, live };
}

const shown = (node: Element) => getComputedStyle(node).display !== "none";

function failures(nodes: Record<string, Element>, want: boolean): string[] {
  return Object.entries(nodes)
    .filter(([, node]) => shown(node) !== want)
    .map(([name]) => name);
}

beforeEach(() => {
  const style = document.createElement("style");
  style.textContent = css;
  document.head.append(style);
});

afterEach(() => {
  document.head.innerHTML = "";
  document.body.innerHTML = "";
  document.documentElement.removeAttribute("data-laolao-mode");
});

describe("Metre settings plain", () => {
  it("hides every static explanation in Metre mode", () => {
    document.documentElement.setAttribute("data-laolao-mode", "metre");
    const { copy } = buildSettings();
    expect(Object.keys(copy).length).toBeGreaterThanOrEqual(12);
    expect(failures(copy, false)).toEqual([]);
  });

  it("keeps every live status, value, label and counter visible in Metre mode", () => {
    document.documentElement.setAttribute("data-laolao-mode", "metre");
    const { live } = buildSettings();
    expect(failures(live, true)).toEqual([]);
  });

  it("leaves the five Pinkie modes untouched", () => {
    for (const mode of [null, "project", "study", "unlimited", "pinkie"]) {
      if (mode) {
        document.documentElement.setAttribute("data-laolao-mode", mode);
      } else {
        document.documentElement.removeAttribute("data-laolao-mode");
      }
      document.body.innerHTML = "";
      const { copy, live } = buildSettings();
      expect(failures({ ...copy, ...live }, true), String(mode)).toEqual([]);
    }
  });

  it("keeps the real metre-allow error status and empty state visible", async () => {
    document.documentElement.setAttribute("data-laolao-mode", "metre");
    const { scroll } = buildSettings();

    const broken = createMetreAllow({
      doc: document,
      win: window,
      gwRequest: () => Promise.reject(new Error("gateway down")),
    });
    broken.mount(scroll);
    await broken.reload();
    const status = scroll.querySelector(".pk-metre-allow__status")!;
    expect(status.textContent).toContain("读不到审批设置");
    expect(status.getAttribute("data-tone")).toBe("warn");
    expect(shown(status)).toBe(true);
    broken.detach();
    scroll.querySelector(".pk-metre-allow")!.remove();

    const empty = createMetreAllow({
      doc: document,
      win: window,
      gwRequest: async () => ({ file: { version: 1 } }),
    });
    empty.mount(scroll);
    await empty.reload();
    const allowCard = scroll.querySelector(".pk-metre-allow")!;
    const note = [...allowCard.querySelectorAll(`.${S}soft-note`)].find(
      (n) => n.textContent === "清单是空的。",
    );
    expect(note).toBeTruthy();
    expect(shown(note!)).toBe(true);
    const levelStatus = allowCard.querySelector(".pk-metre-allow__status")!;
    expect(levelStatus.textContent).not.toBe("");
    expect(shown(levelStatus)).toBe(true);
    empty.detach();
  });

  it("hides the real connector panel's static copy and keeps its labels and status", async () => {
    const { scroll } = buildSettings();
    // capabilities-boot.ts mounts the panel in a wrapper inside the scroll host.
    const wrapper = el("div", "", scroll);
    wrapper.setAttribute("data-pinkie-capabilities", "1");
    const panel = createConnectorPanel({
      doc: document,
      request: async () => ({ catalog: [], servers: [] }),
    });
    panel.mount(wrapper);
    await new Promise((resolve) => {
      setTimeout(resolve, 0);
    });
    const box = document.getElementById("pinkie-connectors")!;
    const icon = box.querySelector(
      ":scope > .pinkie-user-settings__card-header > .pinkie-user-settings__icon",
    )!;
    expect(icon.querySelector("svg")).not.toBeNull();
    const hint = box.querySelector(":scope > .pinkie-user-settings__card-hint")!;
    expect(hint.textContent).toContain("密钥只存在这台电脑上");
    const subtitles = [...box.querySelectorAll(".pk-cap__recipe-copy > small")];
    expect(subtitles.map((n) => n.textContent)).toEqual(RECIPES.map((r) => r.text));
    const labels = [
      box.querySelector(".pinkie-user-settings__card-title")!,
      ...box.querySelectorAll(".pk-cap__recipe-copy > b"),
    ];
    const status = box.querySelector(".pinkie-user-settings__status.pk-cap__status")!;
    status.textContent = "没有完成，再试一次。";

    document.documentElement.setAttribute("data-laolao-mode", "metre");
    expect(shown(hint)).toBe(false);
    expect(shown(icon)).toBe(false);
    expect(subtitles.filter(shown).map((n) => n.textContent)).toEqual([]);
    expect(labels.filter((n) => !shown(n)).map((n) => n.textContent)).toEqual([]);
    expect(shown(status)).toBe(true);

    for (const mode of ["project", "study", "unlimited", "pinkie"]) {
      document.documentElement.setAttribute("data-laolao-mode", mode);
      expect([hint, icon, ...subtitles].every(shown), mode).toBe(true);
    }
    panel.dispose();
  });

  it("hides the 'use an existing bot' disclosure only while its channel is not ready", () => {
    const { scroll } = buildSettings();
    // Mirrors laolao-settings-user.js messagingConnection(): the disclosure,
    // then the accounts list, then the channel's status line.
    const build = (disabled: boolean, statusState = "") => {
      const section = el("div", `${S}messaging-connection`, scroll);
      const manual = el("details", `${S}messaging-manual`, section);
      const summary = el("summary", `${S}channels-summary`, manual, "使用已有机器人");
      const form = el("form", `${S}messaging-form`, manual);
      for (const name of ["App ID", "App Secret"]) {
        const field = el("label", `${S}messaging-field`, form);
        el("span", `${S}row-title`, field, name);
        const input = el("input", `${S}messaging-input`, field) as HTMLInputElement;
        input.disabled = disabled;
      }
      el("div", `${S}messaging-accounts`, section);
      const status = el(
        "p",
        `${S}status`,
        section,
        statusState ? "飞书连接暂时还没准备好，稍后再试。" : "",
      );
      status.setAttribute("aria-live", "polite");
      status.dataset.state = statusState;
      return { manual: manual as HTMLDetailsElement, summary, status };
    };
    // Channel reports unavailable: inputs disabled, status error.
    const unavailable = build(true, "error");
    // Channel state could not be read: inputs still enabled, status error.
    const unread = build(false, "error");
    const ready = build(false);

    document.documentElement.setAttribute("data-laolao-mode", "metre");
    expect(shown(unavailable.manual)).toBe(false);
    expect(shown(unread.manual)).toBe(false);
    expect(shown(unread.status)).toBe(true);
    expect(shown(ready.manual)).toBe(true);
    expect(shown(ready.summary)).toBe(true);
    // Already open (e.g. a manual-connect error): the user is using it; keep it.
    unread.manual.open = true;
    expect(shown(unread.manual)).toBe(true);
    unread.manual.open = false;

    for (const mode of ["project", "study", "unlimited", "pinkie"]) {
      document.documentElement.setAttribute("data-laolao-mode", mode);
      expect([unavailable.manual, unread.manual].every(shown), mode).toBe(true);
    }
  });

  it("hides the allow-list rule restatement but keeps its states and errors", async () => {
    // The card only paints in Metre.
    document.documentElement.setAttribute("data-laolao-mode", "metre");
    const { scroll } = buildSettings();
    let fail = false;
    let file: Record<string, unknown> = {
      version: 1,
      defaults: { security: "allowlist", ask: "on-miss" },
    };
    const allow = createMetreAllow({
      doc: document,
      win: window,
      gwRequest: async () => {
        if (fail) {
          throw new Error("gateway down");
        }
        return { file, hash: "h" };
      },
    });
    allow.mount(scroll);
    await allow.reload();
    const status = scroll.querySelector<HTMLElement>(".pk-metre-allow__status")!;
    expect(status.textContent).toBe("清单里的命令直接跑，清单外的先问你。");
    expect(status.dataset.kind).toBe("explain");
    expect(shown(status)).toBe(false);
    // The hiding rule itself is Metre-scoped.
    for (const mode of ["project", "study", "unlimited", "pinkie"]) {
      document.documentElement.setAttribute("data-laolao-mode", mode);
      expect(shown(status), mode).toBe(true);
    }

    // Permission-level states are status, not explanation.
    document.documentElement.setAttribute("data-laolao-mode", "metre");
    file = { version: 1, defaults: { security: "allowlist", ask: "always" } };
    await allow.reload();
    expect(status.textContent).toContain("清单暂时不起作用");
    expect(status.dataset.kind).toBe("");
    expect(shown(status)).toBe(true);

    // A read error replaces it and shows.
    file = { version: 1, defaults: { security: "allowlist", ask: "on-miss" } };
    await allow.reload();
    expect(shown(status)).toBe(false);
    fail = true;
    await allow.reload();
    expect(status.textContent).toContain("读不到审批设置");
    expect(status.dataset.kind).toBe("");
    expect(shown(status)).toBe(true);
    allow.detach();
  });

  it("obeys the UI red lines: no !important, no :host-context, no brand word", () => {
    expect(stripped).toContain('html[data-laolao-mode="metre"]');
    expect(stripped).toContain("#laolao-user-settings");
    expect(stripped).not.toContain("!important");
    expect(stripped).not.toContain(":host-context");
    expect(css).not.toContain("碧琪模型");
  });
});
