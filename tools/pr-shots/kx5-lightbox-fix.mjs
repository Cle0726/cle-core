// Run with: node --import tsx tools/pr-shots/kx5-lightbox-fix.mjs --out shots
// Shared lightbox fix (ui/src/styles/chat/image-viewer.css, opened through the native
// ui/src/pages/chat/image-viewer-boot.ts bridge window.Pinkie.imageViewer):
//   - the close × sits below the topbar instead of on top of its right-hand buttons;
//   - the Metre night scrim is darker than the page, not a grey wash from --metre-text.
// Blocked legacy injection file (200, empty body): laolao-image-viewer.js, so the overlay can
// only come from the native boot. The legacy stylesheets (laolao-theme.css,
// laolao-metre-display.css) and the runtime skin-theme.css still load on purpose: the shot
// proves the new rules outrank their `.laolao-image-viewer__close { top: 18px }` and the old
// Metre scrim.
import assert from "node:assert/strict";
import { captureShots } from "./lib.mjs";

if ((process.env.SHOTS_MODE || "pinkie") !== "pinkie") {
  throw new Error("kx5-lightbox-fix.mjs needs SHOTS_MODE=pinkie (Metre mode is a Pinkie mode)");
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
  await page.route("**/laolao-image-viewer.js*", (route) =>
    route.fulfill({ status: 200, contentType: "text/javascript", body: "" }),
  );
}

// Computed color-mix() serializes as rgb()/rgba() or color(srgb r g b / a); returns 0–1 channels.
function parseColor(value) {
  const srgb = /color\(srgb\s+([\d.e-]+)\s+([\d.e-]+)\s+([\d.e-]+)(?:\s*\/\s*([\d.e-]+))?\)/.exec(
    value,
  );
  if (srgb) {
    return {
      r: Number(srgb[1]),
      g: Number(srgb[2]),
      b: Number(srgb[3]),
      a: srgb[4] === undefined ? 1 : Number(srgb[4]),
    };
  }
  const rgb = /rgba?\(\s*([\d.]+)[,\s]+([\d.]+)[,\s]+([\d.]+)(?:[,\s/]+([\d.]+))?\s*\)/.exec(value);
  assert.ok(rgb, `unparsed color: ${value}`);
  return {
    r: Number(rgb[1]) / 255,
    g: Number(rgb[2]) / 255,
    b: Number(rgb[3]) / 255,
    a: rgb[4] === undefined ? 1 : Number(rgb[4]),
  };
}

await captureShots({
  name: "kx5-lightbox-fix",
  route: "chat",
  scenario,
  prepare: stubLegacyInjection,
  setup: async ({ page, theme }) => {
    await page.locator(".agent-chat__composer-combobox textarea").waitFor({ timeout: 30_000 });
    await page.waitForFunction(
      () => typeof window.Pinkie?.imageViewer?.open === "function",
      undefined,
      {
        timeout: 30_000,
      },
    );
    // Same switch as 54-run-status.mjs: Metre mode plus the mode-change event.
    await page.evaluate(() => {
      document.documentElement.setAttribute("data-laolao-mode", "metre");
      window.dispatchEvent(new Event("laolao:modechange"));
    });
    await page.evaluate(() => {
      const canvas = document.createElement("canvas");
      canvas.width = 640;
      canvas.height = 400;
      const ctx = canvas.getContext("2d");
      const fill = ctx.createLinearGradient(0, 0, 640, 400);
      fill.addColorStop(0, "#f7a8c8");
      fill.addColorStop(1, "#8fb8f0");
      ctx.fillStyle = fill;
      ctx.fillRect(0, 0, 640, 400);
      ctx.fillStyle = "#ffffff";
      ctx.fillRect(80, 80, 480, 240);
      window.Pinkie.imageViewer.open(canvas.toDataURL("image/png"), "灯箱截图");
    });
    const viewer = page.locator("#laolao-image-viewer.is-open");
    await viewer.waitFor({ timeout: 30_000 });
    await page.waitForFunction(
      () => getComputedStyle(document.getElementById("laolao-image-viewer")).opacity === "1",
      undefined,
      { timeout: 30_000 },
    );

    // × below the topbar, and nothing else is on top of it.
    const close = viewer.locator(".laolao-image-viewer__close");
    const closeBox = await close.boundingBox();
    assert.ok(closeBox, "close button should be laid out");
    // The header.topbar box is not a 44px strip under the Pinkie/Metre skin (it measured
    // 3266px tall in run 47994791156), so compare against the shell's own token and the
    // topbar's visible buttons, which is what the × used to cover.
    const { barHeight, buttons } = await page.evaluate(() => {
      const raw = getComputedStyle(document.documentElement).getPropertyValue(
        "--shell-topbar-height",
      );
      const rects = [...document.querySelectorAll("header.topbar button, header.topbar a")]
        .map((el) => el.getBoundingClientRect())
        .filter((r) => r.width > 0 && r.height > 0)
        .map((r) => ({ x: r.x, y: r.y, w: r.width, h: r.height }));
      return { barHeight: Number.parseFloat(raw) || 44, buttons: rects };
    });
    assert.ok(
      closeBox.y >= barHeight,
      `close × (y=${closeBox.y}) should sit below the topbar (--shell-topbar-height=${barHeight})`,
    );
    const overlapping = buttons.filter(
      (b) =>
        b.x < closeBox.x + closeBox.width &&
        closeBox.x < b.x + b.w &&
        b.y < closeBox.y + closeBox.height &&
        closeBox.y < b.y + b.h,
    );
    assert.deepEqual(overlapping, [], "the close × should not overlap any topbar button");
    const hit = await page.evaluate(
      ([x, y]) => document.elementFromPoint(x, y)?.classList.contains("laolao-image-viewer__close"),
      [closeBox.x + closeBox.width / 2, closeBox.y + closeBox.height / 2],
    );
    assert.equal(hit, true, "the close × should be the topmost element at its own centre");

    // Metre night: the scrim darkens the page instead of washing it grey.
    if (theme === "dark") {
      const scrim = parseColor(await viewer.evaluate((el) => getComputedStyle(el).backgroundColor));
      const brightest = Math.max(scrim.r, scrim.g, scrim.b);
      assert.ok(brightest < 0.1, `night scrim should be dark, got ${JSON.stringify(scrim)}`);
      assert.ok(scrim.a >= 0.6, `night scrim should be mostly opaque, got ${scrim.a}`);
    }
  },
});
