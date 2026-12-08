// K6: workbench .ipynb view (ported from laolao-workbench-notebook.js, now installed
// from main.ts via workbench-notebook-boot.ts).
//
// Pinkie mode only. The script waits for a real chat view (history rendered, splash
// gone), mounts a framed panel on the chat route and renders a sample notebook
// (markdown + Python code cells with output) through window.__pinkieNotebook.render,
// then checks the bar, the cells, 重启内核, the panel framing and the computed
// styles from styles/workbench-notebook.css in light and dark.
//
// Legacy files stay unrequested: unlike the head-injected legacy scripts,
//   laolao-workbench-notebook.js
//   laolao-workbench-notebook.css
// are not in laolao-head.fragment.html. laolao-workbench.js:ensureNotebook()
// lazy-loads them only when window.__pinkieNotebook is absent, and the native boot
// installs it at main.ts boot, so they must never be fetched. Any request is still
// answered with an empty 200 and recorded; the script fails if one happened, if a
// <script>/<link> for them is in the DOM, unless window.Pinkie.workbenchNotebook is
// published natively and unless window.__pinkieNotebook is a non-configurable
// accessor that silently ignores a late assignment.
import { captureShots } from "./lib.mjs";

const BLOCKED_RE = /\/laolao-workbench-notebook\.(?:js|css)(?:\?|$)/;
const NOTEBOOK_KEY = "__pinkieNotebook";
const now = Date.now();
const sessionKey = "agent:project:dashboard:current";
const LAST_REPLY = "笔记本已经跑完：季度平均 144，增长 42.5%。";

const scenario = {
  assistantName: "Pinkie",
  sessionKey,
  models: [{ provider: "openai", id: "gpt-5.5", name: "GPT-5.5" }],
  historyMessages: [
    {
      role: "user",
      content: [{ type: "text", text: "帮我跑一下 sales-analysis.ipynb。" }],
      timestamp: now - 130_000,
    },
    {
      role: "assistant",
      model: "gpt-5.5",
      provider: "openai",
      content: [{ type: "text", text: LAST_REPLY }],
      stopReason: "stop",
      timestamp: now - 120_000,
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
      count: 1,
      defaults: { model: "gpt-5.5", modelProvider: "openai", contextTokens: null },
      path: "",
      ts: now,
      sessions: [
        {
          key: sessionKey,
          agentId: "project",
          kind: "direct",
          label: "销量分析",
          displayName: "销量分析",
          model: "gpt-5.5",
          modelProvider: "openai",
          lastMessagePreview: LAST_REPLY,
          updatedAt: now,
        },
      ],
    },
  },
};

const samplePayload = {
  path: "/Users/pinkie/Projects/demo/sales-analysis.ipynb",
  cells: [
    {
      cellType: "markdown",
      source: "# 销量分析\n先读入季度数据，再算一下总和。",
    },
    {
      cellType: "code",
      source:
        "quarters = [120, 135, 150, 171]\ntotal = sum(quarters)\nprint(total)\ntotal / len(quarters)",
      executionCount: 3,
      outputs: [
        { output_type: "stream", name: "stdout", text: "576\n" },
        { output_type: "execute_result", data: { "text/plain": "144.0" } },
      ],
    },
    {
      cellType: "code",
      source: 'growth = quarters[-1] / quarters[0] - 1\nf"{growth:.1%}"',
      executionCount: 4,
      outputs: [{ output_type: "execute_result", data: { "text/plain": "'42.5%'" } }],
    },
  ],
};

// Clear of the topbar and the right-side mode rail at desktop width; centered below it.
const panelFrame = (width) =>
  width >= 1200
    ? { top: "68px", right: "84px", bottom: "24px", width: "min(760px, calc(100vw - 120px))" }
    : {
        top: "68px",
        left: "50%",
        bottom: "24px",
        width: "min(720px, calc(100vw - 48px))",
        transform: "translateX(-50%)",
      };

let blocked = new Set();

