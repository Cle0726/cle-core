// K6: Metre sidebar session rows show their worktree as "folder · branch"
// (ported from laolao-metre-worktree.js, now wired into app-sidebar.ts).
import { captureShots } from "./lib.mjs";

// Short titles on the two worktree rows: the tag only takes room the title leaves over
// (and hides below 6ch), so long titles in a narrow sidebar would hide it by design.
const now = Date.now();
const sessionKey = "agent:metre:dashboard:current";

const scenario = {
  assistantName: "Pinkie",
  sessionKey,
  models: [{ provider: "openai", id: "gpt-5.5", name: "GPT-5.5" }],
  historyMessages: [
    {
      role: "user",
      content: [{ type: "text", text: "把登录页改成蓝色主题。" }],
      timestamp: now - 4000,
    },
    {
      role: "assistant",
      model: "gpt-5.5",
      provider: "openai",
      content: [{ type: "text", text: "好的，我在单独的工作树里改。" }],
      stopReason: "stop",
      timestamp: now - 2000,
    },
  ],
  methodResponses: {
    "skills.status": {
      workspaceDir: "/mock/workspace",
      managedSkillsDir: "/mock/skills",
      skills: [],
    },
    // Pinkie mode: the mode switcher derives Metre from agent:metre:* keys, and
    // metre-lock would send a locked Metre back to chat.
    "pinkie.guard.metreStatus": { locked: false, required: false, unlocked: true },
    "pinkie.session.lineage": { children: {}, states: {}, away: {} },
    "pinkie.session.title.metadata": { rows: {} },
    "sessions.list": {
      count: 3,
      defaults: { model: "gpt-5.5", modelProvider: "openai", contextTokens: null },
      path: "",
      ts: now,
      sessions: [
        {
          key: sessionKey,
          agentId: "metre",
          kind: "direct",
          label: "登录页",
          displayName: "登录页",
          lastMessagePreview: "好的，我在单独的工作树里改。",
          model: "gpt-5.5",
          modelProvider: "openai",
          updatedAt: now,
        },
        {
          key: "agent:metre:dashboard:refactor",
          agentId: "metre",
          kind: "direct",
          label: "重连",
          displayName: "重连",
          lastMessagePreview: "重连退避加上抖动。",
          updatedAt: now - 60_000,
        },
        {
          key: "agent:metre:dashboard:notes",
          agentId: "metre",
          kind: "direct",
          label: "日常笔记",
          displayName: "日常笔记",
          lastMessagePreview: "今天的笔记。",
          updatedAt: now - 120_000,
        },
      ],
    },
    "worktrees.list": {
      worktrees: [
        {
          name: "pinkie-web",
          path: "/mock/worktrees/pinkie-web",
          branch: "login-blue",
          ownerKind: "session",
          ownerId: sessionKey,
        },
        {
          name: "cle-core",
          path: "/mock/worktrees/cle-core",
          branch: "refactor/gateway-reconnect-backoff-and-jitter",
          ownerKind: "session",
          ownerId: "agent:metre:dashboard:refactor",
        },
      ],
    },
  },
};

