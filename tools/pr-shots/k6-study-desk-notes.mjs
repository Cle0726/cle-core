// Exercise the real 660 study-desk boot with its 260 boot stylesheet,
// and compare that notebook with the normal legacy-yield path.
import assert from "node:assert/strict";
import { captureShots } from "./lib.mjs";

const LEGACY_TAG = /<script\b[^>]*\/laolao-study-desk\.js[^>]*>\s*<\/script>[^\S\n]*\n?/g;
const NOTE = "do-while 的条件在循环体执行之后判断";
const scenario = {
  assistantName: "Pinkie",
  sessionKey: "agent:learning:main",
  activeMode: "learning",
  historyMessages: [],
  models: [{ provider: "openai", id: "gpt-5.5", name: "GPT-5.5" }],
  methodResponses: {
    "skills.status": {
      workspaceDir: "/mock/workspace",
      managedSkillsDir: "/mock/skills",
      skills: [],
    },
    "pinkie.session.lineage": { children: {}, states: {}, away: {} },
    "pinkie.session.title.metadata": { rows: {} },
    "pinkie.learning.focus.status": { active: false },
    "pinkie.learning.game.state": {
      form: { equipped: "daily", levels: {} },
      wallet: { stars: 0, seals: 0, shards: {} },
      today: { streak: 0, jar: { sets: 0, goal: 2 } },
    },
    "pinkie.learning.game.forms.list": { forms: [{ id: "daily", name: "日常碧琪" }] },
    "pinkie.learning.game.awards.pending": { awards: [] },
    "pinkie.learning.notes.toc": {
      inbox: 1,
      today: { count: 0 },
      resting: 0,
      mistakes: 0,
      moved: 0,
      exams: [],
    },
    "pinkie.learning.notes.list": {
      notes: [
        {
          id: "note-control-flow",
          title: "循环条件",
          content: NOTE,
          suggestion: { exam: "other", subject: "程序设计", topic: "循环", noteType: "概念" },
        },
      ],
      triage: { state: "idle" },
    },
    "pinkie.learning.vocab.fromNotes.preview": { words: [], notes: [] },
    "pinkie.learning.notes.triage.suggest": { running: false },
  },
};

function captureNotebook(legacy) {
  return captureShots({
    name: legacy ? "k6-study-desk-notes-coexistence" : "k6-study-desk-notes",
    route: "chat",
    scenario,
    ready: "#pinkie-study-desk",
    async prepare({ page, pinkie }) {
      if (!pinkie || legacy) {
        return;
      }
      await page.route(/\/laolao-study-desk[^/]*\.(js|css)(\?.*)?$/, (route) => {
        const css = new URL(route.request().url()).pathname.endsWith(".css");
        return route.fulfill({
          status: 200,
          contentType: css ? "text/css" : "text/javascript",
          body: "",
        });
      });
      await page.route("**/*", async (route) => {
        if (route.request().resourceType() !== "document") {
          await route.fallback();
          return;
        }
        const response = await route.fetch();
        const html = await response.text();
        const body = html.replace(LEGACY_TAG, "");
        assert.notEqual(
          body,
          html,
          "the legacy host script tag must be stripped, not just stubbed",
        );
        await route.fulfill({ response, body });
      });
    },
    async setup({ page, width, theme }) {
      const desk = page.locator("#pinkie-study-desk");
      await desk.waitFor();
      await page.locator("#laolao-splash").waitFor({ state: "hidden" });
      const legacyDesk = await page.locator('script[src*="/laolao-study-desk.js"]').count();
      assert.equal(
        legacyDesk > 0,
        legacy,
        "the legacy host must yield naturally in the comparison and be absent in the native shot",
      );
      const notebookButton = desk.locator('[data-go="notes"]').first();
      if (legacy && !(await notebookButton.isVisible())) {
        // The old host starts a selected session in its conversation. Open
        // it through the real sidebar/topbar entry before using its rail.
        const entry = page.getByRole("button", { name: "回到学习台", exact: true });
        await entry.waitFor({ state: "attached" });
        const offCanvas = await entry.evaluate((button) => {
          const bounds = button.getBoundingClientRect();
          return bounds.right <= 0 || bounds.left >= window.innerWidth;
        });
        if (offCanvas) {
          await page.locator("button.topbar-nav-toggle[aria-expanded=false]").click();
        }
        await entry.click();
      }
      await notebookButton.click();
      const notebook = desk.locator(".pinkie-desk-notes:visible");
      await notebook.getByText(NOTE, { exact: true }).first().waitFor();
      assert.equal(await notebook.count(), 1, "the notebook must be mounted exactly once");
      if (!legacy) {
        const toast = notebook.locator(".n-toast");
        assert.equal(await toast.count(), 1, "the native notebook owns one toast");
        assert.equal(await toast.isVisible(), false, "an idle note toast must not paint");
        if (width === 820 && theme === "light") {
          await notebook.getByRole("button", { name: "重新建议", exact: true }).click();
          await toast.getByText("碧琪重新看一遍，结果会陆续出现", { exact: true }).waitFor();
          assert.equal(await toast.evaluate((node) => getComputedStyle(node).display), "flex");
          await toast.waitFor({ state: "hidden", timeout: 7000 });
        }
      }
      assert.equal(
        await notebook.getByText("Cannot read properties of undefined", { exact: false }).count(),
        0,
        "the real notebook/HUD should not surface an incomplete mock response",
      );
      assert.equal(
        await notebook.locator(".n-main").evaluate((el) => getComputedStyle(el).display),
        "flex",
        "notebook styling must be present",
      );
      assert.equal(
        await page.evaluate(() => document.documentElement.hasAttribute("data-pinkie-night")),
        theme === "dark",
        "day/night must match the root theme",
      );
    },
  });
}

await captureNotebook(false);
if ((process.env.SHOTS_MODE || "pinkie") === "pinkie") {
  await captureNotebook(true);
}
