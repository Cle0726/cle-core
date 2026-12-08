// PR #572（N18 权限档位）截图脚本：metre-web 实壳里内置引擎 / 外部引擎各拍日、夜，
// 视口 1440 宽（1440×820）与 820 宽（820×1180）各一遍，日/夜各一张，每种引擎共四张。
// 程序化断言两种引擎下都没有 .pk-perm-note 说明文字，
// 外部引擎下仍保留档位芯片，并按 maxRuntimeMode 断言封顶芯片显示的档位（含 Antigravity 固定封顶）。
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
  {
    id: "built-in",
    label: "内置",
    kind: "built-in",
    available: true,
    models: [],
  },
  {
    id: "codex",
    label: "Codex",
    kind: "external-adapter",
    available: true,
    models: [],
  },
  {
    id: "antigravity",
    label: "Antigravity",
    kind: "external-adapter",
    available: true,
    models: [],
  },
];
// maxRuntimeMode 决定外部引擎封顶芯片显示的档位（perm-policy.ts availableRuntimeModes 的最后一档）。
// antigravity 在 perm-chips-wiring 里固定用 ANTIGRAVITY_RUNTIME_POLICY（full-access），
// 忽略 safety 传入值，所以这里故意传 approval-required 来证明封顶生效。
const cases = [
  { name: "built-in", engineId: "built-in", expectRuntimeChip: false },
  {
    name: "external-uncapped",
    engineId: "codex",
    maxRuntimeMode: "approval-required",
    expectRuntimeChip: true,
    expectCapLabel: "每步都问",
  },
  {
    name: "external-capped-auto",
    engineId: "codex",
    maxRuntimeMode: "auto",
    expectRuntimeChip: true,
    expectCapLabel: "自己判断",
  },
  {
    name: "external-capped-full",
    engineId: "codex",
    maxRuntimeMode: "full-access",
    expectRuntimeChip: true,
    expectCapLabel: "全放手",
  },
  {
    name: "antigravity",
    engineId: "antigravity",
    maxRuntimeMode: "approval-required",
    expectRuntimeChip: true,
    expectCapLabel: "全放手",
  },
];
const viewports = [
  { width: 1440, height: 820 },
  { width: 820, height: 1180 },
];

const server = await createServer({
  root: "apps/metre-web",
  server: { host: "127.0.0.1", port: 0 },
});
await server.listen();
const browser = await chromium.launch({ headless: true });
try {
  for (const engine of cases) {
    for (const viewport of viewports) {
      for (const theme of ["light", "dark"]) {
        const tag = `${engine.name}/${viewport.width}x${viewport.height}/${theme}`;
        const page = await browser.newPage({
          viewport,
          locale: "zh-CN",
          colorScheme: theme,
        });
        try {
          await page.goto(server.resolvedUrls.local[0]);
          await page.evaluate(
            async ({ themeName, engineId, engineList, maxRuntimeMode }) => {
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
                file: {
                  version: 1,
                  agents: { metre: { security: "full", ask: "off" } },
                },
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
                  execApprovalsGateway: {
                    get: async () => snapshot,
                    set: async () => snapshot,
                  },
                  runtimePolicy: { maxRuntimeMode },
                },
              };
              document.body.append(app);
              await app.updateComplete;
            },
            {
              themeName: theme,
              engineId: engine.engineId,
              engineList: engines,
              maxRuntimeMode: engine.maxRuntimeMode ?? "full-access",
            },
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
            const runtimeChip = chips.shadowRoot.querySelector('[data-chip-id="runtime-mode"]');
            return {
              hasLevelChip: chips.shadowRoot.querySelector('[data-chip-id="level"]') !== null,
              hasRuntimeChip: runtimeChip !== null,
              runtimeChipLabel: runtimeChip?.textContent?.trim() ?? null,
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
          if (
            engine.expectCapLabel &&
            result.runtimeChipLabel !== `引擎：${engine.expectCapLabel}`
          ) {
            problems.push(
              `封顶芯片期望「引擎：${engine.expectCapLabel}」，实际 ${JSON.stringify(result.runtimeChipLabel)}`,
            );
          }
          if (result.noteCount !== 0) {
            problems.push(`出现 ${result.noteCount} 个 .pk-perm-note 说明文字`);
          }
          if (problems.length > 0) {
            throw new Error(`[${tag}] ${problems.join("；")}`);
          }
          console.log(`[${tag}] assertions passed:`, result);
          await page.screenshot({
            path: path.join(
              output,
              `572-perm-chips-${engine.name}-${viewport.width}x${viewport.height}-${theme}.png`,
            ),
          });
        } finally {
          await page.close();
        }
      }
    }
  }
} finally {
  await browser.close();
  await server.close();
}
