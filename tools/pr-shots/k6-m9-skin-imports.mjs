import assert from "node:assert/strict";
import { captureShots } from "./lib.mjs";

const SHOT_NAME = "k6-m9-skin-imports";

if ((process.env.SHOTS_MODE || "pinkie") !== "pinkie") {
  console.log(
    `[${SHOT_NAME}] skip: SHOTS_MODE=${process.env.SHOTS_MODE} (only runs in pinkie mode)`,
  );
  process.exit(0);
}

// Legacy skin stylesheets that the old injector loaded; the native skin must not depend on them.
// Option B: laolao-night.css stays unblocked until the remaining legacy !important light-background
// sheets (side-layout / sidebar / usage-stats) retire; the night cutover lands separately.
const LEGACY_STYLESHEETS = [
  "laolao-theme.css",
  "laolao-ui-subtraction.css",
  "laolao-redesign.css",
  "laolao-platform-surface.css",
];

const SESSION_KEY = "agent:project:m9-skin-shot";
const USER_TEXT = "帮我列一下本周前端发版前要复核的三件事。";
const ASSISTANT_TEXT =
  "1. 检查日夜两套主题下的按钮与输入框对比度；2. 确认 820px 窄屏侧栏收起与展开流畅；3. 核对中文无衬线字重在长段落下的行高。";
const SESSION_TITLE = "本周前端发版复核";

const CJK_OR_SANS_FONT =
  /sans|PingFang|Hiragino|Noto Sans|Source Han|Microsoft YaHei|HarmonyOS|system-ui|-apple-system/i;

const now = Date.now();

// Hit counts are tracked per page so one capture cannot satisfy another capture's assertions.
const legacyHitsByPage = new WeakMap();

function parseRgb(color) {
  const match = /rgba?\(\s*([\d.]+)[,\s]+([\d.]+)[,\s]+([\d.]+)(?:[,\s/]+([\d.]+))?\s*\)/.exec(
    color || "",
  );
  if (!match) {
    return null;
  }
  return {
    r: Number(match[1]),
    g: Number(match[2]),
    b: Number(match[3]),
    a: match[4] === undefined ? 1 : Number(match[4]),
  };
}

