// K6: workbench .ipynb view (ported from laolao-workbench-notebook.js, now installed
// from main.ts via workbench-notebook-boot.ts).
//
// Pinkie mode only. The script waits for a real chat view (history rendered, splash
// gone), opens the real workbench through its「工作台」button and then opens a notebook
// through window.__pinkieWorkbench.open(path), the same path a click in the explorer
// takes: openFile -> loadTab (pinkie.fs.read, .ipynb -> kind "notebook") -> activate ->
// ensureNotebook() -> window.__pinkieNotebook.open(host, path) -> pinkie.nb.load. It then
// checks the bar, the markdown + code cells, their outputs, 重启内核 and the computed
// styles from styles/workbench-notebook.css in light and dark.
//
// Legacy files stay unrequested: unlike the head-injected legacy scripts,
//   laolao-workbench-notebook.js
//   laolao-workbench-notebook.css
// are not in laolao-head.fragment.html. laolao-workbench.js:ensureNotebook()
// lazy-loads them (as #pk-nb-style / #pk-nb-script) only when window.__pinkieNotebook
// is absent, and the native boot installs it at main.ts boot, so opening a notebook
// must short-circuit. Any request is still answered with an empty 200 and recorded;
// the script fails if one happened, if a <script>/<link> for them is in the DOM,
// unless window.Pinkie.workbenchNotebook is published natively and unless
// window.__pinkieNotebook is a non-configurable accessor that silently ignores a late
// assignment.
import { captureShots } from "./lib.mjs";

const BLOCKED_RE = /\/laolao-workbench-notebook\.(?:js|css)(?:\?|$)/;
const NOTEBOOK_KEY = "__pinkieNotebook";
const WORKBENCH_KEY = "__pinkieWorkbench";
const WORKSPACE = "/mock/workspace";
const NOTEBOOK_PATH = `${WORKSPACE}/sales-analysis.ipynb`;
const now = Date.now();
const sessionKey = "agent:project:dashboard:current";
const LAST_REPLY = "笔记本已经跑完：季度平均 144，增长 42.5%。";

const samplePayload = {
  path: NOTEBOOK_PATH,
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

// What pinkie.fs.read hands loadTab: the raw .ipynb text (it only checks kind === "text").
const notebookText = JSON.stringify({
  nbformat: 4,
  nbformat_minor: 5,
  metadata: {},
  cells: samplePayload.cells.map((cell) => ({
    cell_type: cell.cellType,
    source: cell.source,
    metadata: {},
    ...(cell.cellType === "code"
      ? { execution_count: cell.executionCount, outputs: cell.outputs }
      : {}),
  })),
});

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
      workspaceDir: WORKSPACE,
      managedSkillsDir: "/mock/skills",
      skills: [],
    },
    "pinkie.session.lineage": { children: {}, states: {}, away: {} },
    "pinkie.session.title.metadata": { rows: {} },
    // The workbench closes every tab when pinkie.fs.status reports a new root
    // (the gateway mock answers unknown methods with {} = root undefined), so
    // give it a stable root and only open the notebook after it was adopted.
    "pinkie.fs.status": {
      root: WORKSPACE,
      workspaceRoot: WORKSPACE,
      name: "workspace",
      bound: true,
      agentId: "project",
    },
    "pinkie.fs.list": { entries: [] },
    "pinkie.fs.read": {
      ok: true,
      kind: "text",
      content: notebookText,
      eol: "lf",
      size: notebookText.length,
      mtimeMs: now - 60_000,
      readOnly: false,
    },
    "pinkie.nb.load": { ok: true, ...samplePayload },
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

let blocked = new Set();

async function assertNoLegacy(page, stage) {
  if (blocked.size !== 0) {
    throw new Error(`${stage}: legacy notebook files were fetched: ${[...blocked].join(", ")}`);
  }
  const tags = await page
    .locator(
      'script[src*="laolao-workbench-notebook"], link[href*="laolao-workbench-notebook"], #pk-nb-style, #pk-nb-script',
    )
    .count();
  if (tags) {
    throw new Error(`${stage}: ${tags} legacy notebook <script>/<link> element(s) in the DOM`);
  }
}

