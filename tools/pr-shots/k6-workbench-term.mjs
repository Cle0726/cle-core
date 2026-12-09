// Run with: node --import tsx tools/pr-shots/k6-workbench-term.mjs --out shots
// K6-25: the per-session terminal logic of laolao-workbench-term.js already lives
// in cle-core (ui/src/lib/workbench/terminal.ts); this PR publishes it on
// window.Pinkie.workbench.term from main.ts (workbench-term-boot.ts). The
// installed Pinkie bundle still ships the legacy injection, so before navigation
// only laolao-workbench-term.js is answered with 200 and an empty body. It has
// no stylesheet of its own. laolao-workbench.js still loads and reads
// Pinkie.workbench.term synchronously; every shot asserts the slot is the
// native accessor, then clicks 「打开终端」 on the bench's terminal card. The
// native session state machine (control.open → mount) is what turns the card
// into a live terminal panel, which sends terminal.open; the mock gateway then
// streams a prompt and a test run so the shot shows a real, running terminal.
// Day / night, 1440 and 820 (captureShots defaults).
import assert from "node:assert/strict";
import { captureShots } from "./lib.mjs";

// e2e mode has no workbench injection: it only checks main.ts publishes the native slot.
const pinkieMode = (process.env.SHOTS_MODE || "pinkie") === "pinkie";

// laolao-workbench.js publishes its open/show hooks on this window global.
const BENCH_GLOBAL = "__pinkieWorkbench";

const now = Date.now();
const sessionKey = "agent:project:dashboard:current";
const root = "/mock/workspace/demo";
const terminalId = "term-shot-1";

// cwd is already the project folder, so the bench sends no cd line.
const opened = {
  sessionId: terminalId,
  agentId: "project",
  shell: "/bin/bash",
  cwd: root,
  confined: false,
};

const OUTPUT = [
  "\u001b[32mdemo\u001b[0m $ npm test\r\n",
  "\r\n> demo@1.0.0 test\r\n> vitest run\r\n\r\n",
  " \u001b[32m✓\u001b[0m src/sum.test.ts (3 tests) 4ms\r\n\r\n",
  " Test Files  \u001b[32m1 passed\u001b[0m (1)\r\n",
  "      Tests  \u001b[32m3 passed\u001b[0m (3)\r\n\r\n",
  "\u001b[32mdemo\u001b[0m $ ",
].join("");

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
    "terminal.open": opened,
    "terminal.attach": { ...opened, buffer: "" },
    "terminal.resize": { ok: true },
    "terminal.input": { ok: true },
    "terminal.close": { ok: true },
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
  // e2e: no legacy injection to stub.
  prepare: pinkieMode ? prepare : undefined,
  setup: async ({ page, gateway }) => {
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

    // Open it: the native session plan goes opening → mount and the bench swaps the
    // card for the live panel, which opens the gateway terminal.
    await go.click();
    // The panel host has no box of its own (its shadow content does), so wait for
    // it to be attached rather than visible.
    const panel = page.locator(".pk-wb-term openclaw-terminal-panel");
    await panel.waitFor({ state: "attached", timeout: 30_000 });
    await page.locator(".pk-wb-empty--terminal").waitFor({ state: "detached", timeout: 10_000 });
    const open = await gateway.waitForRequest("terminal.open");
    assert.equal(open.params?.agentId, "project");
    // Give the emulator a frame to size itself before output arrives.
    await page.waitForTimeout(500);
    await gateway.emitGatewayEvent("terminal.data", { sessionId: terminalId, data: OUTPUT });
    await page.waitForTimeout(800);
    assert.equal((await gateway.getRequests("terminal.open")).length, 1, "one terminal opened");
  },
});
