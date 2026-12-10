// 17a settings-user: permission presets (user-settings-rules) in the Quick settings
// security card. Run with:
//   node --import tsx tools/pr-shots/k6-settings-user.mjs --out shots
//
// The legacy laolao-settings-user.js/.css are stubbed (200, empty) so the shots show the
// native row. Asserts in the real browser that:
// - a config that matches no preset shows no active button or explanatory copy;
// - clicking a preset saves at once (config.get → config.apply with the snapshot hash, like
//   the legacy card); a rejected save rolls the highlight back and shows the error, a
//   successful one keeps the preset active and clears the error;
// - the row yields while the legacy flag __laolaoUserSettingsPageLoaded is set.
import { captureShots } from "./lib.mjs";

const now = Date.now();
const sessionKey = "agent:project:dashboard:current";
// profile "full" with exec "allowlist" matches none of the three presets.
const config = {
  tools: { profile: "full", exec: { security: "allowlist" } },
  browser: { enabled: false },
};
const scenario = {
  assistantName: "Pinkie",
  sessionKey,
  models: [{ provider: "openai", id: "gpt-5.5", name: "GPT-5.5" }],
  historyMessages: [],
  methodResponses: {
    "sessions.list": {
      count: 0,
      defaults: { model: "gpt-5.5", modelProvider: "openai" },
      path: "",
      ts: now,
      sessions: [],
    },
    "config.get": { hash: "k6-settings-user-1", valid: true, issues: [], config },
  },
};

const blocked = new Set();

async function stubLegacyInjection({ page }) {
  for (const [file, contentType] of [
    ["laolao-settings-user.js", "text/javascript"],
    ["laolao-settings-user.css", "text/css"],
  ]) {
    await page.route(`**/${file}*`, (route) => {
      blocked.add(file);
      return route.fulfill({ status: 200, contentType, body: "" });
    });
  }
}

const LEGACY_FLAG = "__laolaoUserSettingsPageLoaded";

