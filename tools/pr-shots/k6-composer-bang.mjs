// Run with: node --import tsx tools/pr-shots/k6-composer-bang.mjs --out shots
// K6: `!` command bar migrated from laolao-composer-bang.js into cle-core
// (ui/src/pages/chat/composer-bang-boot.ts). The installed Pinkie bundle still
// ships the legacy injection, so before navigation these files are answered
// with 200 and an empty body (see stubLegacyInjection):
//   - laolao-composer-bang.js
//   - laolao-composer-bang.css
// No other injection is blocked. Every shot asserts the native accessor
// bridge owns window.Pinkie.composerBang.
import assert from "node:assert/strict";
import { captureShots } from "./lib.mjs";

// Pinkie mode only: the RPC path (the sidebar's gwRequest) and the settings page are
// both Pinkie injections, so bare mode can never reach the enabled state.
if ((process.env.SHOTS_MODE || "pinkie") !== "pinkie") {
  throw new Error("k6-composer-bang.mjs needs SHOTS_MODE=pinkie");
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
    "pinkie.shell.config.get": { enabled: true },
  },
};

async function stubLegacyInjection({ page }) {
  await page.route("**/laolao-composer-bang.js*", (route) =>
    route.fulfill({ status: 200, contentType: "text/javascript", body: "" }),
  );
  // Blank the legacy stylesheet too, so the shots show cle-core's own copy.
  await page.route("**/laolao-composer-bang.css*", (route) =>
    route.fulfill({ status: 200, contentType: "text/css", body: "" }),
  );
}

async function assertNativeBridge(page) {
  await page.waitForFunction(() => {
    const pinkie = window.Pinkie;
    const slot = pinkie && Object.getOwnPropertyDescriptor(pinkie, "composerBang");
    return typeof slot?.get === "function" && pinkie.composerBang.isEnabled() === true;
  });
  const native = await page.evaluate(
    () => typeof Object.getOwnPropertyDescriptor(window.Pinkie, "composerBang")?.get,
  );
  assert.equal(native, "function", "native composer-bang bridge should own Pinkie.composerBang");
}

await captureShots({
  name: "k6-composer-bang-tag",
  route: "chat",
  scenario,
  prepare: stubLegacyInjection,
  setup: async ({ page }) => {
    const input = page.locator(".agent-chat__composer-combobox textarea");
    await input.waitFor({ timeout: 30_000 });
    await assertNativeBridge(page);
    await input.fill("!git status");
    const tag = page.locator(".agent-chat__composer-combobox .laolao-composer-bang__tag");
    await tag.waitFor();
    assert.equal(await tag.textContent(), "命令");
    assert.equal(
      await page.locator(".agent-chat__composer-combobox.laolao-composer-bang--on").count(),
      1,
    );
    // The migrated rule must ship in cle-core's own stylesheet. Its monospace
    // font does not show in pinkie mode: laolao-platform-surface.css forces
    // `html body textarea { font-family: var(--pinkie-ui-font) !important }`,
    // which overrode the legacy laolao-composer-bang.css the same way.
    const shipped = await page.evaluate(() =>
      [...document.styleSheets].some((sheet) => {
        try {
          return [...sheet.cssRules].some(
            (rule) =>
              rule.selectorText?.includes(".laolao-composer-bang--on textarea") &&
              rule.style.fontFamily.includes("monospace"),
          );
        } catch {
          return false;
        }
      }),
    );
    assert.ok(shipped, "cle-core stylesheet should carry the composer-bang command-font rule");
  },
});

await captureShots({
  name: "k6-composer-bang-settings",
  route: "chat",
  scenario,
  // The sidebar (and its gear) collapses at 820, so 1440 only, as chat-basics.mjs.
  widths: [1440],
  prepare: stubLegacyInjection,
  setup: async ({ page }) => {
    // Same entry as chat-basics.mjs: the settings page opens from the sidebar gear.
    await page.locator('a.sidebar-footer-icon[aria-label="设置"]').click({ timeout: 30_000 });
    await page.locator("#laolao-user-settings:not([hidden])").waitFor({ timeout: 30_000 });
    const card = page.locator("#laolao-user-settings .pk-shell-card");
    await card.waitFor({ timeout: 30_000 });
    await assertNativeBridge(page);
    assert.equal(await page.locator("#laolao-user-settings .pk-shell-card").count(), 1);
    await card.locator('[role="switch"][aria-checked="true"]').waitFor();
    await card.scrollIntoViewIfNeeded();
  },
});
