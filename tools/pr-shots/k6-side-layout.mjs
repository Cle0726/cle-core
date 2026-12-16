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
// An additional native-only 820px shot checks the contextual Show in Files route.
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

async function prepareNative({ page }) {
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
}

function assertLegacyBlocked(page) {
  const missing = BLOCKED.filter((file) => !blockedByPage.get(page)?.has(file));
  if (missing.length) {
    throw new Error("legacy injection not requested/blocked: " + missing.join(", "));
  }
}

await captureShots({
  name: "k6-side-layout",
  route: "chat",
  scenario,
  prepare: prepareNative,
  async setup({ page }) {
    await ready(page);
    assertLegacyBlocked(page);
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

const fixtureFile = {
  path: "src/layout-fixture.ts",
  workspacePath: "src/layout-fixture.ts",
  name: "layout-fixture.ts",
  kind: "read",
  missing: false,
};
const fixtureRoot = "/mock/workspace";
const revealScenario = {
  ...scenario,
  historyMessages: [
    ...scenario.historyMessages,
    {
      role: "assistant",
      content: [{ type: "text", text: "请查看 \u0060" + fixtureFile.path + ":2\u0060。" }],
      stopReason: "stop",
      timestamp: now - 110_000,
    },
  ],
  methodResponses: {
    ...scenario.methodResponses,
    "sessions.files.get": {
      cases: [
        {
          match: { sessionKey, path: fixtureFile.path },
          response: {
            sessionKey,
            root: fixtureRoot,
            file: { ...fixtureFile, content: "// Test fixture only\nexport const sample = 1;\n" },
          },
        },
      ],
    },
    "sessions.files.list": {
      cases: [
        {
          match: { sessionKey, path: "src" },
          response: {
            sessionKey,
            root: fixtureRoot,
            files: [fixtureFile],
            browser: {
              path: "src",
              entries: [{ path: fixtureFile.path, name: fixtureFile.name, kind: "file" }],
            },
          },
        },
      ],
    },
  },
};

async function railGeometry(rail) {
  return rail.evaluate((node) => {
    const workbench = node.parentElement;
    const main = workbench?.querySelector(":scope > .chat-workbench__main");
    if (!workbench || !main) {
      throw new Error("Native workbench or conversation is missing");
    }
    const railBox = node.getBoundingClientRect();
    const mainBox = main.getBoundingClientRect();
    const benchBox = workbench.getBoundingClientRect();
    const railStyle = getComputedStyle(node);
    return {
      railLeft: railBox.left,
      railWidth: railBox.width,
      railRight: railBox.right,
      mainLeft: mainBox.left,
      mainRight: mainBox.right,
      benchRight: benchBox.right,
      reserve: Number.parseFloat(getComputedStyle(workbench).gridTemplateColumns.split(/\s+/).at(-1)),
      position: railStyle.position,
      column: railStyle.gridColumnStart,
    };
  });
}

function assertCollapsedGeometry(box) {
  if (
    box.position !== "relative" ||
    box.column !== "2" ||
    !Number.isFinite(box.reserve) ||
    Math.abs(box.reserve - 44) > 1 ||
    box.railWidth <= 0 ||
    box.mainRight > box.railLeft + 1 ||
    box.railLeft < box.benchRight - box.reserve - 1 ||
    box.railRight > box.benchRight + 1
  ) {
    throw new Error("Collapsed rail should reserve 44px outside chat: " + JSON.stringify(box));
  }
}

async function assertSolidRevealSurface(rail, theme) {
  const backing = await rail.evaluate((node) => {
    const layer = getComputedStyle(node, "::before");
    return {
      color: layer.backgroundColor,
      content: layer.content,
      opacity: layer.opacity,
      pointerEvents: layer.pointerEvents,
      position: layer.position,
      inset: [layer.top, layer.right, layer.bottom, layer.left],
      zIndex: layer.zIndex,
      railOpacity: getComputedStyle(node).opacity,
    };
  });
  const expected = theme === "dark" ? "rgb(36, 27, 41)" : "rgb(255, 249, 252)";
  if (
    backing.color !== expected ||
    backing.content === "none" ||
    backing.opacity !== "1" ||
    backing.railOpacity !== "1" ||
    backing.pointerEvents !== "none" ||
    backing.position !== "absolute" ||
    backing.zIndex !== "-1" ||
    backing.inset.some((edge) => edge !== "0px")
  ) {
    throw new Error("Reveal needs a solid backing below its controls: " + JSON.stringify(backing));
  }
}

await captureShots({
  name: "k6-side-layout-reveal",
  route: "chat",
  scenario: revealScenario,
  widths: [820],
  prepare: prepareNative,
  async setup({ page, theme }) {
    await ready(page);
    assertLegacyBlocked(page);
    await page.locator('html[data-theme-mode="' + theme + '"]').waitFor();
    await checkLayout(page, "native reveal");
    const rail = page.locator(
      ".chat-workbench > aside.chat-workspace-rail:not([data-laolao-fallback-rail])",
    );
    const compact = await railGeometry(rail);
    assertCollapsedGeometry(compact);

    await page.locator('a.markdown-file-link[data-file-path="' + fixtureFile.path + '"]').click();
    const preview = page.locator(".chat-workbench__main openclaw-chat-detail-panel");
    const reveal = preview.getByRole("button", { name: "Show in Files", exact: true });
    const collapse = rail.locator(
      'button.chat-workspace-rail__collapse-toggle[aria-expanded="true"]',
    );
    const revealFile = async () => {
      await reveal.click();
      await collapse.waitFor({ state: "visible" });
      // Classic Workspace Focus hides the duplicate directory row by default.
      await rail
        .locator(
          ".chat-workspace-rail__list:not(.chat-workspace-rail__list--browser) " +
            ".chat-workspace-rail__file--active",
        )
        .filter({ has: page.getByText(fixtureFile.path, { exact: true }) })
        .waitFor({ state: "visible" });
      await preview.waitFor({ state: "visible" });
      await assertSolidRevealSurface(rail, theme);
      const expanded = await railGeometry(rail);
      if (
        expanded.position !== "absolute" ||
        expanded.railWidth <= compact.reserve + 1 ||
        Math.abs(expanded.railRight - expanded.benchRight) > 1 ||
        Math.abs(expanded.mainLeft - compact.mainLeft) > 1 ||
        Math.abs(expanded.mainRight - compact.mainRight) > 1
      ) {
        throw new Error(
          "Expanded rail should overlay at right without reflowing chat: " +
            JSON.stringify(expanded),
        );
      }
    };

    await revealFile();
    await collapse.click();
    await rail
      .locator('button.chat-workspace-rail__collapse-toggle[aria-expanded="false"]')
      .waitFor({ state: "attached" });
    assertCollapsedGeometry(await railGeometry(rail));
    await reveal.waitFor({ state: "visible" });
    // Capture the expanded state; the original shots still cover the resting rail.
    await revealFile();
  },
});
