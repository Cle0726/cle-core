import assert from "node:assert/strict";
import { captureShots } from "./lib.mjs";

if ((process.env.SHOTS_MODE || "pinkie") !== "pinkie") {
  console.log("[k6-recap] Skipping: requires SHOTS_MODE=pinkie");
  process.exit(0);
}

const NOVEMBER_UPDATED_AT = Date.UTC(2026, 10, 18, 9, 0, 0);

const novemberSessions = [
  {
    key: "agent:metre:nov-1",
    updatedAt: NOVEMBER_UPDATED_AT,
    model: "gpt-5.5",
    modelProvider: "openai",
  },
  {
    key: "agent:metre:nov-2",
    updatedAt: NOVEMBER_UPDATED_AT,
    model: "gpt-5.5",
    modelProvider: "openai",
  },
  {
    key: "agent:project:nov-1",
    label: "季度规划整理",
    updatedAt: NOVEMBER_UPDATED_AT,
    model: "gpt-5.5",
    modelProvider: "openai",
  },
  {
    key: "agent:main:nov-1",
    updatedAt: NOVEMBER_UPDATED_AT,
    model: "gpt-5.5",
    modelProvider: "openai",
  },
  {
    key: "agent:thinking:nov-1",
    updatedAt: NOVEMBER_UPDATED_AT,
    model: "gpt-5.5",
    modelProvider: "openai",
  },
];

const scenario = {
  sessionKey: "agent:metre:recap:home",
  assistantName: "Pinkie",
  models: [{ provider: "openai", id: "gpt-5.5", name: "GPT-5.5" }],
  historyMessages: [],
  methodResponses: {
    "skills.status": {
      workspaceDir: "/mock/workspace",
      managedSkillsDir: "/mock/skills",
      skills: [],
    },
    "pinkie.guard.metreStatus": { locked: false, required: false, unlocked: true },
    "pinkie.session.lineage": { children: {}, states: {}, away: {} },
    "pinkie.session.title.metadata": { rows: {} },
    "pinkie.recap.month": {
      study: { minutes: 245, answered: 96, wrong: 12, reviews: 34, activeDays: 14 },
      vocab: { added: 28, reviewed: 19 },
      streak: { current: 5, best: 7 },
    },
    "sessions.list": {
      count: novemberSessions.length,
      sessions: novemberSessions,
    },
  },
};

// Runs in the page before any app script: pins the clock to Dec 3 so the
// recap window is open and the recap month is always 2026-11.
function pinRecapEnvironment() {
  const FIXED_MS = Date.UTC(2026, 11, 3, 10, 0, 0);
  const RealDate = Date;
  class FixedDate extends RealDate {
    constructor(...args) {
      if (args.length === 0) {
        super(FIXED_MS);
      } else {
        super(...args);
      }
    }
    static now() {
      return FIXED_MS;
    }
  }
  window.Date = FixedDate;
  localStorage.removeItem("pinkie.recap.prefs");
  sessionStorage.removeItem("laolao:startup-home-seen");
  sessionStorage.setItem("laolao:skip-entry-splash", "1");
  localStorage.setItem("laolao:active-mode", "metre");
  localStorage.setItem("laolao.workspaceMode.v1", "metre");
  const applyMode = () => {
    document.documentElement?.setAttribute("data-laolao-mode", "metre");
  };
  applyMode();
  document.addEventListener("readystatechange", () => {
    if (document.readyState === "interactive") {
      applyMode();
    }
  });
}

