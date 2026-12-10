// K6: classic-shell window layout (workspace rail kept in the workbench grid,
// 44px rail reserve) and the native "更多" nav button -- the already-migrated
// helper and styles from #152, now loaded
// from paired 859-side-layout boot modules.
//
// Pinkie mode, project chat, 1440 and 820, day / night, two sets:
//   k6-side-layout-*              legacy injection blocked (17:32 rule): every
//                                 request for laolao-side-layout.js / .css is
//                                 answered with an empty 200, so the layout and
//                                 the button are cle-core's alone;
//   k6-side-layout-with-legacy-*  nothing blocked, for side-by-side review: the
//                                 legacy layout assets remain enabled.
// The blocked set fails unless both files were requested and blocked and the
// native label is the only More control and the collapsed rail occupies just the
// reserved 44px grid track, leaving chat content unobstructed in either mode.
import { captureShots } from "./lib.mjs";

const now = Date.now();
const sessionKey = "agent:project:dashboard:current";
const BLOCKED = ["laolao-side-layout.js", "laolao-side-layout.css"];
const blockedByPage = new WeakMap();
const BLOCKED_RE = /\/laolao-side-layout\.(js|css)(?:\?|$)/;

const scenario = {
  assistantName: "Pinkie",
  sessionKey,
  models: [{ provider: "openai", id: "gpt-5.5", name: "GPT-5.5" }],
  historyMessages: [
    {
      role: "user",
      content: [{ type: "text", text: "把侧栏和右边的工作区按钮排整齐。" }],
      timestamp: now - 130_000,
    },
    {
      role: "assistant",
      model: "gpt-5.5",
      provider: "openai",
      content: [{ type: "text", text: "右侧工作区按钮已经收进窗口网格里了。" }],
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
    "sessions.list": {
      count: 1,
      defaults: { model: "gpt-5.5", modelProvider: "openai", contextTokens: null },
      path: "",
      ts: now,
      sessions: [
        {
          key: sessionKey,
          agentId: "project",
          kind: "direct",
          label: "窗口布局",
          displayName: "窗口布局",
          model: "gpt-5.5",
          modelProvider: "openai",
          lastMessagePreview: "右侧工作区按钮已经收进窗口网格里了。",
          updatedAt: now,
        },
      ],
    },
  },
};

async function ready(page) {
  await page
    .getByText("右侧工作区按钮已经收进窗口网格里了。", { exact: true })
    .first()
    .waitFor({ timeout: 30_000 });
  await page.waitForFunction(() => Boolean(document.querySelector(".chat-workspace-rail")), null, {
    timeout: 30_000,
  });
  await page
    .locator(".nav-section--more > .nav-section__label.laolao-classic-more")
    .first()
    .waitFor({ state: "attached", timeout: 30_000 });
}

async function checkLayout(page, label) {
  const values = await page.evaluate(() => {
    const pick = (el, props) =>
      el ? Object.fromEntries(props.map((p) => [p, getComputedStyle(el)[p]])) : null;
    const main = document.querySelector(".chat-workbench__main")?.getBoundingClientRect();
    const rail = document
      .querySelector(".chat-workbench > .chat-workspace-rail")
      ?.getBoundingClientRect();
    const more = [...document.querySelectorAll("aside.sidebar .sidebar-nav .laolao-classic-more")];
    return {
      moreCount: more.length,
      moreIsButton: more[0]?.matches(".nav-section--more > button[type=button]"),
      overlapsChat: !main || !rail || main.right > rail.left + 1,
      classicShell: document.documentElement.getAttribute("data-laolao-classic-shell"),
      workbench: pick(document.querySelector(".chat-workbench"), [
        "display",
        "gridTemplateColumns",
        "paddingRight",
      ]),
      rail: pick(document.querySelector(".chat-workbench > .chat-workspace-rail"), [
        "position",
        "gridColumnStart",
        "display",
        "width",
      ]),
      more: pick(document.querySelector(".nav-section--more > .nav-section__label"), [
        "paddingLeft",
        "display",
      ]),
    };
  });
  console.log(`k6-side-layout [${label}] ${page.viewportSize()?.width}: ${JSON.stringify(values)}`);
  if (
    values.classicShell !== "1" ||
    values.moreCount !== 1 ||
    !values.moreIsButton ||
    values.overlapsChat ||
    values.workbench?.display !== "grid" ||
    values.workbench.gridTemplateColumns.split(/\s+/).at(-1) !== "44px" ||
    values.rail?.position !== "relative" ||
    values.rail.gridColumnStart !== "2"
  ) {
    throw new Error(`native More or collapsed rail layout changed: ${JSON.stringify(values)}`);
  }
}

await captureShots({
  name: "k6-side-layout",
  route: "chat",
  scenario,
  async prepare({ page }) {
    const blocked = new Set();
    blockedByPage.set(page, blocked);
    await page.route(BLOCKED_RE, (route) => {
      const file = new URL(route.request().url()).pathname.split("/").pop();
      blocked.add(file);
      return route.fulfill({
        status: 200,
        contentType: file.endsWith(".css") ? "text/css" : "text/javascript",
        body: "",
      });
    });
  },
  async setup({ page }) {
    await ready(page);
    const missing = BLOCKED.filter((file) => !blockedByPage.get(page)?.has(file));
    if (missing.length) {
      throw new Error(`legacy injection not requested/blocked: ${missing.join(", ")}`);
    }
    await checkLayout(page, "native");
    await page.waitForTimeout(300);
  },
});

await captureShots({
  name: "k6-side-layout-with-legacy",
  route: "chat",
  scenario,
  async setup({ page }) {
    await ready(page);
    await checkLayout(page, "with-legacy");
    await page.waitForTimeout(300);
  },
});