await captureShots({
  name: "k6-settings-user",
  route: "config",
  scenario,
  prepare: stubLegacyInjection,
  setup: async ({ page }) => {
    const row = page.locator('[data-testid="qs-permission-presets"]');
    await row.waitFor({ timeout: 30_000 });
    const before = await page.evaluate(
      (flag) => ({
        legacy: Reflect.get(window, flag) ?? null,
        buttons: document.querySelectorAll('[data-testid="qs-permission-presets"] button').length,
        active: document.querySelectorAll(
          '[data-testid="qs-permission-presets"] .qs-segmented__btn--active',
        ).length,
        custom: Boolean(document.querySelector('[data-testid="qs-permission-presets"] .muted')),
      }),
      LEGACY_FLAG,
    );
    console.log(`k6-settings-user: before ${JSON.stringify(before)}`);
    if (before.legacy !== null) {
      throw new Error(`legacy settings-user still ran: ${JSON.stringify(before)}`);
    }
    if (before.buttons !== 3 || before.active !== 0 || before.custom) {
      throw new Error(
        `custom config unexpectedly highlighted or annotated: ${JSON.stringify(before)}`,
      );
    }

    const presets = page.locator('[data-testid="qs-permission-presets"]');
    for (const name of ["只聊天", "能帮忙干活", "完全放开"]) {
      const button = presets.getByRole("button", { name, exact: true });
      if ((await button.count()) !== 1 || (await button.getAttribute("title")) !== null) {
        throw new Error(
          `preset must have one distinct accessible name and no hover tooltip: ${name}`,
        );
      }
    }

    // A preset click saves at once (config.get → config.apply, like the legacy card); the
    // mock Gateway's deferred responses let us drive a failed and then a successful save.
    const presetState = () =>
      page.evaluate(() => {
        const node = document.querySelector('[data-testid="qs-permission-presets"]');
        return {
          active: [...(node?.querySelectorAll(".qs-segmented__btn--active") ?? [])].map((b) =>
            b.textContent.trim(),
          ),
          custom: Boolean(node?.querySelector(".muted")),
          error:
            node
              ?.querySelector('[data-testid="qs-permission-presets-error"]')
              ?.textContent.trim() ?? null,
        };
      });
    const mock = (op, ...args) =>
      page.evaluate(
        ([name, rest]) => window.openclawControlUiE2eGateway[name](...rest),
        [op, args],
      );
    const requestsOf = (method) =>
      page.evaluate(
        (m) => window.openclawControlUiE2eGateway.requests.filter((r) => r.method === m),
        method,
      );
    const waitForRequests = (method, count) =>
      page.waitForFunction(
        ([m, n]) =>
          (window.openclawControlUiE2eGateway?.requests.filter((r) => r.method === m).length ??
            0) >= n,
        [method, count],
        { timeout: 10_000 },
      );
    const workButton = row.getByRole("button", { name: "能帮忙干活" });

    // 1) The click sends the save right away; a rejected save rolls the highlight back.
    await mock("deferNext", "config.apply");
    await workButton.click();
    await waitForRequests("config.apply", 1);
    const pending = await presetState();
    console.log(`k6-settings-user: pending ${JSON.stringify(pending)}`);
    if (pending.active.join(",") !== "能帮忙干活") {
      throw new Error(`in-flight preset not highlighted: ${JSON.stringify(pending)}`);
    }
    await mock("rejectDeferred", "config.apply", { message: "mock gateway offline" });
    await row.locator('[data-testid="qs-permission-presets-error"]').waitFor({ timeout: 10_000 });
    const failed = await presetState();
    console.log(`k6-settings-user: failed ${JSON.stringify(failed)}`);
    if (
      failed.active.length !== 0 ||
      failed.custom ||
      !failed.error?.includes("mock gateway offline")
    ) {
      throw new Error(`failed save did not roll back: ${JSON.stringify(failed)}`);
    }

    // 2) A successful save applies the merged preset against the snapshot hash, then the
    // reload returns the saved config and the preset stays highlighted.
    const getsBefore = (await requestsOf("config.get")).length;
    await mock("deferNext", "config.apply");
    await workButton.click();
    await waitForRequests("config.apply", 2);
    const applied = (await requestsOf("config.apply")).at(-1)?.params ?? {};
    const saved = JSON.parse(String(applied.raw));
    const sent = {
      baseHash: applied.baseHash,
      profile: saved.tools?.profile,
      exec: saved.tools?.exec?.security,
      browser: saved.browser?.enabled,
    };
    console.log(`k6-settings-user: config.apply ${JSON.stringify(sent)}`);
    if (
      sent.baseHash !== "k6-settings-user-1" ||
      sent.profile !== "coding" ||
      sent.exec !== "allowlist" ||
      sent.browser !== false
    ) {
      throw new Error(`unexpected config.apply: ${JSON.stringify(sent)}`);
    }
    await mock("deferNext", "config.get");
    await mock("resolveDeferred", "config.apply", { ok: true });
    await waitForRequests("config.get", getsBefore + 2);
    await mock("resolveDeferred", "config.get", {
      hash: "k6-settings-user-2",
      valid: true,
      issues: [],
      config: saved,
    });
    await page.waitForFunction(
      () =>
        !document.querySelector('[data-testid="qs-permission-presets"] .muted') &&
        !document.querySelector('[data-testid="qs-permission-presets-error"]'),
      undefined,
      { timeout: 10_000 },
    );
    const after = await presetState();
    console.log(`k6-settings-user: after ${JSON.stringify(after)}`);
    if (after.active.join(",") !== "能帮忙干活" || after.custom || after.error !== null) {
      throw new Error(`saved preset not shown: ${JSON.stringify(after)}`);
    }

    // Pinkie mode with the legacy card present: the native row must yield.
    const yielded = await page.evaluate(async (flag) => {
      const host = document.querySelector("openclaw-config-page");
      const rerender = async () => {
        host?.requestUpdate();
        await host?.updateComplete;
      };
      Reflect.set(window, flag, true);
      await rerender();
      const hidden = !document.querySelector('[data-testid="qs-permission-presets"]');
      Reflect.deleteProperty(window, flag);
      await rerender();
      const back = Boolean(document.querySelector('[data-testid="qs-permission-presets"]'));
      return { host: Boolean(host), hidden, back };
    }, LEGACY_FLAG);
    console.log(`k6-settings-user: yield ${JSON.stringify(yielded)}`);
    if (!yielded.host || !yielded.hidden || !yielded.back) {
      throw new Error(`preset row does not yield to the legacy card: ${JSON.stringify(yielded)}`);
    }
    if (blocked.size === 0) {
      console.warn("k6-settings-user: legacy settings-user injection was never requested");
    } else {
      console.log(`k6-settings-user: blocked ${[...blocked].join(", ")}`);
    }
    // 820 is a narrow layout: keep the preset row in frame for the shot.
    await row.scrollIntoViewIfNeeded();
  },
});
