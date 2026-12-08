import assert from "node:assert/strict";
import { captureShots } from "./lib.mjs";

if ((process.env.SHOTS_MODE || "pinkie") !== "pinkie") {
  console.log("[k6-handoff-bootstrap] Skipping: requires SHOTS_MODE=pinkie");
  process.exit(0);
}

const now = Date.now();
const sessionKey = "agent:metre:handoff:shot";
const userText = "帮我核对切换模式后的工作区状态。";
const assistantText = "已接续切换至 Metre 模式，工作区状态正常。";

const scenario = {
  sessionKey,
  assistantName: "Pinkie",
  models: [{ provider: "openai", id: "gpt-5.5", name: "GPT-5.5" }],
  historyMessages: [
    {
      role: "user",
      content: [{ type: "text", text: userText }],
      timestamp: now - 60_000,
    },
    {
      role: "assistant",
      content: [{ type: "text", text: assistantText }],
      model: "gpt-5.5",
      provider: "openai",
      timestamp: now - 30_000,
    },
  ],
  methodResponses: {
    "skills.status": {
      workspaceDir: "/mock/workspace",
      managedSkillsDir: "/mock/skills",
      skills: [],
    },
    "pinkie.guard.metreStatus": { locked: false, required: false, unlocked: true },
    "pinkie.session.lineage": { children: {}, states: {}, away: {} },
    "pinkie.session.title.metadata": { rows: {} },
    "sessions.list": {
      sessions: [
        {
          key: sessionKey,
          agentId: "metre",
          kind: "direct",
          label: "模式切换接续",
          displayName: "模式切换接续",
          model: "gpt-5.5",
          modelProvider: "openai",
          updatedAt: now,
        },
      ],
    },
  },
};

let interceptedJs = 0;

async function prepare({ page }) {
  interceptedJs = 0;
  await page.route("**/laolao-handoff-bootstrap.js*", async (route) => {
    interceptedJs += 1;
    await route.fulfill({ status: 200, contentType: "application/javascript", body: "" });
  });
  await page.addInitScript(() => {
    localStorage.setItem("laolao:active-mode", "metre");
    localStorage.setItem("laolao.workspaceMode.v1", "metre");
    sessionStorage.setItem("laolao:mode-handoff", JSON.stringify({ mode: "metre", progress: 82 }));

    // addInitScript runs before HTML parsing, so documentElement can still be null here.
    // Only write when the value differs, otherwise the attribute observer below re-fires forever.
    const applyMode = () => {
      const root = document.documentElement;
      if (root && root.getAttribute("data-laolao-mode") !== "metre") {
        root.setAttribute("data-laolao-mode", "metre");
      }
    };
    applyMode();
    document.addEventListener("readystatechange", () => {
      if (document.readyState === "interactive") {
        applyMode();
      }
    });
    // lib.mjs registers its own init script after prepare() and resets the active mode to
    // "project"; restore Metre once parsing is done so later readers see the handoff target.
    document.addEventListener("DOMContentLoaded", () => {
      localStorage.setItem("laolao:active-mode", "metre");
      localStorage.setItem("laolao.workspaceMode.v1", "metre");
      applyMode();
    });

    const readSplash = () => {
      const splash = document.getElementById("laolao-splash");
      if (!splash) {
        return null;
      }
      return {
        bootstrapped: splash.dataset.handoffBootstrapped ?? null,
        hasMetreClass: splash.classList.contains("is-mode-progress--metre"),
        eyebrow: (splash.querySelector(".laolao-splash__eyebrow")?.textContent || "").trim(),
        title: (splash.querySelector(".laolao-splash__title")?.textContent || "").trim(),
        waiting: (document.getElementById("laolao-splash-message")?.textContent || "").trim(),
        percentage: (document.getElementById("laolao-splash-percentage")?.textContent || "").trim(),
      };
    };

    const snapshotKey = Symbol.for("k6.handoffSnapshot");
    const lastSnapshotKey = Symbol.for("k6.handoffLastSnapshot");
    window[snapshotKey] = null;
    window[lastSnapshotKey] = null;
    window[Symbol.for("k6.handoffRead")] = readSplash;

    // Lock the first full handoff snapshot so laolao-splash.js advancing the bar to 100%
    // cannot overwrite it. Keep the latest bootstrapped read as a fallback in case the
    // percentage moves within the same frame before the observer microtask runs.
    const capture = () => {
      applyMode();
      if (window[snapshotKey]) {
        return;
      }
      const snap = readSplash();
      if (snap?.bootstrapped !== "1") {
        return;
      }
      window[lastSnapshotKey] = snap;
      if (snap.title === "Metre" && snap.percentage === "82%") {
        window[snapshotKey] = snap;
        observer.disconnect();
      }
    };

    // Observe document itself: it is a valid Node before documentElement exists.
    const observer = new MutationObserver(capture);
    observer.observe(document, {
      childList: true,
      subtree: true,
      attributes: true,
      characterData: true,
    });
    document.addEventListener("readystatechange", capture);
    capture();
  });
}

async function setup({ page }) {
  await page
    .locator('html[data-laolao-mode="metre"]')
    .waitFor({ state: "attached", timeout: 30_000 });
  // The handoff flag routes to the Metre Mode Home (laolao-startup-home.js), which hides the
  // chat thread, so wait for the home composer instead of the assistant message.
  await page.locator("#laolao-session-manager").waitFor({ state: "attached", timeout: 30_000 });
  await page.locator("#laolao-splash").waitFor({ state: "hidden", timeout: 30_000 });
  await page
    .locator(".agent-chat__input textarea")
    .first()
    .waitFor({ state: "visible", timeout: 30_000 });

  const snapshot = await page.evaluate(() => {
    const stored = window[Symbol.for("k6.handoffSnapshot")];
    if (stored) {
      return stored;
    }
    const last = window[Symbol.for("k6.handoffLastSnapshot")];
    if (last) {
      return last;
    }
    const read = window[Symbol.for("k6.handoffRead")];
    return typeof read === "function" ? read() : null;
  });
  const detail = `snapshot=${JSON.stringify(snapshot)}`;

  assert.ok(
    interceptedJs >= 1,
    `legacy laolao-handoff-bootstrap.js should be blocked (intercepted ${interceptedJs})`,
  );
  assert.ok(snapshot, `handoff splash snapshot should be captured (${detail})`);
  assert.equal(snapshot.bootstrapped, "1", detail);
  assert.equal(snapshot.hasMetreClass, true, detail);
  assert.equal(snapshot.eyebrow, "切换模式", detail);
  assert.equal(snapshot.title, "Metre", detail);
  assert.equal(snapshot.waiting, "正在打开…", detail);
  assert.equal(snapshot.percentage, "82%", detail);
}

await captureShots({
  name: "k6-handoff-bootstrap",
  route: "chat",
  scenario,
  widths: [1440, 820],
  prepare,
  setup,
});
