// Run with: node --import tsx tools/pr-shots/glass-probe.mjs --out shots
// 临时探针：打印顶栏那条线和「关闭」按钮到底是哪个元素，改完样式就删。
import { captureShots } from "./lib.mjs";

await captureShots({
  name: "glass-probe",
  route: "chat",
  widths: [1440],
  themes: ["light"],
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
      const describe = (node) => {
        const style = getComputedStyle(node);
        const box = node.getBoundingClientRect();
        const name = `${node.tagName.toLowerCase()}${node.id ? `#${node.id}` : ""}.${String(node.className?.baseVal ?? node.className).trim().split(/\s+/).join(".")}`;
        return {
          name: name.slice(0, 140),
          box: [box.x, box.y, box.width, box.height].map(Math.round).join(","),
          borderBottom: `${style.borderBottomWidth} ${style.borderBottomStyle} ${style.borderBottomColor}`,
          border: `${style.borderTopWidth} ${style.borderTopColor}`,
          shadow: style.boxShadow.slice(0, 80),
          paddingLeft: style.paddingLeft,
          background: `${style.backgroundColor} ${style.backgroundImage.slice(0, 60)}`,
        };
      };
      const lines = [];
      for (const node of document.querySelectorAll("body *")) {
        const box = node.getBoundingClientRect();
        const style = getComputedStyle(node);
        const nearTop = box.top < 90 && box.bottom > 30 && box.bottom < 100 && box.width > 500;
        const drawsLine = parseFloat(style.borderBottomWidth) > 0 || style.boxShadow !== "none";
        if (nearTop && drawsLine) lines.push(describe(node));
        for (const pseudo of ["::before", "::after"]) {
          const after = getComputedStyle(node, pseudo);
          if (nearTop && after.content !== "none" && (parseFloat(after.height) <= 2 || parseFloat(after.borderBottomWidth) > 0))
            lines.push({ ...describe(node), pseudo, height: after.height, background: after.backgroundColor });
        }
      }
      const title = [...document.querySelectorAll("body *")].find((node) => node.childElementCount === 0 && node.textContent.trim() === "唠嗑模式" && node.getBoundingClientRect().left > 200);
      const chain = [];
      for (let node = title; node && node !== document.body; node = node.parentElement) chain.push(describe(node));
      const off = [...document.querySelectorAll("button, summary")].find((node) => node.textContent.trim() === "关闭" && node.getBoundingClientRect().width > 0);
      const button = [];
      for (let node = off; node && button.length < 5; node = node.parentElement) button.push(describe(node));
      return { lines, title: chain, button, offHtml: off?.outerHTML.slice(0, 400) };
    });
    console.log("PROBE " + JSON.stringify(found, null, 1));
  },
});
