import assert from "node:assert/strict";
import { captureShots } from "./lib.mjs";

if ((process.env.SHOTS_MODE || "pinkie") !== "pinkie") {
  console.log("[k6-whiteboard] Skipping: requires SHOTS_MODE=pinkie");
  process.exit(0);
}

// Whiteboard only activates for thinking-mode sessions (agent:thinking:*).
const SESSION_KEY = "agent:thinking:wb-shot";
const USER_TEXT = "把刚才聊的产品架构灵感整理到白板上。";
const ASSISTANT_TEXT = "已经把核心模块便签、流程方框和连线整理到白板，随时可以点开继续拖动编辑。";
const API_METHODS = ["open", "close", "toggle", "isOpen", "exportPng", "allowed"];
const now = Date.now();

const scenario = {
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
    "pinkie.session.lineage": { children: {}, states: {}, away: {} },
    "pinkie.session.title.metadata": { rows: {} },
    "sessions.list": {
      sessions: [
        {
          key: SESSION_KEY,
          agentId: "thinking",
          kind: "direct",
          label: "产品架构头脑风暴",
          displayName: "产品架构头脑风暴",
          model: "gpt-5.5",
          modelProvider: "openai",
          updatedAt: now,
        },
      ],
    },
    "pinkie.whiteboard.get": {
      ok: true,
      rev: 1,
      items: [
        {
          id: "n1",
          kind: "note",
          x: 120,
          y: 120,
          w: 200,
          h: 120,
          color: "sun",
          text: "核心目标\n统一事件流与状态模型",
          by: "user",
          rev: 1,
          updatedAt: now,
        },
        {
          id: "b1",
          kind: "box",
          x: 400,
          y: 120,
          w: 220,
          h: 120,
          label: "原生控制面",
          by: "pinkie",
          rev: 1,
          updatedAt: now,
        },
        {
          id: "l1",
          kind: "link",
          from: "n1",
          to: "b1",
          label: "驱动",
          by: "pinkie",
          rev: 1,
          updatedAt: now,
        },
        {
          id: "i1",
          kind: "ink",
          color: "#2F5FD0",
          points: [
            [150, 290],
            [220, 315],
            [310, 285],
            [410, 310],
          ],
          by: "user",
          rev: 1,
          updatedAt: now,
        },
      ],
    },
    "pinkie.whiteboard.apply": { ok: true, items: [] },
  },
};

await captureShots({
  name: "k6-whiteboard",
  route: "chat",
  scenario,
  widths: [1440, 820],
  async setup({ page }) {
    // Block only this PR's legacy whiteboard assets so the native module has to carry the UI.
    await page.route(/\/laolao-whiteboard\.js(?:\?|$)/, (route) =>
      route.fulfill({ status: 200, contentType: "application/javascript", body: "" }),
    );
    await page.route(/\/laolao-whiteboard\.css(?:\?|$)/, (route) =>
      route.fulfill({ status: 200, contentType: "text/css", body: "" }),
    );

    await page.addInitScript(() => {
      try {
        localStorage.setItem("laolao:active-mode", "thinking");
        localStorage.setItem("laolao.workspaceMode.v1", "thinking");
      } catch {
        // Storage may be unavailable on about:blank; the attribute below still applies.
      }
      const markThinking = () => {
        document.documentElement?.setAttribute("data-laolao-mode", "thinking");
      };
      markThinking();
      document.addEventListener("readystatechange", () => {
        if (document.readyState === "interactive") {
          markThinking();
        }
      });
    });

    await page.reload();

    await page.getByText(ASSISTANT_TEXT).first().waitFor({ state: "visible", timeout: 30_000 });
    await page
      .locator("#laolao-splash")
      .waitFor({ state: "hidden", timeout: 15_000 })
      .catch(() => {});

    const api = await page.evaluate((methods) => {
      const wb = window.Pinkie?.whiteboard;
      if (!wb) {
        return null;
      }
      return {
        frozen: Object.isFrozen(wb),
        missing: methods.filter((key) => typeof wb[key] !== "function"),
      };
    }, API_METHODS);
    assert.ok(api, "window.Pinkie.whiteboard should be installed");
    assert.equal(api.frozen, true, "window.Pinkie.whiteboard should be frozen");
    assert.deepEqual(api.missing, [], "window.Pinkie.whiteboard should expose the full API");

    const entry = page.locator(".pk-whiteboard-entry").first();
    await entry.waitFor({ state: "visible", timeout: 15_000 });
    try {
      await entry.click({ timeout: 5_000 });
    } catch {
      await entry.dispatchEvent("click");
    }

    const dialog = page.locator('.pk-whiteboard[role="dialog"]').first();
    await dialog.waitFor({ state: "visible", timeout: 10_000 });
    await dialog
      .locator('svg [data-id="n1"]')
      .first()
      .waitFor({ state: "attached", timeout: 10_000 });

    const state = await page.evaluate(() => {
      const root = document.querySelector('.pk-whiteboard[role="dialog"]');
      const bar = root?.querySelector(".pk-whiteboard__bar");
      return {
        isOpen: window.Pinkie?.whiteboard?.isOpen?.() ?? null,
        hasNote: Boolean(root?.querySelector('svg [data-id="n1"]')),
        hasBox: Boolean(root?.querySelector('svg [data-id="b1"]')),
        barDisplay: bar ? getComputedStyle(bar).display : null,
      };
    });
    assert.equal(state.isOpen, true, "whiteboard should report open");
    assert.equal(state.hasNote, true, "note n1 should render in the whiteboard svg");
    assert.equal(state.hasBox, true, "box b1 should render in the whiteboard svg");
    assert.equal(
      state.barDisplay,
      "flex",
      "native whiteboard.css should style .pk-whiteboard__bar with legacy CSS blocked",
    );
  },
});
