// K6 wire-18: window.__laolaoSidebar published by app-sidebar (sidebar-publish.ts).
//
// Legacy injection blocked: every request for laolao-sidebar.js is answered with an
// empty 200, so the handle in the shot can only come from the cle-core component.
// The script fails unless the file was requested+blocked, the handle exposes
// gwRequest/navigateSession, gwRequest reaches the mocked gateway, and
// navigateSession(key) switches the open chat to the other session.
import { captureShots } from "./lib.mjs";

const now = Date.now();
const keyA = "agent:main:wire18-a";
const keyB = "agent:main:wire18-b";
const BLOCKED_RE = /\/laolao-sidebar\.js(?:\?|$)/;

const row = (key, label, updatedAt) => ({
  key,
  agentId: "main",
  kind: "direct",
  label,
  displayName: label,
  model: "gpt-5.5",
  modelProvider: "openai",
  lastMessagePreview: label,
  updatedAt,
});

const scenario = {
  assistantName: "Pinkie",
  sessionKey: keyA,
  models: [{ provider: "openai", id: "gpt-5.5", name: "GPT-5.5" }],
  historyMessages: [
    {
      role: "user",
      content: [{ type: "text", text: "帮我看看今天还有什么没做完。" }],
      timestamp: now - 60_000,
    },
    {
      role: "assistant",
      model: "gpt-5.5",
      provider: "openai",
      content: [{ type: "text", text: "好的，我先把今天的待办列出来。" }],
      stopReason: "stop",
      timestamp: now - 50_000,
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
      count: 2,
      defaults: { model: "gpt-5.5", modelProvider: "openai", contextTokens: null },
      path: "",
      ts: now,
      sessions: [row(keyA, "会话A", now), row(keyB, "会话B", now - 1000)],
    },
  },
};

await captureShots({
  name: "k6-sidebar-publish",
  route: "chat",
  scenario,
  widths: [1440],
  // run 48056239523: #laolao-session-manager is built only by laolao-sidebar.js:2038
  // (PinkieSessionList.render), which this script blocks, so wait for the native row.
  ready: ".sidebar-recent-session--active",
  async setup({ page }) {
    let blocked = false;
    await page.route(BLOCKED_RE, (route) => {
      blocked = true;
      return route.fulfill({ status: 200, contentType: "text/javascript", body: "" });
    });
    await page.goto(new URL(`chat?session=${encodeURIComponent(keyA)}`, page.url()).href);
    await page
      .getByText("好的，我先把今天的待办列出来。", { exact: true })
      .first()
      .waitFor({ timeout: 30_000 });
    if (!blocked) {
      throw new Error("legacy laolao-sidebar.js was not requested/blocked");
    }

    const shape = await page.evaluate(() => {
      const h = globalThis["__laolaoSidebar"];
      return {
        gw: typeof h?.gwRequest,
        nav: typeof h?.navigateSession,
        connected: h?.connected === true,
      };
    });
    if (shape.gw !== "function" || shape.nav !== "function" || !shape.connected) {
      throw new Error(`__laolaoSidebar not published by cle-core: ${JSON.stringify(shape)}`);
    }

    const reply = await page.evaluate(async () => {
      try {
        const res = await globalThis["__laolaoSidebar"].gwRequest("sessions.list", {});
        return { ok: true, count: res?.sessions?.length ?? null };
      } catch (err) {
        return { ok: false, error: String(err) };
      }
    });
    if (!reply.ok || reply.count !== 2) {
      throw new Error(`gwRequest did not reach the gateway: ${JSON.stringify(reply)}`);
    }

    await page.evaluate((key) => globalThis["__laolaoSidebar"].navigateSession(key), keyB);
    await page.waitForFunction((key) => decodeURIComponent(location.search).includes(key), keyB, {
      timeout: 30_000,
    });
    // The shot must show the switch itself, not only the URL.
    const activeRow = page
      .locator(".sidebar-recent-session--active .sidebar-recent-session__name")
      .first();
    await activeRow.waitFor({ timeout: 30_000 });
    const active = await activeRow.textContent();
    if (active?.trim() !== "会话B") {
      throw new Error(`active row after navigateSession: ${active}`);
    }
    await page.waitForTimeout(400);
  },
});
