// N12: 原生审批弹层接线 metre-perm/metre-lock 纯函数后的截图（碧琪模式）。
// 1440/820 x 日/夜；旧注入 laolao-metre-lock / laolao-metre-perm 的 .js/.css 被拦成 200 空，
// 确认显示文字来自新接线而不是旧注入。需要 PINKIE_CONTROL_UI 指向已安装的 bundle。
import { captureShots } from "./lib.mjs";

process.env.SHOTS_MODE = process.env.SHOTS_MODE || "pinkie";

const LEGACY = /laolao-metre-(lock|perm)[^/]*\.(js|css)(\?.*)?$/;

await captureShots({
  name: "n12-metre-perm",
  route: "chat",
  widths: [1440, 820],
  themes: ["light", "dark"],
  prepare: async ({ page }) => {
    await page.route(LEGACY, (route) => {
      const isCss = route.request().url().split("?")[0].endsWith(".css");
      return route.fulfill({
        status: 200,
        contentType: isCss ? "text/css" : "text/javascript",
        body: "",
      });
    });
  },
});
