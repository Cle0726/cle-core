// K6 PR screenshots: native ui/src/styles/boot/741-tool-rows.css and
// ui/src/styles/boot/740-learning-library.css replace the laolao injected stylesheets.
// Both injected stylesheets are served empty, so only the bundled styles apply.
import assert from "node:assert/strict";
import { captureShots } from "./lib.mjs";

if ((process.env.SHOTS_MODE || "pinkie") !== "pinkie") {
  console.log("[k6-learning-library-tool-rows-css] skip: SHOTS_MODE is not pinkie");
  process.exit(0);
}

const SESSION_KEY = "agent:learning:css-shot";
const FINAL_REPLY =
  "查到了：上海明天多云转小雨，气温 9–14°C，东北风 3 级，降水概率约 70%。出门记得带伞，早晚偏凉，加件外套更稳妥。";

const DAY_TR_READ = "#2f7fe0";
const NIGHT_TR_READ = "#8ec0ff";
const DAY_LIB_ACCENT = "#b65381";
const NIGHT_LIB_ACCENT = "#e6a6c7";

let blockedToolRowsCss = 0;
let blockedLearningLibraryCss = 0;

const emptyCss = { status: 200, contentType: "text/css", body: "" };

const t0 = Date.parse("2026-12-08T09:00:00.000Z");

const messages = [
  {
    role: "user",
    content: [{ type: "text", text: "帮我查一下上海明天的天气，要不要带伞？" }],
    timestamp: t0,
  },
  {
    role: "assistant",
    content: [
      { type: "text", text: "好的，我先搜一下上海明天的天气预报。" },
      {
        type: "toolCall",
        id: "call_weather_1",
        name: "web_search",
        arguments: { query: "上海 明天 天气预报", count: 5 },
      },
    ],
    stopReason: "toolUse",
    timestamp: t0 + 2_000,
  },
  {
    role: "toolResult",
    toolCallId: "call_weather_1",
    toolName: "web_search",
    content:
      "1. 上海天气预报：明天多云转小雨，9～14℃，东北风3级\n2. 中央气象台：上海 12月9日 降水概率 70%",
    isError: false,
    timestamp: t0 + 4_000,
  },
  {
    role: "assistant",
    content: [{ type: "text", text: FINAL_REPLY }],
    model: "claude-sonnet-5",
    provider: "anthropic",
    stopReason: "stop",
    timestamp: t0 + 6_000,
  },
];

