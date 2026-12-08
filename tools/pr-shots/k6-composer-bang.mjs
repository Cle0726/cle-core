// Run with: node --import tsx tools/pr-shots/k6-composer-bang.mjs --out shots
// K6: `!` command bar migrated from laolao-composer-bang.js into cle-core
// (ui/src/pages/chat/composer-bang-boot.ts). The installed Pinkie bundle still
// ships the legacy injection, so it is stubbed out before navigation; every
// shot asserts the native accessor bridge owns window.Pinkie.composerBang.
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
  },
});

await captureShots({
  name: "k6-composer-bang-settings",
  route: "settings",
  scenario,
  prepare: stubLegacyInjection,
  setup: async ({ page }) => {
    const card = page.locator("#laolao-user-settings .pk-shell-card");
    await card.waitFor({ timeout: 30_000 });
    await assertNativeBridge(page);
    assert.equal(await page.locator("#laolao-user-settings .pk-shell-card").count(), 1);
    await card.locator('[role="switch"][aria-checked="true"]').waitFor();
    await card.scrollIntoViewIfNeeded();
  },
});
