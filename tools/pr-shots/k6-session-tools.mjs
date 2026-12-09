// K6 session-tools: native window.PinkieSessionTools (ui/src/pages/chat/session-tools-boot.ts +
// ui/src/styles/boot/745-session-tools.css) replacing super-pinkie ui/injections/laolao-session-tools.js
// + laolao-session-tools.css. Three captures, each with a visible state per block:
//   1. temp session: dashed 临时会话 banner, 「临时」 entry beside 新会话, 风格 / 联网 chips;
//   2. long chat (8 questions): the 目录 outline panel open;
//   3. composer: a long paste turned into a 粘贴的文字 attachment, then the @ mention menu.
//
// Legacy injection blocked in pinkie mode (coordinator rule for K6 migrations):
//   - laolao-session-tools.js
//   - laolao-session-tools.css
// answered with an empty 200 before navigation; pinkie mode asserts the .js and .css were
// requested and blocked, so everything drawn comes from the native boot.
import { captureShots } from "./lib.mjs";

const TOOLS_KEY = "PinkieSessionTools";
const LEGACY = /\/laolao-session-tools\.(js|css)(?:\?|$)/;
const TEMP = "agent:main:dashboard:temp-0f2c4a1e-1111-4222-8333-444455556666";
const state = new WeakMap();

async function prepare({ page, pinkie }) {
  const blocked = [];
  state.set(page, { blocked, pinkie });
  await page.route(LEGACY, (route) => {
    const url = route.request().url();
    blocked.push(url);
    return route.fulfill({
      status: 200,
      contentType: url.includes(".css") ? "text/css" : "application/javascript",
      body: "",
    });
  });
}

const now = Date.now();
const methodResponses = {
  "pinkie.session.prefs.get": { ok: true, style: "concise", web: true },
  "pinkie.session.temp.list": { ok: true, keys: [] },
  "pinkie.fs.status": { bound: false },
  "sessions.list": {
    count: 3,
    defaults: { model: "gpt-5.5", modelProvider: "openai", contextTokens: null },
    path: "",
    ts: now,
    sessions: [
      { key: "agent:main:main", derivedTitle: "今天的安排", updatedAt: now - 60_000 },
      { key: "agent:main:trip", derivedTitle: "周末去杭州的行程", updatedAt: now - 3_600_000 },
      { key: "agent:main:book", derivedTitle: "读书笔记：长安的荔枝", updatedAt: now - 86_400_000 },
    ],
  },
};

const say = (role, text, i) => ({
  role,
  ...(role === "assistant" ? { model: "gpt-5.5", provider: "openai", stopReason: "stop" } : {}),
  content: role === "user" ? text : [{ type: "text", text }],
  timestamp: now - (100 - i) * 60_000,
  __openclaw: { id: `${role}-${i}` },
});

function scenario(sessionKey, turns) {
  const historyMessages = [];
  turns.forEach(([q, a], i) => {
    historyMessages.push(say("user", q, i * 2), say("assistant", a, i * 2 + 1));
  });
  return { sessionKey, methodResponses, historyMessages };
}

async function openSession(page, key) {
  await page.evaluate((k) => {
    const url = new URL(location.href);
    url.searchParams.set("session", k);
    history.replaceState(history.state, "", url.href);
  }, key);
}

async function checkNative(page) {
  const st = state.get(page);
  await page.waitForFunction((key) => Object.hasOwn(window, key), TOOLS_KEY, { timeout: 30000 });
  const report = await page.evaluate((key) => {
    const api = window[key];
    return {
      native: Boolean(api) && Object.isFrozen(api) && typeof api.paintChips === "function",
      members: api ? Object.keys(api).length : 0,
      // The stubbed legacy <link> stays in document.styleSheets with an empty
      // body, so only a legacy sheet that actually carries rules counts.
      legacyCss: [...document.styleSheets].some((s) => {
        if (!/laolao-session-tools\.css/.test(s.href || "")) {
          return false;
        }
        try {
          return s.cssRules.length > 0;
        } catch {
          return true;
        }
      }),
    };
  }, TOOLS_KEY);
  console.log("[session-tools] legacy injection blocked", st);
  console.log("[session-tools] boot", report);
  if (!report.native || report.members !== 19 || report.legacyCss) {
    throw new Error(`window.PinkieSessionTools is not the native boot: ${JSON.stringify(report)}`);
  }
  for (const ext of ["js", "css"]) {
    const file = `laolao-session-tools.${ext}`;
    if (st?.pinkie && !st.blocked.some((url) => new URL(url).pathname.endsWith(file))) {
      throw new Error(`pinkie mode: ${file} was never requested, so it was not blocked`);
    }
  }
  return st;
}

