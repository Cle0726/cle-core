// Run with: node --import tsx tools/pr-shots/k6-model-picker-surface.mjs --out shots
// K6 model-picker part 2: the Pinkie model-list surface (search, brand tabs, 常用模型 order,
// context labels) is rendered natively by chat-model-surface.ts inside the combined picker.
//
// Partial migration: `laolao-model-picker.js` still owns the reasoning slider half, and its
// stylesheet paints both halves, so neither file can be blanked. Instead the legacy JS is
// fetched and given the same guard lines as the companion super-pinkie PR (each list-surface
// entry point returns while `window.Pinkie.modelPickerSurface` is set). The script fails if
// any guard anchor is missing, and every shot asserts a single native tab bar / search box,
// so the list on screen can only have been drawn by cle-core.
import assert from "node:assert/strict";
import { captureShots } from "./lib.mjs";

if ((process.env.SHOTS_MODE || "pinkie") !== "pinkie") {
  throw new Error("k6-model-picker-surface.mjs needs SHOTS_MODE=pinkie");
}

// Appended to the anchor's opening line, so the legacy file keeps its line count (ratchet).
const GUARD = " if (window.Pinkie?.modelPickerSurface) return;";
// [anchor, text whose first line gets the guard] — mirrors the super-pinkie guard PR exactly.
const GUARD_POINTS = [
  "  function syncCatalogSurface(details, menu, browser) {\n",
  '  document.addEventListener("input", (event) => {\n    if (!event.target.matches?.(".chat-controls__model-search")) return;\n',
  '  document.addEventListener("click", (event) => {\n    const tab = event.target.closest?.("[data-pinkie-model-filter]");\n',
  '  document.addEventListener("pointerdown", (event) => {\n    event.target.closest?.("[data-pinkie-picker-surface]")?.removeAttribute("data-pinkie-keyboard");\n',
  '  document.addEventListener("keydown", (event) => {\n    const menu = event.target.closest?.("[data-pinkie-picker-surface]");\n',
];

function guardLegacy(source) {
  let out = source.replace(/\r\n/g, "\n");
  for (const point of GUARD_POINTS) {
    const at = out.indexOf(point);
    assert.ok(
      at >= 0 && out.indexOf(point, at + 1) < 0,
      `guard anchor missing or ambiguous: ${point.split("\n")[0]}`,
    );
    const eol = at + point.indexOf("\n");
    out = out.slice(0, eol) + GUARD + out.slice(eol);
  }
  return out;
}

const now = Date.now();
const sessionKey = "agent:main:picker:surface";
const scenario = {
  assistantName: "Pinkie",
  sessionKey,
  historyMessages: [],
  models: [
    { provider: "openai", id: "gpt-5.5", name: "GPT-5.5", reasoning: true, contextWindow: 400_000 },
    {
      provider: "openai",
      id: "gpt-5.5-mini",
      name: "GPT-5.5 Mini",
      reasoning: true,
      contextWindow: 400_000,
    },
    {
      provider: "deepseek",
      id: "deepseek-v4",
      name: "DeepSeek V4",
      reasoning: true,
      contextWindow: 128_000,
    },
    {
      provider: "google",
      id: "gemini-3-pro",
      name: "Gemini 3 Pro",
      reasoning: true,
      contextWindow: 1_000_000,
    },
    {
      provider: "moonshot",
      id: "kimi-k3",
      name: "Kimi K3",
      reasoning: true,
      contextWindow: 256_000,
    },
  ],
  methodResponses: {
    "skills.status": {
      workspaceDir: "/mock/workspace",
      managedSkillsDir: "/mock/skills",
      skills: [],
    },
    "pinkie.session.lineage": { children: {}, states: {}, away: {} },
    "pinkie.session.title.metadata": { rows: {} },
    "sessions.list": {
      count: 1,
      defaults: { model: "gpt-5.5", modelProvider: "openai", contextTokens: null },
      path: "",
      ts: now,
      sessions: [
        {
          key: sessionKey,
          agentId: "main",
          kind: "direct",
          label: "模型选择",
          displayName: "模型选择",
          model: "gpt-5.5",
          modelProvider: "openai",
          updatedAt: now,
        },
      ],
    },
  },
};

await captureShots({
  name: "k6-model-picker-surface",
  route: "chat",
  scenario,
  widths: [1440, 820],
  async prepare({ page }) {
    await page.addInitScript(() => {
      // Two recent picks so 常用模型 shows the current model plus history.
      localStorage.setItem(
        "pinkie:model-picker:recent:v1",
        JSON.stringify(["deepseek/deepseek-v4", "google/gemini-3-pro"]),
      );
    });
    await page.route(/\/laolao-model-picker\.js(?:\?.*)?$/, async (route) => {
      const response = await route.fetch();
      assert.equal(response.status(), 200, "legacy laolao-model-picker.js must be served");
      await route.fulfill({
        status: 200,
        contentType: "text/javascript",
        body: guardLegacy(await response.text()),
      });
    });
  },
  async setup({ page }) {
    const trigger = page.locator("details.chat-controls__model > summary").first();
    await trigger.waitFor({ state: "visible", timeout: 30_000 });
    await trigger.click();
    const menu = page.locator("[data-pinkie-picker-surface]");
    await menu.locator(".pinkie-model-filters").waitFor({ timeout: 30_000 });
    assert.equal(
      await page.evaluate(() => Object.isFrozen(window.Pinkie?.modelPickerSurface)),
      true,
      "native surface marker missing",
    );
    // One bar and one search box: the legacy rewrite stood down.
    assert.equal(await page.locator(".pinkie-model-filters").count(), 1);
    assert.equal(await page.locator(".chat-controls__model-search").count(), 1);
    assert.deepEqual(
      (await menu.locator("[data-pinkie-model-filter]").allTextContents()).map((t) => t.trim()),
      ["常用模型", "全部 5", "Gemini", "OpenAI", "DeepSeek", "Kimi"],
    );
    const bar = await menu.locator(".pinkie-model-filters").boundingBox();
    assert.ok(bar && bar.width > 0 && bar.height > 0, "tab bar has no box");
    // 常用模型: current model plus the two recent ones, all with a box on screen.
    const shown = menu.locator("[data-chat-model-option]:not([hidden])");
    assert.equal(await shown.count(), 3);
    for (const box of await Promise.all((await shown.all()).map((el) => el.boundingBox()))) {
      assert.ok(box && box.width > 0 && box.height > 0, "visible model row has no box");
    }
    assert.equal(
      await menu
        .locator('[data-chat-model-option="openai/gpt-5.5"]')
        .getAttribute("data-pinkie-context"),
      "400k",
    );
  },
});
