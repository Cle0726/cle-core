// 轻量模式和新版进阶调节：在真浏览器里开关一次，把图层数量、布局、弹层和 CPU 占用打进日志。
// Run with: node --import tsx tools/pr-shots/lite-mode.mjs --out <dir>
import assert from "node:assert/strict";
import { mkdir } from "node:fs/promises";
import path from "node:path";
import { captureShots } from "./lib.mjs";

if ((process.env.SHOTS_MODE || "pinkie") !== "pinkie") {
  console.log("[lite] Skipping: requires SHOTS_MODE=pinkie");
  process.exit(0);
}

const outIndex = process.argv.indexOf("--out");
const output = path.resolve(outIndex >= 0 ? process.argv[outIndex + 1] : "pr-shots");
await mkdir(output, { recursive: true });
const shot = (page, name) =>
  page.screenshot({ path: path.join(output, `${name}.png`), animations: "disabled" });
const log = (label, data) => console.log("[lite]", label, JSON.stringify(data));
const failures = [];
const check = (label, ok, detail) => {
  if (!ok) {
    failures.push(`${label}: ${JSON.stringify(detail)}`);
  }
};

const now = Date.now();

function scenarioFor(sessionKey, activeMode) {
  return {
    assistantName: "Pinkie",
    sessionKey,
    activeMode,
    models: [{ provider: "openai", id: "gpt-5.5", name: "GPT-5.5" }],
    historyMessages: [
      {
        role: "user",
        content: [{ type: "text", text: "帮我看看项目文件，整理一下重点。" }],
        timestamp: now - 9000,
      },
      {
        role: "assistant",
        content: [{ type: "text", text: "看过了。重点有三条：结构、接口、还没做完的部分。" }],
        timestamp: now - 7000,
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
      "sessions.list": {
        count: 1,
        defaults: { model: "gpt-5.5", modelProvider: "openai", contextTokens: null },
        path: "",
        ts: now,
        sessions: [
          {
            key: sessionKey,
            agentId: activeMode,
            kind: "direct",
            label: "当前对话",
            displayName: "当前对话",
            model: "gpt-5.5",
            modelProvider: "openai",
            lastMessagePreview: "帮我看看项目文件，整理一下重点。",
            updatedAt: now,
          },
        ],
      },
    },
  };
}

// 和 cle-thinking-reduce-motion 一样：挡掉注入版过程卡，让原生过程卡接手。
async function prepare({ page }) {
  page.on("pageerror", (error) => failures.push(`pageerror: ${error.message}`));
  await page.route(/\/laolao-process-card\.(js|css)(?:\?.*)?$/u, (route) =>
    route.fulfill({
      status: 200,
      contentType: route.request().url().split("?")[0].endsWith(".css")
        ? "text/css"
        : "text/javascript",
      body: "",
    }),
  );
}

/** What is drawn on the page right now. */
const probe = (page) =>
  page.evaluate(() => {
    let blur = 0;
    for (const element of document.querySelectorAll("*")) {
      for (const pseudo of [null, "::before", "::after"]) {
        const style = getComputedStyle(element, pseudo);
        if (pseudo && (style.content === "none" || style.content === "normal")) {
          continue;
        }
        if (style.backdropFilter && style.backdropFilter !== "none") {
          blur += element.getClientRects().length ? 1 : 0;
        }
      }
    }
    const rect = (selector) => {
      const node = document.querySelector(selector);
      if (!node || !node.getClientRects().length) {
        return null;
      }
      const box = node.getBoundingClientRect();
      return [box.x, box.y, box.width, box.height].map(Math.round);
    };
    const layer = (selector, pseudo) => {
      const node = document.querySelector(selector);
      return node ? getComputedStyle(node, pseudo).content : "missing";
    };
    const root = document.documentElement;
    return {
      lite: root.hasAttribute("data-pinkie-lite-mode"),
      reduce: root.hasAttribute("data-pinkie-reduce-motion"),
      mode: root.getAttribute("data-laolao-mode"),
      blur,
      runningAnimations: document.getAnimations().filter((a) => a.playState === "running").length,
      canvases: [...document.querySelectorAll("canvas")]
        .filter((c) => c.getClientRects().length && getComputedStyle(c).display !== "none")
        .map((c) => c.className || c.parentElement?.className || "canvas"),
      petRig: Boolean(document.querySelector(".pinkie-buddy__rig")),
      ambient: window.__pinkieBuddy?.ambient?.isRunning?.() ?? null,
      nativeCompanion: Object.isFrozen(window.__pinkieBuddy ?? {}),
      wallpaper: [
        layer("body", "::before"),
        layer(".shell", "::before"),
        layer(".shell", "::after"),
      ],
      bodyBackground: getComputedStyle(document.body).backgroundColor,
      boxes: {
        composer: rect(".agent-chat__input"),
        textarea: rect(".agent-chat__input textarea"),
        sidebar: rect("openclaw-app-sidebar aside"),
        rail: rect(".chat-workspace-rail"),
        topbar: rect("header.topbar"),
        thread: rect(".chat-thread"),
        pet: rect(".pinkie-buddy"),
      },
    };
  });

/** CPU seconds per second across every browser process (software rendering here). */
async function cpuLoad(page, seconds = 8) {
  const session = await page.context().browser().newBrowserCDPSession();
  const total = async () => {
    const { processInfo } = await session.send("SystemInfo.getProcessInfo");
    return Object.fromEntries(
      processInfo.reduce(
        (map, p) => map.set(p.type, (map.get(p.type) ?? 0) + p.cpuTime),
        new Map(),
      ),
    );
  };
  const before = await total();
  await page.waitForTimeout(seconds * 1000);
  const after = await total();
  await session.detach();
  return Object.fromEntries(
    Object.entries(after).map(([type, value]) => [
      type,
      Math.round(((value - (before[type] ?? 0)) / seconds) * 1000) / 1000,
    ]),
  );
}

/** Opens each menu button near the composer and records where its surface lands. */
async function menus(page) {
  const triggers = page.locator(
    ".agent-chat__input button[aria-haspopup], .agent-chat__input summary, .chat-controls__inline-select-trigger, .laolao-mode-switcher button[aria-haspopup]",
  );
  const found = [];
  const count = Math.min(await triggers.count(), 8);
  for (let i = 0; i < count; i += 1) {
    const trigger = triggers.nth(i);
    if (!(await trigger.isVisible())) {
      continue;
    }
    const name = await trigger.evaluate(
      (node) => node.getAttribute("aria-label") || node.textContent.trim().slice(0, 20),
    );
    const surfaces = () =>
      page.evaluate(() =>
        [
          ...document.querySelectorAll(
            '[role="menu"], [role="listbox"], [role="dialog"], .popover, details[open] > :not(summary), [data-pinkie-picker-surface]',
          ),
        ]
          .filter((node) => {
            const style = getComputedStyle(node);
            return (
              node.getClientRects().length &&
              style.visibility !== "hidden" &&
              Number(style.opacity) > 0.5
            );
          })
          .map((node) => {
            const box = node.getBoundingClientRect();
            const color = getComputedStyle(node).backgroundColor;
            return {
              who: node.className || node.tagName,
              box: [box.x, box.y, box.width, box.height].map(Math.round),
              background: color,
            };
          }),
      );
    const before = new Set((await surfaces()).map((s) => `${s.who}${s.box}`));
    try {
      await trigger.click({ timeout: 3000 });
    } catch {
      found.push({ name, error: "click failed" });
      continue;
    }
    await page.waitForTimeout(700);
    found.push({ name, opened: (await surfaces()).filter((s) => !before.has(`${s.who}${s.box}`)) });
    await page.keyboard.press("Escape");
    await page.mouse.click(5, 450);
    await page.waitForTimeout(400);
  }
  return found;
}

/** Panel geometry: nothing sticks out of the sheet and no control covers its label. */
const panelLayout = (page) =>
  page.evaluate(() => {
    const sheet = document.querySelector(".pinkie-power__sheet");
    const outer = sheet.getBoundingClientRect();
    const problems = [];
    for (const row of sheet.querySelectorAll(".pinkie-power__row, .pinkie-power__lite")) {
      if (!row.getClientRects().length) {
        continue;
      }
      const copy = row.querySelector(".pinkie-power__row-copy").getBoundingClientRect();
      const control = row.lastElementChild.getBoundingClientRect();
      const overlap =
        Math.min(copy.right, control.right) - Math.max(copy.left, control.left) > 1 &&
        Math.min(copy.bottom, control.bottom) - Math.max(copy.top, control.top) > 1;
      if (overlap || control.right > outer.right + 1 || control.left < outer.left - 1) {
        problems.push(row.textContent.slice(0, 24));
      }
    }
    const body = sheet.querySelector(".pinkie-power__body");
    return {
      sheet: [outer.width, outer.height].map(Math.round),
      insideViewport: outer.top >= 0 && outer.bottom <= innerHeight && outer.right <= innerWidth,
      sideScroll: body.scrollWidth > body.clientWidth + 1,
      visibleRows: [...sheet.querySelectorAll(".pinkie-power__row")].filter(
        (row) => row.getClientRects().length,
      ).length,
      images: sheet.querySelectorAll("img").length,
      problems,
    };
  });

async function openPanel(page) {
  await page.evaluate(() => window.__pinkiePower.open());
  await page.locator("#pinkie-power.is-open").waitFor();
}

async function closePanel(page) {
  await page.locator(".pinkie-power__done").click();
  await page.locator("#pinkie-power").waitFor({ state: "hidden" });
}

async function flip(page, label) {
  await openPanel(page);
  await page.locator('#pinkie-power [role="switch"]').click();
  log(`${label} panel`, await panelLayout(page));
  await shot(page, `lite-panel-${label}`);
  await closePanel(page);
}

async function thinkingMoves(page, gateway, scenario) {
  const { sessionKey, historyMessages } = scenario;
  const followUp = "接下来请继续整理重点。";
  await page.locator(".agent-chat__input textarea").fill(followUp);
  await page.locator(".agent-chat__input .chat-send-btn").click();
  const request = await gateway.waitForRequest("chat.send");
  const runId = request.params.idempotencyKey;
  await gateway.setHistoryMessages([
    ...historyMessages,
    {
      role: "user",
      content: [{ type: "text", text: followUp }],
      timestamp: Date.now(),
      __openclaw: { id: "lite-followup", seq: 3, idempotencyKey: `${runId}:user` },
    },
  ]);
  await gateway.patchSession(sessionKey, {
    hasActiveRun: true,
    activeRunIds: [runId],
    status: "running",
  });
  const emit = (stream, data) =>
    gateway.emitGatewayEvent("agent", { runId, sessionKey, stream, data });
  await emit("lifecycle", { phase: "start" });
  await emit("thinking", { delta: "先看看项目说明文件，确认结构和已有的重点记录。" });
  const glyph = page.locator(".cle-glyph--live").first();
  await page.locator(".cle-glyph--live canvas").first().waitFor({ timeout: 30_000 });
  await page.waitForTimeout(1500);
  const first = await glyph.screenshot();
  await page.waitForTimeout(600);
  return !first.equals(await glyph.screenshot());
}

const same = (a, b) => (!a && !b) || (a && b && a.every((v, i) => Math.abs(v - b[i]) <= 1));

const ordinary = scenarioFor("agent:project:lite:current", "project");
const metre = scenarioFor("agent:metre:main", "metre");

await captureShots({
  name: "lite-mode",
  route: "chat",
  prepare,
  scenario: ordinary,
  widths: [1440],
  async setup({ page, gateway, theme }) {
    await page.locator("#laolao-splash").waitFor({ state: "hidden" });
    await page.waitForTimeout(4000);
    const off = await probe(page);
    log(`${theme} off`, off);
    await shot(page, `lite-off-${theme}`);
    const menusOff = await menus(page);
    log(`${theme} menus off`, menusOff);
    const cpuOff = await cpuLoad(page);

    await openPanel(page);
    log(`${theme} panel`, await panelLayout(page));
    await shot(page, `lite-panel-${theme}`);
    await page.locator(".pinkie-power__more").click();
    log(`${theme} panel more`, await panelLayout(page));
    await shot(page, `lite-panel-more-${theme}`);
    await page.locator(".pinkie-power__more").click();
    await closePanel(page);

    await flip(page, `on-${theme}`);
    await page.waitForTimeout(3000);
    const on = await probe(page);
    log(`${theme} on`, on);
    await shot(page, `lite-on-${theme}`);
    const menusOn = await menus(page);
    log(`${theme} menus on`, menusOn);
    const cpuOn = await cpuLoad(page);
    log(`${theme} cpu per process (s/s)`, { off: cpuOff, on: cpuOn });

    check("switch sets the attribute", on.lite && on.reduce, on);
    check("no blur left", on.blur === 0, on.blur);
    check("pet rig released", !on.petRig, on.canvases);
    check("ambient canvas stopped", on.ambient !== true, on.ambient);
    check(
      "wallpaper gone",
      on.wallpaper.every((c) => c === "none"),
      on.wallpaper,
    );
    for (const key of ["composer", "textarea", "sidebar", "rail", "topbar", "thread"]) {
      check(`${theme} ${key} stays put`, same(off.boxes[key], on.boxes[key]), {
        off: off.boxes[key],
        on: on.boxes[key],
      });
    }

    const pet = page.locator(".pinkie-buddy__figure");
    if (await pet.isVisible()) {
      await pet.click();
      await page.waitForTimeout(600);
      const items = await page.locator(".pinkie-buddy__menu button").allTextContents();
      log(`${theme} pet menu`, items);
      check(
        "pet menu still offers 进阶调节",
        items.some((t) => t.includes("进阶调节")),
        items,
      );
      await shot(page, `lite-pet-menu-${theme}`);
      await page.keyboard.press("Escape");
    } else {
      log(`${theme} pet menu`, "pet not visible");
    }

    const moving = await thinkingMoves(page, gateway, ordinary);
    log(`${theme} thinking moves while on`, moving);
    check("thinking animation keeps running", moving, moving);
    await shot(page, `lite-thinking-${theme}`);

    await flip(page, `off-again-${theme}`);
    await page.waitForTimeout(4000);
    const back = await probe(page);
    log(`${theme} off again`, back);
    check("switching off restores motion", !back.lite && !back.reduce, back);
    check("wallpaper back", back.wallpaper[0] === off.wallpaper[0], back.wallpaper);
  },
});

// 1000 宽时右栏是藏起来的，只剩小碧琪的菜单能打开进阶调节。
await captureShots({
  name: "lite-mode-narrow",
  route: "chat",
  prepare,
  scenario: ordinary,
  widths: [1000],
  themes: ["light"],
  async setup({ page }) {
    await page.locator("#laolao-splash").waitFor({ state: "hidden" });
    await page.waitForTimeout(3000);
    await flip(page, "narrow");
    await page.waitForTimeout(2000);
    const state = await probe(page);
    log("narrow on", state);
    const entry = await page.locator("#pinkie-power-entry").isVisible();
    const pet = await page.locator(".pinkie-buddy__figure").isVisible();
    log("narrow entries", { rail: entry, pet });
    check("a way back to the switch stays on screen", entry || pet, { entry, pet });
    await page.setViewportSize({ width: 390, height: 844 });
    await openPanel(page);
    log("phone width panel", await panelLayout(page));
    await shot(page, "lite-panel-390");
    await closePanel(page);
    await page.setViewportSize({ width: 1000, height: 900 });
  },
});

await captureShots({
  name: "lite-mode-metre",
  route: "chat",
  prepare,
  scenario: metre,
  widths: [1440],
  themes: ["light", "dark"],
  async setup({ page, gateway, theme }) {
    await page.locator("#laolao-splash").waitFor({ state: "hidden" });
    await page.waitForTimeout(3000);
    const off = await probe(page);
    log(`metre ${theme} off`, off);
    await flip(page, `metre-${theme}`);
    await page.waitForTimeout(2000);
    const on = await probe(page);
    log(`metre ${theme} on`, on);
    check("metre: no blur left", on.blur === 0, on.blur);
    for (const key of ["composer", "textarea", "sidebar", "thread"]) {
      check(`metre ${key} stays put`, same(off.boxes[key], on.boxes[key]), {
        off: off.boxes[key],
        on: on.boxes[key],
      });
    }
    const moving = await thinkingMoves(page, gateway, metre);
    log(`metre ${theme} thinking moves while on`, moving);
    check("metre: thinking animation keeps running", moving, moving);
  },
});

log("failures", failures);
assert.deepEqual(failures, []);
