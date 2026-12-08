// K6: workbench .ipynb view (ported from laolao-workbench-notebook.js, now installed
// from main.ts via workbench-notebook-boot.ts).
//
// Pinkie mode only. The script mounts a visible panel container on the chat route
// and renders a sample notebook (markdown + Python code cell with output) through
// window.__pinkieNotebook.render, then checks the bar, the cells, 重启内核 and
// the computed styles from styles/workbench-notebook.css in light and dark.
//
// Legacy injection blocked (17:32 rule): every request for
//   laolao-workbench-notebook.js
//   laolao-workbench-notebook.css
// is answered with an empty 200, so the view in the shot is drawn by the cle-core
// module. The script fails unless both files were requested and blocked, unless
// window.Pinkie.workbenchNotebook is published natively and unless
// window.__pinkieNotebook is a non-configurable accessor.
import { captureShots } from "./lib.mjs";

const BLOCKED = ["laolao-workbench-notebook.js", "laolao-workbench-notebook.css"];
const BLOCKED_RE = /\/laolao-workbench-notebook\.(?:js|css)(?:\?|$)/;
const NOTEBOOK_KEY = "__pinkieNotebook";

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

let blocked = new Set();

await captureShots({
  name: "k6-workbench-notebook",
  route: "chat",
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
  async setup({ page, theme }) {
    await page.locator("#laolao-session-manager").waitFor({ timeout: 30_000 });
    await page.waitForLoadState("load");

    const missing = BLOCKED.filter((file) => !blocked.has(file));
    if (missing.length) {
      throw new Error(`legacy injection not requested/blocked: ${missing.join(", ")}`);
    }
    const native = await page.evaluate((key) => {
      const descriptor = Object.getOwnPropertyDescriptor(globalThis, key);
      const api = globalThis[key];
      return {
        pinkie: globalThis.Pinkie?.workbenchNotebook === api,
        render: typeof api?.render === "function",
        accessor: Boolean(
          descriptor && descriptor.configurable === false && typeof descriptor.get === "function",
        ),
      };
    }, NOTEBOOK_KEY);
    if (!native.pinkie || !native.render) {
      throw new Error("window.Pinkie.workbenchNotebook was not published by the cle-core module");
    }
    if (!native.accessor) {
      throw new Error("window.__pinkieNotebook is not a non-configurable accessor");
    }

    if (theme === "dark") {
      await page.locator("html[data-pinkie-night]").waitFor({ state: "attached" });
    }

    await page.evaluate(
      ({ key, payload }) => {
        const panel = document.createElement("div");
        panel.id = "pk-nb-shot-panel";
        Object.assign(panel.style, {
          position: "fixed",
          top: "72px",
          right: "24px",
          bottom: "24px",
          width: "min(760px, calc(100vw - 48px))",
          zIndex: "2147483000",
          borderRadius: "12px",
          overflow: "hidden",
          boxShadow: "0 12px 40px rgba(0, 0, 0, 0.18)",
        });
        const host = document.createElement("div");
        host.className = "pk-nb-host";
        panel.append(host);
        document.body.append(panel);
        globalThis[key].render(host, payload);
      },
      { key: NOTEBOOK_KEY, payload: samplePayload },
    );

    const host = page.locator("#pk-nb-shot-panel .pk-nb-host");
    await host.locator(".pk-nb-bar").waitFor();
    await host.locator(".pk-nb-cells").waitFor();
    await host.locator(".pk-nb-restart").filter({ hasText: "重启内核" }).waitFor();
    const cellCount = await host.locator(".pk-nb-cells > .pk-nb-cell").count();
    if (cellCount !== samplePayload.cells.length) {
      throw new Error(`expected ${samplePayload.cells.length} cells, got ${cellCount}`);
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
    expectStyle("restart cursor", styles.restart?.cursor, "pointer");
    expectStyle("restart border-radius", styles.restart?.["border-radius"], "7px");
    if (!styles.input?.["font-family"]?.includes("ui-monospace")) {
      throw new Error(`input font-family is not monospace: ${styles.input?.["font-family"]}`);
    }
    if (theme === "dark") {
      expectStyle("night host background", styles.host?.["background-color"], "rgb(36, 28, 49)");
      expectStyle("night title color", styles.title?.color, "rgb(255, 232, 243)");
    } else if (styles.title?.color === "rgb(255, 232, 243)") {
      throw new Error("light theme picked up the night title color");
    }

    await page.waitForTimeout(300);
  },
});