// 1. Temp session: banner, 「临时」 entry, chips.
await captureShots({
  name: "k6-session-tools-temp",
  route: "chat",
  scenario: scenario(TEMP, [["随便问一句：今天适合出门吗？", "挺适合的，记得带伞。"]]),
  prepare,
  async setup({ page }) {
    const st = await checkNative(page);
    await openSession(page, TEMP);
    await page.locator(".pinkie-temp-banner").waitFor({ timeout: 30000 });
    if (st?.pinkie) {
      await page.locator(".pinkie-temp-entry").waitFor({ timeout: 30000 });
      await page.locator(".pinkie-composer-chips .pinkie-chip--style").waitFor({ timeout: 30000 });
    }
    console.log(
      "[session-tools] temp",
      await page.evaluate(() => ({
        banner: document.querySelector(".pinkie-temp-banner")?.textContent,
        entry: Boolean(document.querySelector(".pinkie-temp-entry")),
        chips: [...document.querySelectorAll(".pinkie-composer-chips .pinkie-chip")].map(
          (c) => c.textContent,
        ),
        rootTemp: document.documentElement.getAttribute("data-pinkie-temp"),
      })),
    );
  },
});

// 2. Long chat: the 目录 outline open.
const questions = [
  "帮我列一下这周要做的事",
  "第三件能不能提前到周二？",
  "周二下午有会，那改周三上午",
  "再加一件：给房东回消息",
  "回消息怎么写比较客气？",
  "语气再随意一点",
  "周五晚上的聚餐要订位吗？",
  "好，帮我把整周再排一遍",
];
await captureShots({
  name: "k6-session-tools-outline",
  route: "chat",
  scenario: scenario(
    "agent:main:main",
    questions.map((q) => [q, "好的，已经记下了。"]),
  ),
  prepare,
  async setup({ page }) {
    const st = await checkNative(page);
    await openSession(page, "agent:main:main");
    const button = page.locator(".pinkie-outline-btn");
    if (st?.pinkie || (await page.locator(".topnav-shell__actions").count())) {
      await button.waitFor({ timeout: 30000 });
      // kreview4 ②: at 820px 目录 folded into two lines and 录 spilled out of the button.
      const label = await button.evaluate((node) => {
        const span = node.querySelector("span");
        const range = document.createRange();
        range.selectNodeContents(span);
        const lines = new Set([...range.getClientRects()].map((r) => Math.round(r.top))).size;
        const b = node.getBoundingClientRect();
        const s = span.getBoundingClientRect();
        return { lines, inside: s.left >= b.left - 0.5 && s.right <= b.right + 0.5 };
      });
      console.log("[session-tools] outline button", JSON.stringify(label));
      if (label.lines !== 1 || !label.inside) {
        throw new Error(`目录 button label wraps or overflows: ${JSON.stringify(label)}`);
      }
      await button.click();
    } else {
      // Bare Control UI has no .topnav-shell__actions; open the panel from the API.
      await page.evaluate((key) => window[key].openOutline(document.body), TOOLS_KEY);
    }
    await page.locator(".pinkie-outline .pinkie-outline__item").first().waitFor({ timeout: 10000 });
    const head = await page.locator(".pinkie-outline__head").textContent();
    console.log("[session-tools] outline", head);
    if (head !== `目录 · ${questions.length} 条提问`) {
      throw new Error(`unexpected outline head: ${head}`);
    }
    // Coordinator 02:30: chat bubbles showed through the panel. It must be opaque and on top.
    const cover = await page.evaluate(() => {
      const panel = document.querySelector(".pinkie-outline");
      const bg = getComputedStyle(panel).backgroundColor;
      const alpha = /rgba?\(([^)]+)\)/.exec(bg)?.[1].split(/[ ,/]+/)[3];
      const rows = [...panel.querySelectorAll(".pinkie-outline__item")];
      const covered = rows.filter((row) => {
        const r = row.getBoundingClientRect();
        const hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
        return !panel.contains(hit);
      }).length;
      return { bg, opaque: alpha === undefined || Number(alpha) >= 1, covered };
    });
    console.log("[session-tools] outline cover", JSON.stringify(cover));
    if (!cover.opaque || cover.covered) {
      throw new Error(`outline panel not opaque/on top: ${JSON.stringify(cover)}`);
    }
    // kreview4 ③: the panel must not run over the workspace rail (820 cut its top-left corner).
    const rail = await page.evaluate(() => {
      const p = document.querySelector(".pinkie-outline")?.getBoundingClientRect();
      const r = document.querySelector(".chat-workspace-rail")?.getBoundingClientRect();
      if (!p || !r || !r.width || !r.height) {
        return { rail: false };
      }
      const overlap =
        Math.max(0, Math.min(p.right, r.right) - Math.max(p.left, r.left)) *
        Math.max(0, Math.min(p.bottom, r.bottom) - Math.max(p.top, r.top));
      return { rail: true, overlap, gap: Math.round(r.left - p.right) };
    });
    console.log("[session-tools] outline rail", JSON.stringify(rail));
    if (rail.rail && rail.overlap > 0) {
      throw new Error(`outline panel overlaps .chat-workspace-rail: ${JSON.stringify(rail)}`);
    }
  },
});