await captureShots({
  name: "k6-metre-worktree",
  route: "chat",
  scenario,
  async setup({ page, width }) {
    // Blocked legacy injection files (200, empty body): laolao-metre-worktree.js and
    // laolao-metre-worktree.css. The tag in the shot can then only come from the native
    // app-sidebar wiring (both share the .pk-ml-wt markup).
    await page.route(/\/laolao-metre-worktree\.(?:js|css)(?:\?|$)/, (route) =>
      route.fulfill({
        status: 200,
        contentType: route.request().url().includes(".css") ? "text/css" : "text/javascript",
        body: "",
      }),
    );
    // captureShots seeds project mode; this init script runs after it, so the
    // reload boots straight into Metre (the only mode the worktree tag shows in).
    await page.addInitScript(() => {
      localStorage.setItem("laolao:active-mode", "metre");
      localStorage.setItem("laolao.workspaceMode.v1", "metre");
      // The parsed <html> replaces the pre-parse one, so set the mode once parsing is done
      // ("interactive" fires before module scripts run). Pinkie mode's own boot keeps it.
      const markMetre = () => document.documentElement?.setAttribute("data-laolao-mode", "metre");
      markMetre();
      document.addEventListener("readystatechange", () => {
        if (document.readyState === "interactive") {
          markMetre();
        }
      });
    });
    await page.reload();
    await page.locator('html[data-laolao-mode="metre"]').waitFor({ state: "attached" });
    // Below 1100px the sidebar is a drawer; open it so the rows are in the shot.
    if (width < 1100) {
      const toggle = page.locator(".topbar-nav-toggle").first();
      if (await toggle.isVisible()) {
        await toggle.click();
      }
    }
    // At 1440 the Pinkie skin's legacy list repaints the rows in #laolao-session-manager and
    // hides the native .sidebar-recent-sessions; the legacy list asks window.PinkieMetreWorktree
    // (now the native bridge) to tag them. Only wait on rows that are actually on screen.
    await page.locator(".session-row-host:visible").first().waitFor({ state: "visible" });
    await page
      .locator(".session-row-host:visible .pk-ml-wt__text")
      .filter({ hasText: "login-blue" })
      .first()
      .waitFor({ state: "visible", timeout: 30_000 });
    // Coordinator 12-08: above 1100px a branch that fits is shown in full (never "login-bl…"),
    // and the session name keeps at least 3em. Only a branch longer than the whole row
    // (the fixture's refactor/gateway-reconnect-backoff-and-jitter) may ellipsize.
    // "cut" compares against the .pk-ml-wt clip box, not the branch's own scroll box.
    // kx13 23:15Z: the list repaints after setup (run 48164685361 logged linkWidth
    // 182 -> 128 at 1440 and 202 -> 179 at 820). Measuring here caught the pre-repaint
    // DOM and was a false green: the final screenshot showed `p · login-bl…`.
    // Wait for the splash to settle, then re-read twice a frame apart and assert the
    // settled DOM matches what the screenshot will capture.
    await page.locator("#laolao-splash").waitFor({ state: "hidden", timeout: 30000 });
    const measure = () =>
      page.locator(".session-row-host:visible .pk-ml-wt__branch").evaluateAll((nodes) =>
        nodes.map((n) => {
          const link = n.closest(".sidebar-recent-session__link");
          const name = link?.querySelector(":scope > .sidebar-recent-session__name");
          const clip = n.closest(".pk-ml-wt");
          const box = n.getBoundingClientRect();
          const clipBox = clip ? clip.getBoundingClientRect() : box;
          return {
            text: n.textContent,
            tip: clip ? clip.dataset.pinkieTooltip || "" : "",
            titled: clip
              ? Number(clip.hasAttribute("title")) + clip.querySelectorAll("[title]").length
              : -1,
            cut: n.scrollWidth > n.clientWidth + 0.5 || box.right > clipBox.right + 0.5,
            nameWidth: name ? Math.round(name.getBoundingClientRect().width) : -1,
            linkWidth: link ? Math.round(link.getBoundingClientRect().width) : -1,
            labelWidth: Math.round(clipBox.width),
            branchWidth: Math.round(n.scrollWidth),
          };
        }),
      );
    let rows = await measure();
    await page.evaluate(
      () =>
        new Promise((resolve) => {
          requestAnimationFrame(() => resolve());
        }),
    );
    const settled = await measure();
    if (JSON.stringify(rows) !== JSON.stringify(settled)) {
      console.log(`k6-metre-worktree ${width}: still repainting, re-reading after another frame`);
      rows = await measure();
    }
    console.log(`k6-metre-worktree ${width} (settled): ${JSON.stringify(rows)}`);
    if (rows.length === 0) {
      throw new Error("no native .pk-ml-wt__branch on a visible row");
    }
    if (width > 1100) {
      const short = rows.find((row) => row.text === "login-blue");
      if (!short) {
        throw new Error(`no visible login-blue row at ${width}: ${JSON.stringify(rows)}`);
      }
      if (short.cut) {
        throw new Error(`branch name truncated at ${width}: ${JSON.stringify(short)}`);
      }
      for (const row of rows) {
        // Coordinator 13:1x: hover uses data-pinkie-tooltip only, never a native title.
        if (row.titled !== 0) {
          throw new Error(`native title on the worktree tag at ${width}: ${JSON.stringify(row)}`);
        }
        if (!row.tip.endsWith(`，分支 ${row.text}`)) {
          throw new Error(`tooltip lacks the full branch at ${width}: ${JSON.stringify(row)}`);
        }
        if (row.nameWidth < 30) {
          throw new Error(`session name squeezed out at ${width}: ${JSON.stringify(row)}`);
        }
      }
    }
  },
});
