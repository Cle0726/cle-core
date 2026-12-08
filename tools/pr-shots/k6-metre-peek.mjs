// K6: Metre sidebar session-row hover preview card (name, last-message
// preview, state · model · time) -- ported from laolao-metre-peek.js as
// lib/metre-peek/peek-card.ts over the already-migrated peek.ts, installed
// from main.ts via metre-peek-boot.ts as Pinkie.metrePeek, styled by
// styles/metre-peek.css.
//
// Metre mode, 1440 and 820, day / night. The pointer rests on the running
// session's row; after the 450 ms delay the card shows to the right of the
// sidebar. At 820 the sidebar can be collapsed, where the row is off screen
// and the card does not pop by design, so the card is only required when the
// row is visible. When it is, setup ends only once the card has stayed open
// for HOLD_MS (see holdCard): an earlier green run asserted the card and then
// shot an empty sidebar because the card had closed before the picture.
//
// Legacy injection blocked (17:32 rule): every request for
//   laolao-metre-peek.js
//   laolao-metre-peek.css
// is answered with an empty 200. laolao-metre-list.js stays: it is what calls
// Pinkie.metrePeek.mark() after each redraw. The script fails unless both
// files were requested and blocked, and unless Pinkie.metrePeek is the
// cle-core bridge (it has dispose(); the legacy object does not).
import { captureShots } from "./lib.mjs";

const now = Date.now();
const min = 60_000;
const sessionKey = "agent:metre:dashboard:current";
const BLOCKED = ["laolao-metre-peek.js", "laolao-metre-peek.css"];
const BLOCKED_RE = /\/laolao-metre-peek\.(js|css)(?:\?|$)/;

const base = { agentId: "metre", kind: "direct", modelProvider: "openai" };
const sessions = [
  {
    ...base,
    key: sessionKey,
    label: "重连退避加抖动",
    displayName: "重连退避加抖动",
    model: "openai/gpt-5.5",
    lastMessagePreview:
      "抖动已经加在上限之前，最坏情况不会再超过 30 秒；正在补断线后立即重连的单测，跑完就推。",
    hasActiveRun: true,
    status: "running",
    updatedAt: now - 3 * min,
  },
  {
    ...base,
    key: "agent:metre:dashboard:review-479",
    label: "审 #479 会话导出",
    displayName: "审 #479 会话导出",
    model: "openai/gpt-5.5",
    lastMessagePreview: "要不要把导出格式改成 JSONL？",
    hasActiveRun: false,
    phase: "waiting",
    updatedAt: now - 47 * min,
  },
];

const scenario = {
  assistantName: "Pinkie",
  sessionKey,
  models: [{ provider: "openai", id: "gpt-5.5", name: "GPT-5.5" }],
  historyMessages: [
    {
      role: "user",
      content: [{ type: "text", text: "重连退避加上抖动，顺手补单测。" }],
      timestamp: now - 4 * min,
    },
    {
      role: "assistant",
      model: "gpt-5.5",
      provider: "openai",
      content: [{ type: "text", text: "抖动已经加在上限之前，正在跑单测。" }],
      stopReason: "stop",
      timestamp: now - 3 * min,
    },
  ],
  methodResponses: {
    "skills.status": {
      workspaceDir: "/mock/workspace",
      managedSkillsDir: "/mock/skills",
      skills: [],
    },
    // The mode switcher derives Metre from agent:metre:* keys, and metre-lock
    // would send a locked Metre back to chat.
    "pinkie.guard.metreStatus": { locked: false, required: false, unlocked: true },
    "pinkie.session.lineage": { children: {}, states: {}, away: {} },
    "pinkie.session.title.metadata": { rows: {} },
    "pinkie.fs.status": {
      root: "/mock/cle-core",
      workspaceRoot: "/mock/workspace",
      name: "cle-core",
      bound: true,
      agentId: "metre",
    },
    "pinkie.fs.list": { entries: [] },
    "sessions.list": {
      count: sessions.length,
      defaults: { model: "gpt-5.5", modelProvider: "openai", contextTokens: null },
      path: "",
      ts: now,
      sessions,
    },
  },
};

// The card closes on any capture-phase scroll, resize, blur or mode change,
// and on a list redraw when the new row is not yet :hover under a resting
// pointer (same as the legacy injection). captureShots takes the picture right
// after setup, so setup must end with the card up and staying up: hover, wait
// for the card, require it to survive HOLD_MS, else note what closed it, nudge
// the pointer off and back, and retry. Never return without a card.
const HOLD_MS = 1200;
const TRIES = 5;
const PREVIEW = "抖动已经加在上限之前";

