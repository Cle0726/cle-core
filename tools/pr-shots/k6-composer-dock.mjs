import { captureShots } from "./lib/capture-shots.mjs";

if ((process.env.SHOTS_MODE || "pinkie") !== "pinkie") {
  console.log("[k6-composer-dock] Skipping: requires SHOTS_MODE=pinkie");
  process.exit(0);
}

const SESSION_KEY = "agent:project:dock-shot";
const USER_TEXT = "检查一下输入框挂件的槽位调度。";
const ASSISTANT_REPLY =
  "原生输入框浮动槽位调度已就绪，运行态与工作态挂件可共享预留空间而不遮挡按钮。";
const now = Date.now();

const scenario = {
  sessionKey: SESSION_KEY,
  assistantName: "Pinkie",
  messages: [
    {
      role: "user",
      content: [{ type: "text", text: USER_TEXT }],
      timestamp: now - 60_000,
    },
    {
      role: "assistant",
      content: [{ type: "text", text: ASSISTANT_REPLY }],
      timestamp: now - 30_000,
    },
  ],
  methods: {
    "sessions.list": {
      sessions: [
        {
          key: SESSION_KEY,
          label: "输入框挂件调度",
          updatedAt: now - 30_000,
          lastMessagePreview: ASSISTANT_REPLY,
        },
      ],
    },
    "skills.status": { skills: [] },
    "pinkie.session.lineage": { sessionKey: SESSION_KEY, parent: null, children: [] },
    "pinkie.session.title.metadata": {
      sessionKey: SESSION_KEY,
      title: "输入框挂件调度",
      source: "auto",
    },
  },
};

await captureShots({
  name: "k6-composer-dock",
  route: "chat",
  scenario,
  widths: [1440, 820],
  async setup({ page }) {
    await page.route(/\/laolao-composer-dock\.js(?:\?|$)/, (route) =>
      route.fulfill({ status: 200, contentType: "application/javascript", body: "" }),
    );
    await page.reload();

    await page.getByText(ASSISTANT_REPLY).first().waitFor({ state: "visible" });
    await page
      .locator("#laolao-splash")
      .waitFor({ state: "hidden" })
      .catch(() => {});

    const api = await page.evaluate(() => {
      const dock = window["__pinkieComposerDock"];
      return {
        exists: Boolean(dock),
        frozen: Boolean(dock) && Object.isFrozen(dock),
        track: typeof dock?.track,
        schedule: typeof dock?.schedule,
      };
    });
    if (!api.exists) {
      throw new Error("[k6-composer-dock] window.__pinkieComposerDock is missing");
    }
    if (api.frozen !== true) {
      throw new Error("[k6-composer-dock] window.__pinkieComposerDock is not frozen");
    }
    if (api.track !== "function" || api.schedule !== "function") {
      throw new Error(
        `[k6-composer-dock] unexpected API shape: track=${api.track}, schedule=${api.schedule}`,
      );
    }

    const probe = await page.evaluate(async () => {
      const dock = window["__pinkieComposerDock"];
      const shell = document.querySelector(".agent-chat__composer-shell");
      if (!shell) {
        return { shell: false, attr: null, space: "" };
      }
      const nextFrame = () =>
        new Promise((resolve) => {
          requestAnimationFrame(() => {
            requestAnimationFrame(() => resolve());
          });
        });
      const el = document.createElement("div");
      el.setAttribute("data-k6-dock-probe", "");
      Object.assign(el.style, {
        position: "fixed",
        left: "0",
        bottom: "0",
        width: "1px",
        height: "32px",
        visibility: "hidden",
        pointerEvents: "none",
      });
      document.body.appendChild(el);
      try {
        dock.track("run", el, true);
        await nextFrame();
        return {
          shell: true,
          attr: shell.getAttribute("data-pinkie-composer-dock"),
          space: getComputedStyle(shell).getPropertyValue("--pinkie-composer-dock-space").trim(),
        };
      } finally {
        dock.track("run", null, true);
        el.remove();
        await nextFrame();
      }
    });
    if (!probe.shell) {
      throw new Error("[k6-composer-dock] .agent-chat__composer-shell not found");
    }
    if (probe.attr === null) {
      throw new Error("[k6-composer-dock] composer shell missing data-pinkie-composer-dock");
    }
    if (!(Number.parseFloat(probe.space) > 0)) {
      throw new Error(
        `[k6-composer-dock] --pinkie-composer-dock-space not set (got "${probe.space}")`,
      );
    }
  },
});