const requestPath = (request) =>
  request?.params && typeof request.params === "object" ? request.params.path : undefined;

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
  async setup({ page, gateway, theme }) {
    // The workbench only shows for agent:(project|learning|unrestricted):* keys taken
    // from ?session=, so load the chat route with it.
    await page.goto(new URL(`chat?session=${encodeURIComponent(sessionKey)}`, page.url()).href);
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
    await page.waitForFunction(
      (key) =>
        typeof globalThis[key]?.open === "function" && typeof globalThis[key]?.rpc === "function",
      WORKBENCH_KEY,
      { timeout: 30_000 },
    );
    await assertNoLegacy(page, "boot");

    const native = await page.evaluate((key) => {
      const descriptor = Object.getOwnPropertyDescriptor(globalThis, key);
      const api = globalThis[key];
      let lateWriteThrew = false;
      try {
        globalThis[key] = { open: () => null, render: () => null };
      } catch {
        lateWriteThrew = true;
      }
      return {
        pinkie: Boolean(api) && globalThis.Pinkie?.workbenchNotebook === api,
        open: typeof api?.open === "function",
        accessor: Boolean(
          descriptor && descriptor.configurable === false && typeof descriptor.get === "function",
        ),
        lateWriteThrew,
        lateWriteIgnored: globalThis[key] === api,
      };
    }, NOTEBOOK_KEY);
    if (!native.pinkie || !native.open) {
      throw new Error("window.Pinkie.workbenchNotebook was not published by the cle-core module");
    }
    if (!native.accessor) {
      throw new Error("window.__pinkieNotebook is not a non-configurable accessor");
    }
    if (native.lateWriteThrew || !native.lateWriteIgnored) {
      throw new Error("a late window.__pinkieNotebook assignment was not silently ignored");
    }

    // Open the real workbench pane, and wait until it adopted the mocked root.
    const reopen = page.locator(".pk-wb-reopen");
    await reopen.waitFor({ timeout: 30_000 });
    await reopen.click();
    await page
      .locator(".pk-wb-welcome__sub")
      .filter({ hasText: `项目文件夹 · ${WORKSPACE}` })
      .waitFor({ timeout: 30_000 });

    // The real open path: openFile -> loadTab -> ensureNotebook -> __pinkieNotebook.open.
    await page.evaluate(({ key, path }) => globalThis[key].open(path, { pinned: true }), {
      key: WORKBENCH_KEY,
      path: NOTEBOOK_PATH,
    });

    const host = page.locator(".pk-wb-preview .pk-nb-host");
    await host.locator(".pk-nb-bar").waitFor({ state: "visible", timeout: 30_000 });
    await host.locator(".pk-nb-cells").waitFor();
    await host.locator(".pk-nb-restart").filter({ hasText: "重启内核" }).waitFor();

    const reads = (await gateway.getRequests("pinkie.fs.read")).filter(
      (request) => requestPath(request) === NOTEBOOK_PATH,
    );
    if (!reads.length) {
      throw new Error(`the workbench did not read ${NOTEBOOK_PATH} through pinkie.fs.read`);
    }
    const loads = await gateway.getRequests("pinkie.nb.load");
    if (!loads.some((request) => requestPath(request) === NOTEBOOK_PATH)) {
      throw new Error(
        `pinkie.nb.load was not called for ${NOTEBOOK_PATH}: ${JSON.stringify(loads.map(requestPath))}`,
      );
    }

    const cellCount = await host.locator(".pk-nb-cells > .pk-nb-cell").count();
    if (cellCount !== samplePayload.cells.length) {
      throw new Error(`expected ${samplePayload.cells.length} cells, got ${cellCount}`);
    }
    const mdCells = host.locator(".pk-nb-cells > .pk-nb-cell.is-md");
    const mdCount = await mdCells.count();
    if (mdCount !== 1) {
      throw new Error(`expected 1 markdown cell, got ${mdCount}`);
    }
    // Cell sources live in <textarea class="pk-nb-input">; getByText() does not match a
    // textarea's value, so read it with inputValue().
    const expectSource = async (cell, label, expected) => {
      const input = cell.locator("textarea.pk-nb-input");
      await input.waitFor({ state: "visible" });
      const value = await input.inputValue();
      if (!value.includes(expected)) {
        throw new Error(
          `${label} source: expected ${JSON.stringify(expected)} in ${JSON.stringify(value)}`,
        );
      }
    };
    await expectSource(mdCells.first(), "markdown cell", "销量分析");
    const codeCells = host.locator(".pk-nb-cells > .pk-nb-cell:not(.is-md)");
    const codeCount = await codeCells.count();
    if (codeCount !== 2) {
      throw new Error(`expected 2 code cells, got ${codeCount}`);
    }
    await expectSource(codeCells.nth(0), "first code cell", "total = sum(quarters)");
    await expectSource(codeCells.nth(1), "second code cell", "growth = quarters[-1]");
    await codeCells.nth(0).locator(".pk-nb-stream").filter({ hasText: "576" }).waitFor();
    await codeCells.nth(0).locator(".pk-nb-result").filter({ hasText: "144.0" }).waitFor();
    await codeCells.nth(1).locator(".pk-nb-result").filter({ hasText: "'42.5%'" }).waitFor();

    const styles = await page.evaluate(() => {
      const pick = (selector, props) => {
        const node = document.querySelector(`.pk-wb-preview ${selector}`);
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
        cell: pick(".pk-nb-cell:not(.is-md)", ["display"]),
        mdRun: pick(".pk-nb-cell.is-md .pk-nb-run", ["visibility"]),
        // Cell 0 is the markdown cell, so scope each input to its cell kind: code cells
        // are 12.5px, markdown cells 13px. Textarea font-family is not asserted: legacy
        // laolao-platform-surface.css forces the UI font onto every textarea with forced
        // priority until the skin injections retire. The result <pre> keeps monospace.
        input: pick(".pk-nb-cell:not(.is-md) .pk-nb-input", [
          "font-size",
          "border-radius",
          "padding",
          "tab-size",
          "color",
        ]),
        mdInput: pick(".pk-nb-cell.is-md .pk-nb-input", ["font-size", "border-radius"]),
        result: pick(".pk-nb-cell:not(.is-md) .pk-nb-result", [
          "font-family",
          "font-size",
          "white-space",
          "border-radius",
        ]),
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
    expectStyle("input padding", styles.input?.padding, "9px 11px");
    expectStyle("input tab-size", styles.input?.["tab-size"], "4");
    expectStyle("result font-size", styles.result?.["font-size"], "12px");
    expectStyle("result white-space", styles.result?.["white-space"], "pre-wrap");
    expectStyle("result border-radius", styles.result?.["border-radius"], "7px");
    if (!styles.result?.["font-family"]?.includes("ui-monospace")) {
      throw new Error(`result font-family is not monospace: ${styles.result?.["font-family"]}`);
    }
    expectStyle("restart cursor", styles.restart?.cursor, "pointer");
    expectStyle("restart border-radius", styles.restart?.["border-radius"], "7px");
    expectStyle("markdown input font-size", styles.mdInput?.["font-size"], "13px");
    expectStyle("markdown input border-radius", styles.mdInput?.["border-radius"], "8px");
    if (theme === "dark") {
      expectStyle("night host background", styles.host?.["background-color"], "rgb(36, 28, 49)");
      expectStyle("night title color", styles.title?.color, "rgb(255, 232, 243)");
      expectStyle("night code input color", styles.input?.color, "rgb(255, 232, 243)");
    } else if (
      styles.title?.color === "rgb(255, 232, 243)" ||
      styles.host?.["background-color"] === "rgb(36, 28, 49)" ||
      styles.input?.color === "rgb(255, 232, 243)"
    ) {
      throw new Error("light theme picked up the night notebook colors");
    }

    // ensureNotebook() ran on the real open path and must have short-circuited.
    await assertNoLegacy(page, "open");
    await page.waitForTimeout(300);
  },
});