async function holdCard(page, row) {
  await page.evaluate(() => {
    if (globalThis.k6PeekCloses) {
      return;
    }
    const log = [];
    globalThis.k6PeekCloses = log;
    const name = (t) =>
      t === document || t === document.documentElement
        ? "document"
        : t?.id
          ? `#${t.id}`
          : String(t?.className || t?.tagName || "?").slice(0, 60);
    document.addEventListener("scroll", (e) => log.push(`scroll ${name(e.target)}`), true);
    window.addEventListener("resize", () => log.push("resize"));
    window.addEventListener("blur", () => log.push("blur"));
    window.addEventListener("laolao:modechange", () => log.push("modechange"));
    new MutationObserver((records) => {
      for (const r of records) {
        for (const n of r.removedNodes) {
          if (n.nodeType === 1 && n.matches?.(".session-row-host, :has(.session-row-host)")) {
            log.push("sidebar rows redrawn");
          }
        }
      }
    }).observe(document.body, { childList: true, subtree: true });
  });

  const card = page.locator("#pk-mpeek");
  const link = row.locator(".sidebar-recent-session__link").first();
  const notes = [];
  for (let attempt = 1; attempt <= TRIES; attempt += 1) {
    await link.waitFor({ state: "visible", timeout: 10_000 });
    await link.scrollIntoViewIfNeeded();
    // Leave the row first so the hover is a fresh pointerover even when the
    // pointer already rests there.
    await page.mouse.move(2, (page.viewportSize()?.height ?? 800) - 2);
    await link.hover();
    await card.waitFor({ state: "visible", timeout: 10_000 });
    await card.locator(".pk-mpeek__text").filter({ hasText: PREVIEW }).waitFor();
    await page.evaluate(() => globalThis.k6PeekCloses.splice(0));
    await page.waitForTimeout(HOLD_MS);
    if ((await card.count()) === 1 && (await card.isVisible())) {
      console.log(
        `k6-metre-peek: card held at ${page.viewportSize()?.width} on try ${attempt}` +
          (notes.length ? `; earlier closes: ${notes.join(" | ")}` : ""),
      );
      return;
    }
    const why = await page.evaluate(() => [...new Set(globalThis.k6PeekCloses)].join(", "));
    notes.push(`try ${attempt}: ${why || "no scroll/resize/blur/redraw seen"}`);
  }
  throw new Error(`peek card did not stay open ${HOLD_MS} ms: ${notes.join(" | ")}`);
}

await captureShots({
  name: "k6-metre-peek",
  route: "chat",
  scenario,
  async setup({ page, theme }) {
    const blocked = new Set();
    await page.route(BLOCKED_RE, (route) => {
      const file = new URL(route.request().url()).pathname.split("/").pop();
      blocked.add(file);
      return route.fulfill({
        status: 200,
        contentType: file.endsWith(".css") ? "text/css" : "text/javascript",
        body: "",
      });
    });
    // captureShots seeds project mode; this init script runs after it, so the
    // reload boots straight into Metre (the only mode the card shows in).
    await page.addInitScript(() => {
      localStorage.setItem("laolao:active-mode", "metre");
      localStorage.setItem("laolao.workspaceMode.v1", "metre");
      const markMetre = () => document.documentElement?.setAttribute("data-laolao-mode", "metre");
      markMetre();
      document.addEventListener("readystatechange", () => {
        if (document.readyState === "interactive") {
          markMetre();
        }
      });
    });
    await page.reload();
    await page.locator('html[data-laolao-mode="metre"]').waitFor({ state: "attached" });
    await page
      .getByText("抖动已经加在上限之前，正在跑单测。", { exact: true })
      .first()
      .waitFor({ timeout: 30_000 });

    const missing = BLOCKED.filter((file) => !blocked.has(file));
    if (missing.length) {
      throw new Error(`legacy injection not requested/blocked: ${missing.join(", ")}`);
    }
    const native = await page.evaluate(
      () => typeof globalThis.Pinkie?.metrePeek?.dispose === "function",
    );
    if (!native) {
      throw new Error("Pinkie.metrePeek is not the cle-core bridge");
    }

    const row = page
      .locator(`aside.sidebar .session-row-host[data-session-key="${sessionKey}"]`)
      .first();
    await row.waitFor({ state: "attached", timeout: 30_000 });
    // The reload above brings the Metre splash back, and captureShots only
    // waits for it after setup: until it leaves it intercepts the hover.
    await page.locator("#laolao-splash").waitFor({ state: "hidden", timeout: 30_000 });
    // Likewise the theme and #laolao-session-manager: run 48003670330 held the
    // card in setup, then the session manager mounted during captureShots' own
    // waits, redrew the sidebar (collapsing it at 820) and the card closed
    // before the picture. Wait for both here and let the layout settle, so
    // the hover is the last thing before the shot.
    await page.locator(`html[data-theme-mode="${theme}"]`).waitFor();
    await page.locator("#laolao-session-manager").waitFor({ timeout: 30_000 });
    await page.waitForTimeout(800);
    if (await row.isVisible()) {
      await holdCard(page, row);
    } else {
      console.log(
        `k6-metre-peek: sidebar row off screen at ${page.viewportSize()?.width}, no card by design`,
      );
      await page.waitForTimeout(300);
    }
  },
});
