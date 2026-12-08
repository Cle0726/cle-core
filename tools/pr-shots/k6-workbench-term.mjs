// Run with: node --import tsx tools/pr-shots/k6-workbench-term.mjs --out shots
// K6-25: the per-session terminal logic of laolao-workbench-term.js already lives
// in cle-core (ui/src/lib/workbench/terminal.ts); this PR publishes it on
// window.Pinkie.workbench.term from main.ts (workbench-term-boot.ts). The
// installed Pinkie bundle still ships the legacy injection, so before navigation
// only laolao-workbench-term.js is answered with 200 and an empty body. It has
// no stylesheet of its own. laolao-workbench.js still loads and reads
// Pinkie.workbench.term synchronously; every shot asserts the slot is the
// native accessor and that the bench's terminal card renders from it.
import assert from "node:assert/strict";
import { captureShots } from "./lib.mjs";

// e2e mode has no workbench injection: it only checks main.ts publishes the native slot.
const pinkieMode = (process.env.SHOTS_MODE || "pinkie") === "pinkie";

// laolao-workbench.js publishes its open/show hooks on this window global.
const BENCH_GLOBAL = "__pinkieWorkbench";

const now = Date.now();
const sessionKey = "agent:project:dashboard:current";
const root = "/mock/workspace/demo";

const scenario = {
  assistantName: "Pinkie",
  sessionKey,
  models: [{ provider: "openai", id: "gpt-5.5", name: "GPT-5.5" }],
  historyMessages: [],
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
          agentId: "project",
          kind: "direct",
          label: "当前对话",
          displayName: "当前对话",
          model: "gpt-5.5",
          modelProvider: "openai",
          updatedAt: now,
        },
      ],
    },
    "pinkie.fs.status": { root, agentId: "project", terminal: { enabled: true } },
    "pinkie.fs.list": {
      entries: [
        { name: "src", path: "src", type: "dir" },
        { name: "README.md", path: "README.md", type: "file" },
      ],
    },
    "pinkie.fs.git": { repo: false },
    "terminal.list": { sessions: [] },
  },
};

async function prepare({ page }) {
  await page.route("**/laolao-workbench-term.js*", (route) =>
    route.fulfill({ status: 200, contentType: "text/javascript", body: "" }),
  );
  // Bottom panel open on its default tab (terminal).
  await page.addInitScript(() => localStorage.setItem("pinkie.wb.panelOpen", "true"));
}

await captureShots({
  name: "k6-workbench-term",
  route: "chat",
  scenario,
  widths: [1440],
  // e2e: no legacy injection to stub.
  prepare: pinkieMode ? prepare : undefined,
  setup: async ({ page }) => {
    await page.waitForFunction(() => Boolean(window.Pinkie?.workbench?.term), null, {
      timeout: 30_000,
    });
    const native = await page.evaluate(() => {
      const bench = window.Pinkie?.workbench;
      const slot = bench && Object.getOwnPropertyDescriptor(bench, "term");
      return {
        accessor: typeof slot?.get === "function",
        frozen: Object.isFrozen(bench?.term),
        open: bench?.term?.TEXT?.open,
      };
    });
    assert.deepEqual(
      native,
      { accessor: true, frozen: true, open: "打开终端" },
      "native boot should own Pinkie.workbench.term",
    );
    if (!pinkieMode) {
      return;
    }
    await page.waitForFunction((key) => Boolean(window[key]), BENCH_GLOBAL, { timeout: 30_000 });
    assert.equal(await page.evaluate((key) => window[key].show(), BENCH_GLOBAL), true);
    const card = page.locator(".pk-wb-empty--terminal");
    await card.waitFor({ timeout: 30_000 });
    assert.equal(await card.locator("p").first().textContent(), "本会话终端 · demo");
    const go = card.locator("button.pk-wb-btn");
    assert.equal(await go.textContent(), "打开终端");
    assert.equal(await go.isDisabled(), false);
    assert.equal(await page.locator(".pk-wb-empty--terminal").count(), 1);
    await page.waitForTimeout(300);
  },
});
