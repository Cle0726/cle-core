// Run with: node --import tsx tools/pr-shots/glass-probe2.mjs --out shots
// 临时探针：侧栏右缘两边各叠着哪些层（改完就删）。
import { captureShots } from "./lib.mjs";

await captureShots({
  name: "glass-probe2",
  route: "chat",
  widths: [1440],
  themes: ["light", "dark"],
  scenario: {
    assistantName: "Pinkie",
    sessionKey: "agent:main:main",
    activeMode: "chat",
    historyMessages: [],
    models: [{ provider: "openai", id: "gpt-5.5", name: "GPT-5.5" }],
  },
  setup: async ({ page }) => {
    await page.waitForTimeout(4000);
    const found = await page.evaluate(() => {
      const layer = (node, pseudo) => {
        const style = getComputedStyle(node, pseudo);
        if (pseudo && (style.content === "none" || style.content === "normal")) return null;
        const bg = style.backgroundColor;
        const image = style.backgroundImage;
        if ((bg === "rgba(0, 0, 0, 0)" || bg === "transparent") && image === "none" && style.backdropFilter === "none" && style.boxShadow === "none") return null;
        const name = `${node.tagName.toLowerCase()}.${String(node.className?.baseVal ?? node.className).trim().split(/\s+/).join(".")}${pseudo ?? ""}`;
        return `${name.slice(0, 90)} | ${bg} | ${image.slice(0, 70)} | o=${style.opacity} | bd=${style.backdropFilter.slice(0, 30)}`;
      };
      const at = (x, y) => {
        const out = [];
        for (const node of document.elementsFromPoint(x, y)) {
          for (const pseudo of [null, "::before", "::after"]) {
            const line = layer(node, pseudo);
            if (line) out.push(line);
          }
        }
        return out;
      };
      return { left: at(4, 600), main: at(300, 600), leftBottom: at(100, 897), mainBottom: at(300, 897), shell: getComputedStyle(document.querySelector(".shell"), "::before").opacity };
    });
    console.log("PROBE " + JSON.stringify(found, null, 1));
  },
});
