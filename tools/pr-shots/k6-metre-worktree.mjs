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
  async setup({ page, width, theme }) {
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
    // Measure the list the capture actually paints, after the skin and its fonts load.
    const rowSelector =
      width > 1100
        ? "#laolao-session-manager .session-row-host:visible"
        : ".session-row-host:visible";
    await page.locator(`html[data-theme-mode="${theme}"]`).waitFor();
    await page.locator("#laolao-splash").waitFor({ state: "hidden", timeout: 30000 });
    await page
      .locator(`${rowSelector} .pk-ml-wt__branch`)
      .filter({ hasText: "login-blue" })
      .first()
      .waitFor();
    await page.evaluate(() => document.fonts.ready.then(() => true));
    const measure = () =>
      page.locator(`${rowSelector} .pk-ml-wt__branch`).evaluateAll((nodes) =>
        nodes.map((n) => {
          const link = n.closest(".sidebar-recent-session__link");
          const name = link?.querySelector(":scope > .sidebar-recent-session__name");
          const clip = n.closest(".pk-ml-wt");
          const box = n.getBoundingClientRect();
          const clipBox = clip ? clip.getBoundingClientRect() : box;
          // scrollWidth/clientWidth are integer CSS pixels. A subpixel shortfall
          // can already paint an ellipsis; measure the text range and all clips.
          const range = document.createRange();
          range.selectNodeContents(n);
          const text = range.getBoundingClientRect();
          let right = box.right;
          let left = box.left;
          for (let a = n.parentElement; a; a = a.parentElement) {
            if (getComputedStyle(a).overflowX !== "visible") {
              const rect = a.getBoundingClientRect();
              right = Math.min(right, rect.right);
              left = Math.max(left, rect.left);
            }
            if (a === link) {
              break;
            }
          }
          const dir = clip?.querySelector(".pk-ml-wt__dir");
          const sep = clip?.querySelector(".pk-ml-wt__sep");
          const label = clip?.querySelector(".pk-ml-wt__text");
          if (!dir?.firstChild || !sep || !label) {
            throw new Error("missing project or separator on a two-part worktree label");
          }
          const bounds = label.getBoundingClientRect();
          const onLine = (element) => {
            const rect = element.getBoundingClientRect();
            return (
              rect.height > 0 &&
              rect.width > 0 &&
              rect.bottom > Math.max(bounds.top, clipBox.top) + 1 &&
              rect.top < Math.min(bounds.bottom, clipBox.bottom) - 1
            );
          };
          const dirBox = dir.getBoundingClientRect();
          const visibleWidth = Math.max(
            0,
            Math.min(dirBox.right, bounds.right, clipBox.right) -
              Math.max(dirBox.left, bounds.left, clipBox.left),
          );
          const projectText = dir.textContent ?? "";
          const chars = Array.from(projectText);
          const prefix = document.createRange();
          prefix.setStart(dir.firstChild, 0);
          prefix.setEnd(dir.firstChild, chars.slice(0, 5).join("").length);
          const all = document.createRange();
          all.selectNodeContents(dir);
          const context = document.createElement("canvas").getContext("2d");
          context.font = getComputedStyle(dir).font;
          const required = prefix.getBoundingClientRect().width + context.measureText("…").width;
          const full = visibleWidth >= all.getBoundingClientRect().width - 0.01;
          return {
            text: n.textContent,
            project: projectText,
            projectVisible: onLine(dir),
            separatorVisible: onLine(sep),
            projectReadable: full || (chars.length > 5 && visibleWidth >= required - 0.01),
            branchVisible: onLine(n),
            visibleWidth,
            required,
            tip: clip ? clip.dataset.pinkieTooltip || "" : "",
            titled: clip
              ? Number(clip.hasAttribute("title")) + clip.querySelectorAll("[title]").length
              : -1,
            cut: text.right > right + 0.01 || text.left < left - 0.01,
            nameWidth: name ? Math.round(name.getBoundingClientRect().width) : -1,
            linkWidth: link ? Math.round(link.getBoundingClientRect().width) : -1,
            labelWidth: Math.round(clipBox.width),
            branchWidth: Math.round(n.scrollWidth),
          };
        }),
      );
    let rows = await measure();
    let stable = 0;
    for (let frame = 0; frame < 120 && stable < 4; frame++) {
      await page.evaluate(
        () =>
          new Promise((resolve) => {
            requestAnimationFrame(resolve);
          }),
      );
      const next = await measure();
      stable = JSON.stringify(rows) === JSON.stringify(next) ? stable + 1 : 0;
      rows = next;
    }
    if (stable < 4) {
      throw new Error("worktree rows never settled before capture");
    }
    console.log(`k6-metre-worktree ${width} (settled): ${JSON.stringify(rows)}`);
    if (rows.length === 0) {
      throw new Error("no native .pk-ml-wt__branch on a visible row");
    }
    const short = rows.find((row) => row.text === "login-blue");
    if (!short || short.cut || !short.branchVisible) {
      throw new Error(`short branch missing or truncated at ${width}: ${JSON.stringify(short)}`);
    }
    for (const row of rows) {
      if (
        (row.projectVisible && !row.projectReadable) ||
        row.projectVisible !== row.separatorVisible
      ) {
        throw new Error(
          `partial project or stranded separator at ${width}: ${JSON.stringify(row)}`,
        );
      }
    }
    if (width > 1100) {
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