// 3. Composer: a long paste becomes an attachment, then the @ menu.
await captureShots({
  name: "k6-session-tools-composer",
  route: "chat",
  scenario: scenario("agent:main:main", [["帮我读一下这份会议纪要", "好的，贴过来吧。"]]),
  prepare,
  async setup({ page }) {
    await checkNative(page);
    await openSession(page, "agent:main:main");
    const input = page.locator(".agent-chat__composer-combobox textarea").first();
    await input.waitFor({ timeout: 30000 });
    await input.evaluate((ta) => {
      const text = Array.from(
        { length: 60 },
        (_, i) => `第 ${i + 1} 条：讨论了下季度的排期和人手。`,
      ).join("\n");
      const data = new DataTransfer();
      data.setData("text/plain", text);
      ta.dispatchEvent(
        new ClipboardEvent("paste", { clipboardData: data, bubbles: true, cancelable: true }),
      );
    });
    await page.waitForFunction(
      () =>
        [...document.querySelectorAll('.agent-chat__input [class*="attachment"]')].some((n) =>
          (n.textContent || "").includes("粘贴的文字"),
        ),
      null,
      { timeout: 15000 },
    );
    // kreview4 ①: the paste chip was truncated, taller than the toolbar row, and the shared
    // toast covered its lower half. It now sits in its own row above the input box.
    const area = (a, b) =>
      Math.max(0, Math.min(a.right, b.right) - Math.max(a.left, b.left)) *
      Math.max(0, Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top));
    await page
      .locator(".agent-chat__input .chat-attachment-thumb--file[data-pinkie-paste]")
      .waitFor({ timeout: 15000 });
    const rectOf = (selector) =>
      page.evaluate((sel) => {
        const r = [...document.querySelectorAll(sel)]
          .map((n) => n.getBoundingClientRect())
          .find((b) => b.width && b.height);
        return r ? { left: r.left, top: r.top, right: r.right, bottom: r.bottom } : null;
      }, selector);
    const CHIP = ".agent-chat__input .chat-attachment-thumb--file[data-pinkie-paste]";
    const chip = await rectOf(CHIP);
    const box = await rectOf(".agent-chat__composer-combobox");
    const toast = await rectOf(".laolao-toast");
    const truncated = await page.evaluate((sel) => {
      const name = document.querySelector(sel)?.querySelector(".chat-attachment-file__name");
      return name ? name.scrollWidth > name.clientWidth + 1 : true;
    }, CHIP);
    const chipBox = {
      truncated,
      height: Math.round(chip.bottom - chip.top),
      above: Boolean(box) && chip.bottom <= box.top + 1,
      toast: Boolean(toast),
      overlap: toast ? area(chip, toast) : 0,
    };
    console.log("[session-tools] paste chip", JSON.stringify(chipBox));
    if (chipBox.truncated || chipBox.height > 32 || !chipBox.above || chipBox.overlap > 0) {
      throw new Error(
        `paste chip truncated / too tall / not above the input / under the toast: ${JSON.stringify(chipBox)}`,
      );
    }
    await input.click();
    await input.fill("总结一下，对照 @");
    await page.locator(".pinkie-mention").waitFor({ timeout: 15000 });
    // The @ menu opens above the composer shell, which now includes the lifted chip row.
    const menu = await rectOf(".pinkie-mention");
    const chipNow = await rectOf(CHIP);
    const menuOverlap = menu && chipNow ? area(menu, chipNow) : 0;
    console.log("[session-tools] mention vs chip", JSON.stringify({ menuOverlap }));
    if (menuOverlap > 0) {
      throw new Error(`@ menu covers the paste chip: ${JSON.stringify({ menu, chipNow })}`);
    }
    console.log(
      "[session-tools] composer",
      await page.evaluate(() => ({
        paste: [...document.querySelectorAll('.agent-chat__input [class*="attachment"]')]
          .map((n) => n.textContent?.trim())
          .filter((t) => t?.includes("粘贴的文字")),
        mention: [
          ...document.querySelectorAll(".pinkie-mention__label, .pinkie-mention__empty"),
        ].map((n) => n.textContent),
      })),
    );
  },
});