await captureShots({
  name: "k6-learning-library-tool-rows-css",
  route: "chat",
  widths: [1440, 820],
  async prepare({ page }) {
    await page.route("**/laolao-tool-rows.css*", (route) => {
      blockedToolRowsCss += 1;
      return route.fulfill(emptyCss);
    });
    await page.route("**/laolao-learning-library.css*", (route) => {
      blockedLearningLibraryCss += 1;
      return route.fulfill(emptyCss);
    });
  },
  scenario: {
    sessionKey: SESSION_KEY,
    assistantName: "Pinkie",
    historyMessages: messages,
    models: [{ id: "claude-sonnet-5", name: "Claude Sonnet 5", provider: "anthropic" }],
    methodResponses: {
      "skills.status": {
        workspaceDir: "/mock/workspace",
        managedSkillsDir: "/mock/skills",
        skills: [],
      },
      "pinkie.session.lineage": { children: {}, states: {}, away: {} },
      "pinkie.session.title.metadata": { rows: {} },
      "sessions.list": {
        sessions: [
          {
            key: SESSION_KEY,
            agentId: "learning",
            kind: "direct",
            label: "上海明天天气",
            displayName: "上海明天天气",
            model: "claude-sonnet-5",
            modelProvider: "anthropic",
            updatedAt: t0 + 6_000,
          },
        ],
      },
    },
  },
  async setup({ page }) {
    await page
      .getByText(FINAL_REPLY, { exact: false })
      .first()
      .waitFor({ state: "visible", timeout: 30_000 });
    await page
      .locator("#laolao-splash")
      .waitFor({ state: "hidden", timeout: 10_000 })
      .catch(() => {});

    assert.ok(blockedToolRowsCss >= 1, "laolao-tool-rows.css was never requested/blocked");
    assert.ok(
      blockedLearningLibraryCss >= 1,
      "laolao-learning-library.css was never requested/blocked",
    );

    await page.locator("details.pinkie-process").first().waitFor({ timeout: 30_000 });
    await page.evaluate(() => {
      for (const d of document.querySelectorAll("details.pinkie-process")) {
        d.open = true;
      }
    });

    const probe = await page.evaluate(() => {
      const parseAlpha = (color) => {
        const m = /\(([^)]*)\)/.exec(color);
        if (!m) {
          return Number.NaN;
        }
        const inner = m[1].trim();
        if (inner.includes("/")) {
          return Number.parseFloat(inner.split("/")[1]);
        }
        const parts = inner.split(/[\s,]+/).filter(Boolean);
        if (color.startsWith("rgba") && parts.length === 4) {
          return Number.parseFloat(parts[3]);
        }
        return 1;
      };

      const proc = document.querySelector("details.pinkie-process");
      const procStyle = getComputedStyle(proc);
      const trRead = procStyle.getPropertyValue("--tr-read").trim().toLowerCase();
      const trFg = procStyle.getPropertyValue("--tr-fg").trim();

      // Resolve --tr-mute to a concrete color so its alpha can be read.
      const muteProbe = document.createElement("span");
      muteProbe.style.color = "var(--tr-mute)";
      proc.append(muteProbe);
      const trMuteResolved = getComputedStyle(muteProbe).color;
      muteProbe.remove();

      // Library probe: reuse a real .pinkie-library if present, else a hidden temporary one.
      const existing = document.querySelector(".pinkie-library");
      let libAccent;
      if (existing) {
        libAccent = getComputedStyle(existing).getPropertyValue("--lib-accent").trim();
      }
      const libProbe = document.createElement("div");
      libProbe.className = "pinkie-library";
      libProbe.hidden = true;
      document.body.append(libProbe);
      const libProbeStyle = getComputedStyle(libProbe);
      if (!libAccent) {
        libAccent = libProbeStyle.getPropertyValue("--lib-accent").trim();
      }
      const libHiddenDisplay = libProbeStyle.display;
      libProbe.remove();

      return {
        trRead,
        trFg,
        trMuteResolved,
        trMuteAlpha: parseAlpha(trMuteResolved),
        libAccent: libAccent.toLowerCase(),
        libHiddenDisplay,
        probesLeft: document.querySelectorAll(".pinkie-library[hidden]:not([id])").length,
      };
    });

    assert.ok(probe.trRead, "--tr-read is empty on details.pinkie-process");
    assert.ok(
      [DAY_TR_READ, NIGHT_TR_READ].includes(probe.trRead),
      `unexpected --tr-read: ${probe.trRead}`,
    );
    assert.ok(probe.trFg, "--tr-fg is empty on details.pinkie-process");

    const dark = probe.trRead === NIGHT_TR_READ;
    if (dark) {
      assert.ok(
        probe.trMuteAlpha >= 0.53,
        `--tr-mute alpha ${probe.trMuteAlpha} < 0.53 (${probe.trMuteResolved})`,
      );
    }

    assert.equal(
      probe.libAccent,
      dark ? NIGHT_LIB_ACCENT : DAY_LIB_ACCENT,
      "--lib-accent does not match native learning-library.css",
    );
    assert.equal(probe.libHiddenDisplay, "none", ".pinkie-library[hidden] is not display:none");

    console.log(
      `[k6-learning-library-tool-rows-css] ${dark ? "night" : "day"} ok: ` +
        `blocked tool-rows=${blockedToolRowsCss} library=${blockedLearningLibraryCss}, ` +
        `--tr-read=${probe.trRead}, --tr-mute=${probe.trMuteResolved}, --lib-accent=${probe.libAccent}`,
    );
  },
});