await captureShots({
  name: "k6-recap",
  route: "chat",
  scenario,
  widths: [1440, 820],
  async prepare({ page }) {
    await page.route(/\/laolao-recap\.js(?:\?|$)/, (route) =>
      route.fulfill({ status: 200, contentType: "application/javascript", body: "" }),
    );
    await page.route(/\/laolao-recap\.css(?:\?|$)/, (route) =>
      route.fulfill({ status: 200, contentType: "text/css", body: "" }),
    );
  },
  async setup({ page }) {
    // lib.mjs sets project mode before setup, so the recap environment has to
    // be pinned here and applied with a reload.
    await page.addInitScript(pinRecapEnvironment);

    await page.reload();

    await page.waitForSelector('html[data-laolao-mode="metre"]', {
      state: "attached",
      timeout: 30_000,
    });
    await page
      .locator("#laolao-splash")
      .waitFor({ state: "hidden", timeout: 15_000 })
      .catch(() => {});

    const startupHomeFlagged = await page
      .waitForSelector('html[data-laolao-startup-home="1"]', {
        state: "attached",
        timeout: 20_000,
      })
      .then(
        () => true,
        () => false,
      );
    assert.equal(
      startupHomeFlagged,
      true,
      '[k6-recap] html[data-laolao-startup-home="1"] was never set; startup home did not activate',
    );

    await page
      .locator(".laolao-startup-home__recap")
      .first()
      .waitFor({ state: "visible", timeout: 20_000 });
    await page.waitForFunction(
      () => document.querySelectorAll(".laolao-startup-home__recap-line").length >= 2,
      undefined,
      { timeout: 20_000 },
    );

    const result = await page.evaluate(() => {
      const recap = document.querySelector(".laolao-startup-home__recap");
      const style = recap ? getComputedStyle(recap) : null;
      return {
        text: recap?.textContent ?? "",
        visibility: style?.visibility ?? "",
        order: style?.order ?? "",
        lineCount: document.querySelectorAll(".laolao-startup-home__recap-line").length,
        hasLegacyGlobal: "__pinkieRecap" in window,
      };
    });

    assert.ok(
      result.text.includes("11 月"),
      `[k6-recap] recap text missing "11 月": ${result.text}`,
    );
    assert.ok(
      result.text.includes("245 分钟"),
      `[k6-recap] recap text missing "245 分钟": ${result.text}`,
    );
    assert.ok(
      result.lineCount >= 2,
      `[k6-recap] expected >= 2 recap lines, got ${result.lineCount}`,
    );
    assert.equal(result.visibility, "visible", "[k6-recap] recap bar is not visible");
    assert.equal(result.order, "-1", "[k6-recap] native recap.css order was not applied");
    assert.equal(result.hasLegacyGlobal, false, "[k6-recap] legacy __pinkieRecap global leaked");

    // 「展开」 and 「收起」 must never be shown at the same time.
    const visibleButtons = await page.evaluate(() => {
      const actions = document.querySelector(".laolao-startup-home__recap-actions");
      if (!actions) {
        return null;
      }
      return Array.from(actions.querySelectorAll("button"))
        .filter(
          (btn) =>
            getComputedStyle(btn).display !== "none" && btn.getBoundingClientRect().width > 0,
        )
        .map((btn) => (btn.textContent ?? "").trim());
    });
    assert.ok(visibleButtons, "[k6-recap] .laolao-startup-home__recap-actions not found");
    assert.equal(
      visibleButtons.length,
      1,
      `[k6-recap] expected exactly 1 visible recap action, got ${JSON.stringify(visibleButtons)}`,
    );
    assert.equal(
      visibleButtons[0],
      "展开",
      `[k6-recap] expected the visible recap action to be "展开", got "${visibleButtons[0]}"`,
    );

    const border = await page.evaluate(() => {
      const root = document.documentElement;
      const isNight =
        root.hasAttribute("data-pinkie-night") || root.getAttribute("data-theme-mode") === "dark";
      const recap = document.querySelector(".laolao-startup-home__recap");
      if (!isNight || !recap) {
        return { isNight, recapFound: Boolean(recap) };
      }
      const style = getComputedStyle(recap);
      const parse = (value) => {
        if (value === "transparent") {
          return [0, 0, 0, 0];
        }
        const match =
          /^rgba?\(\s*([\d.]+)[\s,]+([\d.]+)[\s,]+([\d.]+)(?:\s*[,/]\s*([\d.]+%?))?\s*\)$/.exec(
            value,
          );
        if (!match) {
          return null;
        }
        const rawAlpha = match[4];
        const alpha =
          rawAlpha === undefined
            ? 1
            : rawAlpha.endsWith("%")
              ? Number.parseFloat(rawAlpha) / 100
              : Number.parseFloat(rawAlpha);
        return [Number(match[1]), Number(match[2]), Number(match[3]), alpha];
      };
      const composite = ([r, g, b, a], [br, bg, bb]) => [
        r * a + br * (1 - a),
        g * a + bg * (1 - a),
        b * a + bb * (1 - a),
      ];
      const luminance = (rgb) => {
        const [r, g, b] = rgb.map((channel) => {
          const s = channel / 255;
          return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
        });
        return 0.2126 * r + 0.7152 * g + 0.0722 * b;
      };
      const borderColor = style.borderTopColor;
      const backgroundColor = style.backgroundColor;
      const borderRgba = parse(borderColor);
      const backgroundRgba = parse(backgroundColor);
      if (!borderRgba || !backgroundRgba) {
        return { isNight, recapFound: true, borderColor, backgroundColor, contrast: null };
      }
      // Translucent colors are composited over the dark page base #1c1c1a; the
      // border paints over the card background (background-clip: border-box).
      const background = composite(backgroundRgba, [0x1c, 0x1c, 0x1a]);
      const borderRgb = composite(borderRgba, background);
      const l1 = luminance(borderRgb);
      const l2 = luminance(background);
      const contrast = (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
      return { isNight, recapFound: true, borderColor, backgroundColor, contrast };
    });
    if (border.isNight) {
      assert.ok(border.recapFound, "[k6-recap] recap card missing for night border check");
      assert.ok(
        typeof border.contrast === "number",
        `[k6-recap] could not parse recap colors: border=${border.borderColor} background=${border.backgroundColor}`,
      );
      assert.ok(
        border.contrast >= 3,
        `[k6-recap] night recap border contrast ${border.contrast.toFixed(2)}:1 < 3.0:1 (border=${border.borderColor} background=${border.backgroundColor})`,
      );
    } else {
      console.log("[k6-recap] Not in night mode; skipping recap border contrast check");
    }
  },
});
