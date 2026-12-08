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
  async setup({ page }) {
    await page.route(/\/laolao-recap\.js(?:\?|$)/, (route) =>
      route.fulfill({ status: 200, contentType: "application/javascript", body: "" }),
    );
    await page.route(/\/laolao-recap\.css(?:\?|$)/, (route) =>
      route.fulfill({ status: 200, contentType: "text/css", body: "" }),
    );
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
  },
});