async function assertNoLegacy(page, stage) {
  if (blocked.size) {
    throw new Error(`${stage}: legacy notebook files were fetched: ${[...blocked].join(", ")}`);
  }
  const tags = await page
    .locator('script[src*="laolao-workbench-notebook"], link[href*="laolao-workbench-notebook"]')
    .count();
  if (tags) {
    throw new Error(`${stage}: ${tags} legacy notebook <script>/<link> element(s) in the DOM`);
  }
}

await captureShots({
  name: "k6-workbench-notebook",
  route: "chat",
  scenario,
  widths: [1440, 820],
  async prepare({ page }) {
    blocked = new Set();
    await page.route(BLOCKED_RE, (route) => {
      const file = new URL(route.request().url()).pathname.split("/").pop();
      blocked.add(file);
      return route.fulfill({
        status: 200,
        contentType: file.endsWith(".css") ? "text/css" : "text/javascript",
        body: "",
      });
    });
  },
  async setup({ page, theme, width }) {
    await page.getByText(LAST_REPLY, { exact: true }).first().waitFor({ timeout: 30_000 });
    await page.waitForFunction(
      () =>
        [...document.querySelectorAll("#laolao-splash, .laolao-splash")].every(
          (node) => node.getClientRects().length === 0 || getComputedStyle(node).display === "none",
        ) && !document.documentElement.hasAttribute("data-laolao-mode-pending"),
      undefined,
      { timeout: 30_000 },
    );
    await page.waitForLoadState("load");
    if (theme === "dark") {
      await page.locator("html[data-pinkie-night]").waitFor({ state: "attached" });
    }
    await assertNoLegacy(page, "boot");

    const native = await page.evaluate((key) => {
      const descriptor = Object.getOwnPropertyDescriptor(globalThis, key);
      const api = globalThis[key];
      let lateWriteThrew = false;
      try {
        globalThis[key] = { render: () => null };
      } catch {
        lateWriteThrew = true;
      }
      return {
        pinkie: Boolean(api) && globalThis.Pinkie?.workbenchNotebook === api,
        render: typeof api?.render === "function",
        accessor: Boolean(
          descriptor && descriptor.configurable === false && typeof descriptor.get === "function",
        ),
        lateWriteThrew,
        lateWriteIgnored: globalThis[key] === api,
      };
    }, NOTEBOOK_KEY);
    if (!native.pinkie || !native.render) {
      throw new Error("window.Pinkie.workbenchNotebook was not published by the cle-core module");
    }
    if (!native.accessor) {
      throw new Error("window.__pinkieNotebook is not a non-configurable accessor");
    }
    if (native.lateWriteThrew || !native.lateWriteIgnored) {
      throw new Error("a late window.__pinkieNotebook assignment was not silently ignored");
    }

    await page.evaluate(
      ({ key, payload, frame }) => {
        const panel = document.createElement("div");
        panel.id = "pk-nb-shot-panel";
        Object.assign(panel.style, {
          position: "fixed",
          zIndex: "2147483000",
          borderRadius: "12px",
          overflow: "hidden",
          boxShadow: "0 12px 40px rgba(0, 0, 0, 0.18)",
          ...frame,
        });
        const host = document.createElement("div");
        host.className = "pk-nb-host";
        panel.append(host);
        document.body.append(panel);
        globalThis[key].render(host, payload);
      },
      { key: NOTEBOOK_KEY, payload: samplePayload, frame: panelFrame(width) },
    );

    const host = page.locator("#pk-nb-shot-panel .pk-nb-host");
    await host.locator(".pk-nb-bar").waitFor();
    await host.locator(".pk-nb-cells").waitFor();
    await host.locator(".pk-nb-restart").filter({ hasText: "重启内核" }).waitFor();
    const cellCount = await host.locator(".pk-nb-cells > .pk-nb-cell").count();
    if (cellCount !== samplePayload.cells.length) {
      throw new Error(`expected ${samplePayload.cells.length} cells, got ${cellCount}`);
    }

    const framing = await page.evaluate(() => {
      const rect = document.getElementById("pk-nb-shot-panel").getBoundingClientRect();
      const topbar = [...document.querySelectorAll("header.topbar, .topbar")].find(
        (node) => node.getClientRects().length && getComputedStyle(node).visibility !== "hidden",
      );
      return {
        left: rect.left,
        right: rect.right,
        top: rect.top,
        bottom: rect.bottom,
        width: rect.width,
        vw: innerWidth,
        vh: innerHeight,
        topbarBottom: topbar ? topbar.getBoundingClientRect().bottom : 0,
      };
    });
    if (
      framing.left < 0 ||
      framing.right > framing.vw ||
      framing.top < 0 ||
      framing.bottom > framing.vh ||
      framing.width < 320
    ) {
      throw new Error(`notebook panel clipped offscreen: ${JSON.stringify(framing)}`);
    }
    if (framing.top < framing.topbarBottom) {
      throw new Error(`notebook panel covers the topbar: ${JSON.stringify(framing)}`);
    }
    if (width >= 1200 && framing.vw - framing.right < 84) {
      throw new Error(`notebook panel overlaps the right mode rail: ${JSON.stringify(framing)}`);
    }
    if (width < 1200 && Math.abs(framing.left - (framing.vw - framing.right)) > 1) {
      throw new Error(`notebook panel is not centered: ${JSON.stringify(framing)}`);
    }

    const styles = await page.evaluate(() => {
      const pick = (selector, props) => {
        const node = document.querySelector(`#pk-nb-shot-panel ${selector}`);
        if (!node) {
          return null;
        }
        const computed = getComputedStyle(node);
        return Object.fromEntries(props.map((prop) => [prop, computed.getPropertyValue(prop)]));
      };
      return {
        host: pick(".pk-nb-host", ["display", "flex-direction", "background-color"]),
        bar: pick(".pk-nb-bar", ["display", "align-items", "font-size"]),
        title: pick(".pk-nb-title", ["font-weight", "color"]),
        cells: pick(".pk-nb-cells", ["overflow-y"]),
        cell: pick(".pk-nb-cell", ["display"]),
        mdRun: pick(".pk-nb-cell.is-md .pk-nb-run", ["visibility"]),
        input: pick(".pk-nb-input", ["font-family", "font-size", "border-radius"]),
        result: pick(".pk-nb-result", ["white-space", "border-radius"]),
        restart: pick(".pk-nb-restart", ["cursor", "border-radius"]),
      };
    });
    const expectStyle = (label, actual, expected) => {
      if (actual !== expected) {
        throw new Error(
          `${label}: expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}`,
        );
      }
    };
    expectStyle("host display", styles.host?.display, "flex");
    expectStyle("host flex-direction", styles.host?.["flex-direction"], "column");
    expectStyle("bar display", styles.bar?.display, "flex");
    expectStyle("bar align-items", styles.bar?.["align-items"], "center");
    expectStyle("bar font-size", styles.bar?.["font-size"], "12px");
    expectStyle("title font-weight", styles.title?.["font-weight"], "620");
    expectStyle("cells overflow-y", styles.cells?.["overflow-y"], "auto");
    expectStyle("cell display", styles.cell?.display, "flex");
    expectStyle("markdown run visibility", styles.mdRun?.visibility, "hidden");
    expectStyle("input font-size", styles.input?.["font-size"], "12.5px");
    expectStyle("input border-radius", styles.input?.["border-radius"], "8px");
    expectStyle("result white-space", styles.result?.["white-space"], "pre-wrap");
    expectStyle("result border-radius", styles.result?.["border-radius"], "7px");
    expectStyle("restart cursor", styles.restart?.cursor, "pointer");
    expectStyle("restart border-radius", styles.restart?.["border-radius"], "7px");
    if (!styles.input?.["font-family"]?.includes("ui-monospace")) {
      throw new Error(`input font-family is not monospace: ${styles.input?.["font-family"]}`);
    }
    if (theme === "dark") {
      expectStyle("night host background", styles.host?.["background-color"], "rgb(36, 28, 49)");
      expectStyle("night title color", styles.title?.color, "rgb(255, 232, 243)");
    } else if (
      styles.title?.color === "rgb(255, 232, 243)" ||
      styles.host?.["background-color"] === "rgb(36, 28, 49)"
    ) {
      throw new Error("light theme picked up the night notebook colors");
    }

    await assertNoLegacy(page, "render");
    await page.waitForTimeout(300);
  },
});
