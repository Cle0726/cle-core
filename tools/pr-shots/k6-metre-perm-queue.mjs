// K6 metre-perm: native openclaw-exec-approval lists the other pending items
// in the card under Metre (legacy laolao-metre-perm.js P1 / P4), each with its
// own 允许一次 / 拒绝 resolved by id. Run with:
//   node --import tsx tools/pr-shots/k6-metre-perm-queue.mjs --out shots
// Gateway stub: 4 pending exec approvals. Groups, each 1440/820 x day/night:
//   metre   -- title「要跑一条命令，等你批」, list「还有 3 处在等你批」; one row's
//              允许一次 is clicked and must leave (exec.approval.resolve by id),
//              so the shot shows「还有 2 处」.
//   classic -- same data, no list, native title.
// laolao-metre-perm(.js/.css) is served empty, so the list is not the legacy one.
import assert from "node:assert/strict";
import { captureShots } from "./lib.mjs";

process.env.SHOTS_MODE =
  process.env.SHOTS_MODE || (process.env.PINKIE_CONTROL_UI ? "pinkie" : "bare");

const LEGACY = /laolao-metre-perm[^/]*\.(js|css)(\?.*)?$/;
const now = Date.now();
const commands = ["git status", "pnpm test", "pnpm lint --fix", "rm -rf build/tmp"];
const pending = commands.map((command, index) => ({
  id: `k6mp-${index}`,
  createdAtMs: now - 10_000 + index * 1_000,
  expiresAtMs: now + 5 * 60_000 + 30_000,
  request: {
    command,
    host: "gateway",
    agentId: "metre",
    sessionKey: "agent:main:main",
    cwd: "/workspace/src/demo",
    security: "allowlist",
    ask: "on-miss",
  },
}));

for (const variant of ["metre", "classic"]) {
  await captureShots({
    name: `k6-metre-perm-queue-${variant}`,
    route: "chat",
    widths: [1440, 820],
    themes: ["light", "dark"],
    scenario: {
      methodResponses: {
        "exec.approval.list": pending,
        "plugin.approval.list": [],
        "exec.approval.resolve": { ok: true },
      },
    },
    prepare: async ({ page }) => {
      await page.route(LEGACY, (route) => {
        const isCss = route.request().url().split("?")[0].endsWith(".css");
        return route.fulfill({
          status: 200,
          contentType: isCss ? "text/css" : "text/javascript",
          body: "",
        });
      });
      await page.addInitScript(() => {
        localStorage.setItem("openclaw.i18n.locale", "zh-CN");
      });
    },
    setup: async ({ page, gateway }) => {
      await page.waitForFunction(() => Boolean(window.openclawControlUiE2eGateway));
      await page.evaluate((mode) => {
        document.documentElement.setAttribute(
          "data-laolao-mode",
          mode === "metre" ? "metre" : "project",
        );
      }, variant);
      for (const entry of pending) {
        await gateway.emitGatewayEvent("exec.approval.requested", entry);
      }
      const dialog = page.locator("openclaw-exec-approval");
      await dialog.locator(".exec-approval-card").first().waitFor({ state: "visible" });
      const legacy = await page.evaluate(() => Boolean(window.PinkieMetrePerm));
      assert.equal(legacy, false, "legacy laolao-metre-perm.js is still installed");
      const title = (await dialog.locator(".exec-approval-title").first().textContent())?.trim();

      if (variant === "classic") {
        assert.notEqual(title, "要跑一条命令，等你批", "classic: title must stay native");
        assert.equal(await dialog.locator(".pk-perm-q").count(), 0, "classic: no Metre list");
        return;
      }

      assert.equal(title, "要跑一条命令，等你批");
      const list = dialog.locator(".exec-approval-card > .pk-perm-q");
      // Mode is set after load; the card re-renders on laolao:modechange or the next queue event.
      await list.waitFor({ state: "visible" });
      const head = list.locator(".pk-perm-q__head");
      await page.waitForFunction(
        () =>
          document.querySelector("openclaw-exec-approval .pk-perm-q__head")?.textContent ===
          "还有 3 处在等你批",
      );
      const rows = list.locator(".pk-perm-q__row");
      assert.equal(await rows.count(), 3);
      const last = rows.last();
      const lastId = await last.getAttribute("data-id");
      await last.locator(".pk-perm-q__btn--yes").click();
      await page.waitForFunction(
        (id) => !document.querySelector(`openclaw-exec-approval .pk-perm-q__row[data-id="${id}"]`),
        lastId,
      );
      assert.equal((await head.textContent())?.trim(), "还有 2 处在等你批");
      // Leaving Metre with the card open must drop the list at once (no unstyled
      // leftovers), and coming back must bring it back; ends in Metre for the shot.
      const switchMode = (mode) =>
        page.evaluate((next) => {
          document.documentElement.setAttribute("data-laolao-mode", next);
          window.dispatchEvent(new CustomEvent("laolao:modechange", { detail: { mode: next } }));
        }, mode);
      await switchMode("chat");
      await list.waitFor({ state: "detached" });
      await switchMode("metre");
      await list.waitFor({ state: "visible" });
      assert.equal(await rows.count(), 2, "metre list back after switching modes");
      const report = await page.evaluate(() => {
        const card = document.querySelector("openclaw-exec-approval .exec-approval-card");
        const box = card?.querySelector(".pk-perm-q");
        const btn = box?.querySelector(".pk-perm-q__btn--yes");
        const cmd = box?.querySelector(".pk-perm-q__cmd");
        const row = cmd?.closest(".pk-perm-q__row");
        const who = row?.querySelector(".pk-perm-q__who");
        const r = (node) => node?.getBoundingClientRect();
        const cardBox = r(card);
        const listBox = r(box);
        return {
          rows: box?.querySelectorAll(".pk-perm-q__row").length ?? 0,
          beforeActions: box?.nextElementSibling?.classList.contains("exec-approval-actions"),
          insideCard: Boolean(
            cardBox &&
            listBox &&
            listBox.left >= cardBox.left - 0.5 &&
            listBox.right <= cardBox.right + 0.5,
          ),
          cmdWidth: r(cmd)?.width ?? 0,
          rowWidth: r(row?.querySelector(".pk-perm-q__info"))?.width ?? 0,
          cmdLeft: r(cmd)?.left ?? 0,
          whoLeft: r(who)?.left ?? 0,
          cmdBorder: cmd ? getComputedStyle(cmd).borderTopWidth : null,
          cmdColor: cmd ? getComputedStyle(cmd).color : null,
          btnColor: btn ? getComputedStyle(btn).color : null,
          btnBorder: btn ? getComputedStyle(btn).borderTopColor : null,
        };
      });
      console.log(`k6-metre-perm-queue: ${JSON.stringify(report)}`);
      assert.equal(report.rows, 2);
      assert.equal(report.beforeActions, true, "list must sit above the card's own buttons");
      assert.equal(report.insideCard, true, "list overflows the card");
      // Legacy chip (laolao-metre-perm.css:91-92): content width with a 1px border,
      // its box flush with the session name below rather than a full-row strip.
      assert.ok(
        report.cmdWidth > 0 && report.cmdWidth < report.rowWidth,
        `command chip must be narrower than its row (${report.cmdWidth} vs ${report.rowWidth})`,
      );
      assert.ok(
        Math.abs(report.cmdLeft - report.whoLeft) < 1,
        `command chip must start where the session name does (${report.cmdLeft} vs ${report.whoLeft})`,
      );
      assert.equal(report.cmdBorder, "1px", "command chip keeps its 1px border");
    },
  });
}
