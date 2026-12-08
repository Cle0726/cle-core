// Run with: node --import tsx tools/pr-shots/k6-session-cards.mjs --out shots
// K6-26: pages/chat/session-cards.ts published natively as window.PinkieSessionCards by
// lib/session-list-boot.ts (from main.ts), next to the legacy laolao-session-cards.js.
//
// Two runs, four shots each:
//   k6-session-cards-legacy  laolao-session-cards.js loaded: its cards render in the thread
//                            (proposal + report + manage, decision bar above the composer),
//                            the legacy object replaced the native one, no page error.
//   k6-session-cards-native  laolao-session-cards.js/.css blocked (200, empty body): no cards,
//                            window.PinkieSessionCards is the native frozen object, and the
//                            legacy laolao-session-list.js search jump still lands on the right
//                            message through PinkieSessionCards.forkEntryId.
// The search fixture has no ids on the messages, so the DOM id is msg:assistant:<ts>:<n> and
// only forkEntryId (history __openclaw.id) can match the hit's entryId. An earlier decoy reply
// carries the same snippet: if forkEntryId failed, the excerpt fallback would highlight it.
import { captureShots } from "./lib.mjs";

const BLOCKED = /\/laolao-session-cards\.(?:js|css)(?:[?#]|$)/;
const now = Date.now();
const sessionKey = "agent:project:cards";
const at = (minutes) => now - minutes * 60_000;
const text = (value) => [{ type: "text", text: value }];
const TARGET = "第二步：把 release.yml 里的 node 版本从 20 改到 22，再重跑一次打包。";

const historyMessages = [
  { role: "user", content: text("打包脚本在 CI 上一直挂，帮我看看。"), timestamp: at(30) },
  {
    role: "assistant",
    content: text("先看日志：挂在 node 版本检查上。第一步是确认本地 node 版本，再改 CI。"),
    timestamp: at(29),
    __openclaw: { id: "entry-decoy" },
  },
  { role: "user", content: text("本地是 22。那 CI 要怎么改？"), timestamp: at(20) },
  {
    role: "assistant",
    content: text(TARGET + "\n\n另外文档站的构建也用同一个版本，可以开个子会话顺手改掉。"),
    timestamp: at(19),
    __openclaw: { id: "entry-target" },
  },
];

const cards = [
  {
    id: "card-proposal",
    kind: "proposal",
    state: "pending",
    initiation: "offer",
    title: "同步文档站的 node 版本",
    summary: "把 docs/ 的构建配置也升到 node 22，跑一遍文档构建确认没坏。",
    modeName: "项目模式",
    createdAt: at(19),
    expiresAt: now + 60 * 60_000,
    anchor: { entryId: "entry-target" },
  },
  {
    id: "card-report",
    kind: "report",
    title: "查依赖锁文件",
    childKey: "agent:project:cards-lockfile",
    modeName: "项目模式",
    text: "## 结论\n锁文件和 node 22 兼容，**不用**重新生成。只有 `sharp` 需要升一个小版本。",
    createdAt: at(25),
  },
];

const manageCards = [
  {
    id: "card-manage",
    kind: "manage",
    state: "pending",
    action: "archive",
    actionName: "归档",
    targetTitle: "上周的构建排查",
    target: "agent:project:old-build",
    createdAt: at(18),
    expiresAt: now + 60 * 60_000,
  },
];

const session = (key, label, minutes) => ({
  key,
  agentId: "project",
  kind: "direct",
  label,
  displayName: label,
  updatedAt: at(minutes),
  model: "gpt-5.5",
});

const scenario = {
  assistantName: "Pinkie",
  sessionKey,
  models: [{ provider: "openai", id: "gpt-5.5", name: "GPT-5.5" }],
  historyMessages,
  methodResponses: {
    "skills.status": {
      workspaceDir: "/mock/workspace",
      managedSkillsDir: "/mock/skills",
      skills: [],
    },
    "pinkie.session.lineage": { children: {}, states: {}, away: {} },
    "pinkie.session.title.metadata": { rows: {} },
    "exec.approval.list": { approvals: [] },
    "plugin.approval.list": { approvals: [] },
    "pinkie.session.cards": { cards, family: [] },
    "pinkie.session.manage.cards": { cards: manageCards },
    "pinkie.session.search": {
      ok: true,
      results: [
        {
          key: sessionKey,
          title: "修打包脚本",
          entryId: "entry-target",
          snippet: "…再改 CI",
          hitRanges: [[4, 6]],
          updatedAt: at(19),
        },
      ],
    },
    "sessions.list": {
      count: 3,
      defaults: { model: "gpt-5.5", modelProvider: "openai", contextTokens: null },
      path: "",
      ts: now,
      sessions: [
        session(sessionKey, "修打包脚本", 19),
        session("agent:project:cards-lockfile", "查依赖锁文件", 25),
        session("agent:project:old-build", "上周的构建排查", 7 * 24 * 60),
      ],
    },
  },
};

const errorsOf = new WeakMap();
const watchErrors = (page) => {
  const errors = [];
  errorsOf.set(page, errors);
  page.on("pageerror", (error) => errors.push(String(error?.message || error)));
};
const assertNoErrors = (page) => {
  const errors = (errorsOf.get(page) || []).filter((m) =>
    /PinkieSessionCards|read only|read-only/i.test(m),
  );
  if (errors.length) {
    throw new Error("page errors: " + errors.join(" | "));
  }
};
const ready = async (page) => {
  await page.locator("#laolao-splash").waitFor({ state: "hidden", timeout: 30_000 });
  await page.locator(".chat-bubble[data-message-id]").last().waitFor({ timeout: 30_000 });
};

await captureShots({
  name: "k6-session-cards-legacy",
  route: "chat",
  scenario,
  prepare: ({ page }) => watchErrors(page),
  async setup({ page }) {
    await ready(page);
    await page.locator(".pinkie-session-card").nth(2).waitFor({ timeout: 30_000 });
    const state = await page.evaluate(() => ({
      frozen: Object.isFrozen(window.PinkieSessionCards),
      cards: document.querySelectorAll(".pinkie-session-cards .pinkie-session-card").length,
      bar: document.querySelector(".pinkie-session-decisions")?.textContent || "",
    }));
    if (state.frozen) {
      throw new Error("legacy laolao-session-cards.js did not replace the native object");
    }
    if (state.cards < 3) {
      throw new Error(`expected 3 session cards, got ${state.cards}`);
    }
    if (!/2 件事等你决定/.test(state.bar)) {
      throw new Error(`decision bar: ${JSON.stringify(state.bar)}`);
    }
    assertNoErrors(page);
    await page.locator('[data-session-card="card-proposal"]').scrollIntoViewIfNeeded();
  },
});

await captureShots({
  name: "k6-session-cards-native",
  route: "chat",
  scenario,
  async prepare({ page }) {
    watchErrors(page);
    await page.route(BLOCKED, (route) =>
      route.fulfill({
        status: 200,
        contentType: route.request().url().includes(".css") ? "text/css" : "text/javascript",
        body: "",
      }),
    );
  },
  async setup({ page }) {
    await ready(page);
    const bridge = await page.evaluate(() => ({
      frozen: Object.isFrozen(window.PinkieSessionCards),
      keys: Object.keys(window.PinkieSessionCards || {})
        .toSorted()
        .join(","),
      cards: document.querySelectorAll(".pinkie-session-card").length,
    }));
    if (!bridge.frozen) {
      throw new Error("window.PinkieSessionCards is not the native bridge");
    }
    if (
      bridge.keys !== "cardActions,cardMeasure,chooseAnchor,forkEntryId,manageSummary,proposalState"
    ) {
      throw new Error("bridge members: " + bridge.keys);
    }
    if (bridge.cards) {
      throw new Error("blocked legacy cards still rendered");
    }
    // run 48050916645: at 820 the sidebar is an off-canvas drawer, so the search entry is
    // outside the viewport. Open the drawer with the top bar toggle first, as a user would.
    const search = page.locator(".pinkie-sidebar-entry--search").first();
    const inView = () =>
      search.evaluate((el) => {
        const r = el.getBoundingClientRect();
        return r.width > 0 && r.left >= 0 && r.right <= innerWidth;
      });
    if (!(await inView())) {
      await page.locator(".topbar-nav-toggle").first().click();
      await page.waitForFunction(
        () => {
          const el = document.querySelector(".pinkie-sidebar-entry--search");
          const r = el?.getBoundingClientRect();
          return Boolean(r && r.width > 0 && r.left >= 0 && r.right <= innerWidth);
        },
        null,
        { timeout: 10_000 },
      );
    }
    await search.click();
    await page.locator(".pinkie-session-search-input").fill("CI");
    await page.locator(".pinkie-session-search-result").first().click();
    const hit = page.locator(".pinkie-search-hit");
    await hit.first().waitFor({ timeout: 20_000 });
    const hitText = (await hit.first().textContent()) || "";
    if (!hitText.includes("release.yml")) {
      throw new Error("search jump hit the wrong message: " + hitText.slice(0, 80));
    }
    assertNoErrors(page);
  },
});
