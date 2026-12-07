// K8-3 PR #422 补样式后的截图脚本：承接上一版「孤立挂载 <metre-perm-chips>」的做法（不依赖
// ui/ 的 captureShots/installMockGateway —— 那套 mock 网关只绑定旧版 Control UI 自己的
// bootstrap 协议，chat-basics.mjs 等脚本navigate到的「chat」路由走的是 ui/ 自己的页面，
// 从未真正挂载过 apps/metre-web 的 <metre-app>，本脚本若改走那条路会连组件本身都挂不上）。
// 直接起 apps/metre-web 自己的 Vite dev server + 手工 mount 组件，零协议层 mock，最贴近真实
// 渲染：真实导入 tokens.css（day/night 用 data-theme 切换，和 main.ts 的真实接线一致）、真实
// exec.approvals.get 快照（走 chips.gateway 直接注入，跳过 RPC 传输层，但组件内部 perm-policy
// 的放手档位映射逻辑是真的）。日夜各一张，验证「允许清单」弹层真的贴在芯片下方、按钮/输入框/
// 列表行用 Metre 既有 token 着色，而不是浏览器默认样式。
import { mkdir } from "node:fs/promises";
import path from "node:path";
import { chromium } from "playwright";
import { createServer } from "vite";

const index = process.argv.indexOf("--out");
const output = path.resolve(index < 0 ? "shots" : process.argv[index + 1]);
await mkdir(output, { recursive: true });
const server = await createServer({
  root: "apps/metre-web",
  server: { host: "127.0.0.1", port: 0 },
});
await server.listen();
const browser = await chromium.launch({ headless: true });
try {
  for (const theme of ["light", "dark"]) {
    const page = await browser.newPage({
      viewport: { width: 900, height: 600 },
      locale: "zh-CN",
      colorScheme: theme,
    });
    try {
      await page.goto(server.resolvedUrls.local[0]);
      await page.evaluate(async (themeName) => {
        // apps/metre-web 的 vite.config.ts 配了 base: "/metre/"（和网关下挂载路径一致），
        // 所有资源路径都要带这个前缀——用当前页面的实际路径算基准，不硬编码 "/metre/"。
        const base = location.pathname.endsWith("/") ? location.pathname : location.pathname + "/";
        // 真实 token 文件（main.ts 的同一条导入），不是手写的临时样式——用 <link> 而不是动态
        // import()，避免依赖 Vite 的 CSS-to-JS 模块转换时机。
        await new Promise((resolve, reject) => {
          const link = document.createElement("link");
          link.rel = "stylesheet";
          link.href = base + "src/styles/tokens.css";
          link.addEventListener("load", () => resolve(undefined));
          link.addEventListener("error", () => reject(new Error("tokens.css failed to load")));
          document.head.append(link);
        });
        document.documentElement.setAttribute("data-theme", themeName);
        await import(base + "src/components/permissions/metre-perm-chips.ts");
        document.body.replaceChildren();
        // 模拟输入栏旁的挂载位置：组件贴在页面左下角一小块区域内，而不是铺满整页，
        // 这样「弹层锚在芯片下方」这条验收能在截图里真正看出来（不是贴在视口角落）。
        document.body.style.cssText =
          "margin:0;min-height:100vh;display:flex;align-items:flex-end;" +
          "justify-content:flex-start;padding:24px;background:var(--metre-bg,#f7f6f3);" +
          "font-family:var(--metre-sans,sans-serif);";
        const chips = document.createElement("metre-perm-chips");
        chips.layoutInputs = {
          containerWidth: 640,
          sendButtonWidth: 72,
          overflowButtonWidth: 40,
          gap: 8,
          viewport: { width: window.innerWidth, height: window.innerHeight },
          avoidRects: [],
        };
        const snapshot = {
          hash: "pr-shots-422-sample",
          file: {
            version: 1,
            agents: {
              metre: {
                security: "allowlist",
                ask: "on-miss",
                allowlist: [{ pattern: "/usr/bin/git" }, { pattern: "/usr/bin/pnpm" }],
              },
            },
          },
        };
        chips.gateway = { get: async () => snapshot, set: async () => snapshot };
        document.body.append(chips);
        await chips.updateComplete;
      }, theme);
      const allowlistChip = page.getByRole("button", { name: "允许清单" });
      await allowlistChip.waitFor({ timeout: 30_000 });
      await allowlistChip.click();
      const popover = page.locator('[role="dialog"][aria-label="允许清单"]');
      await popover.waitFor({ timeout: 30_000 });
      await popover.locator(".pk-perm-allow__row").first().waitFor({ timeout: 30_000 });
      await page.waitForTimeout(150);

      // 程序化验收，不靠人眼看图：弹层确实挂在芯片下方（而不是贴在页面左下角），且按钮/
      // 列表行/输入框的边框、背景色真的来自 Metre token（--metre-line-strong /
      // --metre-surface），不是浏览器默认样式。
      const assertion = await page.evaluate(() => {
        // <metre-perm-chips> 是 Lit 组件，弹层渲染在它自己的 shadow DOM 里，
        // document.querySelector 穿不进去，要从 host 元素的 shadowRoot 查。
        const host = document.querySelector("metre-perm-chips");
        const root = host.shadowRoot;
        const chip = root.querySelector('[data-chip-id="allowlist"]');
        const pop = root.querySelector('[role="dialog"][aria-label="允许清单"]');
        const removeBtn = pop.querySelector(".pk-perm-allow__remove");
        const input = pop.querySelector(".pk-perm-allow__input");
        const chipRect = chip.getBoundingClientRect();
        const popRect = pop.getBoundingClientRect();
        const tokenLineStrong = getComputedStyle(document.documentElement)
          .getPropertyValue("--metre-line-strong")
          .trim();
        const tokenSurface = getComputedStyle(document.documentElement)
          .getPropertyValue("--metre-surface")
          .trim();
        const btnBorder = getComputedStyle(removeBtn).borderTopColor;
        const inputBorder = getComputedStyle(input).borderTopColor;
        const popBg = getComputedStyle(pop).backgroundColor;
        // 把 token 的十六进制值转成浏览器算出来的 rgb() 字符串做比较。
        const toRgb = (hex) => {
          const probe = document.createElement("div");
          probe.style.color = hex;
          document.body.append(probe);
          const rgb = getComputedStyle(probe).color;
          probe.remove();
          return rgb;
        };
        return {
          anchoredBelowOrAboveChip:
            Math.abs(popRect.top - chipRect.bottom) < 80 ||
            Math.abs(popRect.bottom - chipRect.top) < 80,
          notStuckAtCorner: !(popRect.left < 4 && popRect.top > window.innerHeight - 100),
          btnBorderMatchesToken: btnBorder === toRgb(tokenLineStrong),
          inputBorderMatchesToken: inputBorder === toRgb(tokenLineStrong),
          popBgMatchesToken: popBg === toRgb(tokenSurface),
        };
      });
      const failed = Object.entries(assertion).filter(([, ok]) => !ok);
      if (failed.length > 0) {
        throw new Error(
          `[${theme}] popover styling/anchoring assertions failed: ${failed.map(([k]) => k).join(", ")}`,
        );
      }
      console.log(`[${theme}] assertions passed:`, assertion);

      await page.screenshot({ path: path.join(output, `422-permission-chips-${theme}.png`) });
    } finally {
      await page.close();
    }
  }
} finally {
  await browser.close();
  await server.close();
}
