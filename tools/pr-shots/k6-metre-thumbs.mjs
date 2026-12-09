// Run with: node --import tsx tools/pr-shots/k6-metre-thumbs.mjs --out shots
// K6-26: Metre composer thumbnails migrated from laolao-metre-thumbs.js into cle-core
// (ui/src/lib/metre-thumbs/metre-thumbs-boot.ts wiring the #283 controller). The installed
// Pinkie bundle still ships the legacy injection, so before navigation this file is answered
// with 200 and an empty body (see stubLegacyInjection):
//   - laolao-metre-thumbs.js   (the injection has no stylesheet)
// No other injection is blocked. Every shot asserts the native accessor bridge owns
// window.Pinkie.metreThumbs, then: an image is attached to the composer, the page is put in
// Metre mode, Tab arms the thumbnail <img> as a button, and clicking it opens the lightbox.
import assert from "node:assert/strict";
import { captureShots } from "./lib.mjs";

if ((process.env.SHOTS_MODE || "pinkie") !== "pinkie") {
  throw new Error("k6-metre-thumbs.mjs needs SHOTS_MODE=pinkie (Metre mode is a Pinkie mode)");
}
const scenario = {
  assistantName: "Pinkie",
  sessionKey: "main",
  historyMessages: [],
  methodResponses: {
    "skills.status": {
      workspaceDir: "/mock/workspace",
      managedSkillsDir: "/mock/skills",
      skills: [],
    },
    "pinkie.session.lineage": { children: {}, states: {}, away: {} },
    "pinkie.session.title.metadata": { rows: {} },
    "exec.approval.list": { approvals: [] },
    "plugin.approval.list": { approvals: [] },
  },
};

async function stubLegacyInjection({ page }) {
  await page.route("**/laolao-metre-thumbs.js*", (route) =>
    route.fulfill({ status: 200, contentType: "text/javascript", body: "" }),
  );
}

await captureShots({
  name: "k6-metre-thumbs-lightbox",
  route: "chat",
  scenario,
  prepare: stubLegacyInjection,
  setup: async ({ page }) => {
    await page.locator(".agent-chat__composer-combobox textarea").waitFor({ timeout: 30_000 });
    await page.waitForFunction(
      () =>
        typeof Object.getOwnPropertyDescriptor(window.Pinkie || {}, "metreThumbs")?.get ===
        "function",
      undefined,
      { timeout: 30_000 },
    );

    // Attach one image through the composer's own photo input.
    await page.evaluate(async () => {
      const canvas = document.createElement("canvas");
      canvas.width = 480;
      canvas.height = 320;
      const ctx = canvas.getContext("2d");
      const fill = ctx.createLinearGradient(0, 0, 480, 320);
      fill.addColorStop(0, "#f7a8c8");
      fill.addColorStop(1, "#8fb8f0");
      ctx.fillStyle = fill;
      ctx.fillRect(0, 0, 480, 320);
      ctx.fillStyle = "#ffffff";
      ctx.fillRect(60, 60, 360, 200);
      const blob = await new Promise((resolve) => {
        canvas.toBlob(resolve, "image/png");
      });
      const input = document.querySelector(".agent-chat__photo-input");
      const transfer = new DataTransfer();
      transfer.items.add(new File([blob], "metre-thumb.png", { type: "image/png" }));
      input.files = transfer.files;
      input.dispatchEvent(new Event("change", { bubbles: true }));
    });
    const thumb = page.locator(
      ".chat-attachments-preview .chat-attachment-thumb:not(.chat-attachment-thumb--file) img",
    );
    await thumb.waitFor({ timeout: 30_000 });

    // Same switch as 54-run-status.mjs: Metre mode plus the mode-change event.
    await page.evaluate(() => {
      document.documentElement.setAttribute("data-laolao-mode", "metre");
      window.dispatchEvent(new Event("laolao:modechange"));
    });
    await page.keyboard.press("Tab");
    assert.equal(await thumb.getAttribute("tabindex"), "0");
    assert.equal(await thumb.getAttribute("role"), "button");
    assert.equal(await thumb.getAttribute("aria-label"), "点开放大");

    await thumb.dispatchEvent("click", { button: 0 });
    const viewer = page.locator("#laolao-image-viewer.is-open");
    await viewer.waitFor({ timeout: 30_000 });
    const shown = viewer.locator("img");
    assert.equal(await shown.getAttribute("alt"), "输入框里的图片");
    assert.equal(await shown.getAttribute("src"), await thumb.getAttribute("src"));
  },
});
