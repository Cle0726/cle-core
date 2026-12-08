// PR #572（N18 权限档位）截图脚本：metre-web 实壳里内置引擎 / 外部引擎各拍日、夜，
// 程序化断言两种引擎下都没有 .pk-perm-note 说明文字，外部引擎下仍保留档位芯片。
// 直接起 apps/metre-web 的 Vite dev server，挂真实 <metre-app>（零网关 mock 层，只注入
// execApprovalsGateway 假端口）。截图只写到 --out（默认系统临时目录），不进仓库。
import { mkdir } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { chromium } from "playwright";
import { createServer } from "vite";

const index = process.argv.indexOf("--out");
const output = path.resolve(
  index < 0 ? path.join(os.tmpdir(), "pr-shots-572") : process.argv[index + 1],
);
await mkdir(output, { recursive: true });

const engines = [
  { id: "built-in", label: "内置", kind: "built-in", available: true, models: [] },
  { id: "codex", label: "Codex", kind: "external-adapter", available: true, models: [] },
];
const cases = [
  { name: "built-in", engineId: "built-in", expectRuntimeChip: false },
  { name: "external", engineId: "codex", expectRuntimeChip: true },
];

const server = await createServer({
  root: "apps/metre-web",
  server: { host: "127.0.0.1", port: 0 },
});
await server.listen();
const browser = await chromium.launch({ headless: true });
try {
  for (const engine of cases) {
    for (const theme of ["light", "dark"]) {
      const page = await browser.newPage({
        viewport: { width: 1280, height: 800 },
        locale: "zh-CN",
        colorScheme: theme,
      });
      try {
        await page.goto(server.resolvedUrls.local[0]);
        await page.evaluate(
          async ({ themeName, engineId, engineList }) => {
            const base = location.pathname.endsWith("/")
              ? location.pathname
              : location.pathname + "/";
            await new Promise((resolve, reject) => {
              const link = document.createElement("link");
              link.rel = "stylesheet";
              link.href = base + "src/styles/<redacted>s.css";
              link.addEventListener("load", () => resolve(undefined));
              link.addEventListener("error", () =>
                reject(new Error("<redacted>s.css failed to load")),
              );
              document.head.append(link);
            });
            document.documentElement.setAttribute("data-theme", themeName);
            await import(base + "src/components/metre-app.ts");
            document.body.replaceChildren();
            document.body.style.margin = "0";
            const snapshot = {
              hash: "pr-shots-572",
              file: { version: 1, agents: { metre: { security: "full", ask: "off" } } },
            };
            const app = document.createElement("metre-app");
            app.model = {
              sessions: [{ key: "s1", label: "示例会话" }],
              connection: "connected",
              selectedKey: "s1",
              theme: themeName,
              locked: false,
              lockStatus: {
                locked: false,
                required: false,
                unlocked: true,
                lockedUntil: 0,
                configured: false,
              },
              engineMenuState: {
                engines: engineList,
                selectedEngineId: engineId,
                selectedModelId: null,
              },
              safety: {
                lockPort: {},
                approvalPort: {},
                approvalThreadId: "s1",
                execApprovalsGateway: { get: async () => snapshot, set: async () => snapshot },
                runtimePolicy: { maxRuntimeMode: "full-access" },
              },
            };
            document.body.append(app);
            await app.updateComplete;
          },
          { themeName: theme, engineId: engine.engineId, engineList: engines },
        );
        // <metre-perm-chips> 嵌在 <metre-app> 的 shadow DOM（可能再嵌一层）里，递归穿透查找。
        const handle = await page.waitForFunction(
          () => {
            const find = (root, selector) => {
              const hit = root.querySelector(selector);
              if (hit) {
                return hit;
              }
              for (const el of root.querySelectorAll("*")) {
                if (el.shadowRoot) {
                  const inner = find(el.shadowRoot, selector);
                  if (inner) {
                    return inner;
                  }
                }
              }
              return null;
            };
            const chips = find(document, "metre-perm-chips");
            return chips?.shadowRoot?.querySelector(".pk-perm-chip") ? true : null;
          },
          undefined,
          { timeout: 30_000 },
        );
        await handle.dispose();
        await page.waitForTimeout(200);
        const result = await page.evaluate(() => {
          const find = (root, selector) => {
            const hit = root.querySelector(selector);
            if (hit) {
              return hit;
            }
            for (const el of root.querySelectorAll("*")) {
              if (el.shadowRoot) {
                const inner = find(el.shadowRoot, selector);
                if (inner) {
                  return inner;
                }
              }
            }
            return null;
          };
          const chips = find(document, "metre-perm-chips");
          return {
            hasLevelChip: chips.shadowRoot.querySelector('[data-chip-id="level"]') !== null,
            hasRuntimeChip:
              chips.shadowRoot.querySelector('[data-chip-id="runtime-mode"]') !== null,
            noteCount: chips.shadowRoot.querySelectorAll(".pk-perm-note").length,
          };
        });
        const problems = [];
        if (!result.hasLevelChip) {
          problems.push("缺少档位芯片");
        }
        if (result.hasRuntimeChip !== engine.expectRuntimeChip) {
          problems.push(`runtime-mode 芯片期望 ${engine.expectRuntimeChip}`);
        }
        if (result.noteCount !== 0) {
          problems.push(`出现 ${result.noteCount} 个 .pk-perm-note 说明文字`);
        }
        if (problems.length > 0) {
          throw new Error(`[${engine.name}/${theme}] ${problems.join("；")}`);
        }
        console.log(`[${engine.name}/${theme}] assertions passed:`, result);
        await page.screenshot({
          path: path.join(output, `572-perm-chips-${engine.name}-${theme}.png`),
        });
      } finally {
        await page.close();
      }
    }
  }
} finally {
  await browser.close();
  await server.close();
}