await captureShots({
  name: SHOT_NAME,
  route: "chat",
  widths: [1440, 820],

  async prepare({ page }) {
    const hits = new Map(LEGACY_STYLESHEETS.map((file) => [file, 0]));
    legacyHitsByPage.set(page, hits);
    for (const file of LEGACY_STYLESHEETS) {
      await page.route(`**/${file}*`, async (route) => {
        hits.set(file, hits.get(file) + 1);
        await route.fulfill({ status: 200, contentType: "text/css", body: "" });
      });
    }
  },

  scenario: {
    sessionKey: SESSION_KEY,
    assistantName: "Pinkie",
    models: [{ provider: "openai", id: "gpt-5.5", name: "GPT-5.5" }],
    historyMessages: [
      {
        role: "user",
        content: [{ type: "text", text: USER_TEXT }],
        timestamp: now - 60_000,
      },
      {
        role: "assistant",
        content: [{ type: "text", text: ASSISTANT_TEXT }],
        timestamp: now - 55_000,
      },
    ],
    methodResponses: {
      "skills.status": { skills: [] },
      "pinkie.session.lineage": { sessionKey: SESSION_KEY, parentSessionKey: null, children: [] },
      "pinkie.session.title.metadata": {
        sessionKey: SESSION_KEY,
        title: SESSION_TITLE,
        source: "auto",
      },
      "sessions.list": {
        sessions: [
          {
            key: SESSION_KEY,
            label: SESSION_TITLE,
            displayName: SESSION_TITLE,
            updatedAt: now - 55_000,
          },
        ],
      },
    },
  },

  async setup({ page, theme }) {
    await page
      .getByText("检查日夜两套主题下的按钮与输入框对比度", { exact: false })
      .first()
      .waitFor({ state: "visible", timeout: 30_000 });
    await page
      .locator("#laolao-splash")
      .waitFor({ state: "hidden", timeout: 10_000 })
      .catch(() => {});

    const hits = legacyHitsByPage.get(page);
    assert.ok(hits, `[${SHOT_NAME}] prepare() did not run for this page`);
    for (const file of LEGACY_STYLESHEETS) {
      assert.ok(
        hits.get(file) >= 1,
        `[${SHOT_NAME}] legacy stylesheet ${file} was not requested/intercepted (theme=${theme})`,
      );
    }

    const skin = await page.evaluate(() => {
      const root = document.documentElement;
      const bodyStyle = getComputedStyle(document.body);
      const input =
        document.querySelector(".agent-chat__input") || document.querySelector("textarea");
      let inputBox = null;
      if (input) {
        const rect = input.getBoundingClientRect();
        const style = getComputedStyle(input);
        inputBox = {
          width: rect.width,
          height: rect.height,
          visible: style.display !== "none" && style.visibility !== "hidden",
        };
      }
      const surface = (selector) => {
        const el = document.querySelector(selector);
        if (!el) {
          return null;
        }
        const rect = el.getBoundingClientRect();
        const style = getComputedStyle(el);
        return {
          background: style.backgroundColor,
          visible:
            style.display !== "none" &&
            style.visibility !== "hidden" &&
            rect.width > 0 &&
            rect.height > 0,
        };
      };
      return {
        fontFamily: bodyStyle.fontFamily,
        bodyBackground: bodyStyle.backgroundColor,
        rootBackground: getComputedStyle(root).backgroundColor,
        hasNightAttr: root.hasAttribute("data-pinkie-night"),
        themeMode: root.getAttribute("data-theme-mode"),
        inputBox,
        sidebar: surface("aside, .sidebar, .app-sidebar"),
        rail: surface(".chat-workspace-rail"),
      };
    });

    assert.ok(skin.fontFamily, `[${SHOT_NAME}] body font-family is empty (theme=${theme})`);
    assert.match(
      skin.fontFamily,
      CJK_OR_SANS_FONT,
      `[${SHOT_NAME}] body font-family lacks a CJK/sans font: ${skin.fontFamily}`,
    );

    // A fully transparent body inherits the canvas colour from <html>.
    let background = parseRgb(skin.bodyBackground);
    if (background && background.a === 0) {
      background = parseRgb(skin.rootBackground);
    }
    assert.ok(
      background,
      `[${SHOT_NAME}] cannot parse background colour: body=${skin.bodyBackground} root=${skin.rootBackground}`,
    );
    const { r, g, b } = background;

    if (theme === "dark") {
      assert.ok(
        skin.hasNightAttr || skin.themeMode === "dark",
        `[${SHOT_NAME}] dark theme not applied (data-pinkie-night=${skin.hasNightAttr}, data-theme-mode=${skin.themeMode})`,
      );
      assert.ok(
        r < 80 && g < 80 && b < 80,
        `[${SHOT_NAME}] dark background is not dark: rgb(${r}, ${g}, ${b})`,
      );

      // Regression guard: legacy light-background sheets must not wash out dark surfaces.
      const sidebarBg = skin.sidebar?.visible ? parseRgb(skin.sidebar.background) : null;
      if (sidebarBg && sidebarBg.a >= 0.5) {
        assert.ok(
          sidebarBg.r < 85 && sidebarBg.g < 85 && sidebarBg.b < 85,
          `[${SHOT_NAME}] dark sidebar background is washed out: ${skin.sidebar.background}`,
        );
      }
      const railBg = skin.rail?.visible ? parseRgb(skin.rail.background) : null;
      if (railBg && railBg.a >= 0.5) {
        assert.ok(
          !(railBg.r > 200 && railBg.g > 200 && railBg.b > 200),
          `[${SHOT_NAME}] dark .chat-workspace-rail background is bright white: ${skin.rail.background}`,
        );
      }
    } else {
      assert.ok(
        r > 200 && g > 200 && b > 200,
        `[${SHOT_NAME}] light background is not light: rgb(${r}, ${g}, ${b})`,
      );
    }

    assert.ok(skin.inputBox, `[${SHOT_NAME}] chat input (.agent-chat__input / textarea) not found`);
    assert.ok(skin.inputBox.visible, `[${SHOT_NAME}] chat input is hidden`);
    assert.ok(
      skin.inputBox.width > 0 && skin.inputBox.height > 0,
      `[${SHOT_NAME}] chat input has empty bounding box: ${skin.inputBox.width}x${skin.inputBox.height}`,
    );
  },
});
