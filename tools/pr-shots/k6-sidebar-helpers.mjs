// Run with: node --import tsx tools/pr-shots/k6-sidebar-helpers.mjs --out shots
// K6: the 5 pure laolao-sidebar.js helper modules (palette commands, session archive,
// project naming, sidebar state, tooltip geometry) are now published from ui/src/main.ts
// on window.Pinkie.sidebarHelpers (ui/src/lib/sidebar-helpers/sidebar-helpers-boot.ts).
// Pure JS, nothing on screen changes: each run asserts in the real Control UI that every
// namespace is exposed and works, then captures the unchanged page.
import { captureShots } from "./lib.mjs";

const now = Date.now();
const sessionKey = "agent:project:dashboard:current";

const scenario = {
  assistantName: "Pinkie",
  sessionKey,
  models: [{ provider: "openai", id: "gpt-5.5", name: "GPT-5.5" }],
  historyMessages: [
    {
      role: "user",
      content: [{ type: "text", text: "侧栏还好吗？" }],
      timestamp: now - 4000,
    },
    {
      role: "assistant",
      model: "gpt-5.5",
      provider: "openai",
      content: [{ type: "text", text: "一切正常。" }],
      stopReason: "stop",
      timestamp: now - 2000,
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
          agentId: "project",
          kind: "direct",
          label: "侧栏",
          displayName: "侧栏",
          model: "gpt-5.5",
          modelProvider: "openai",
          updatedAt: now,
        },
      ],
    },
  },
};

const EXPECTED = {
  frozen: true,
  keys: ["paletteCommands", "projectNaming", "sessionArchive", "state", "tooltip"],
  palette: "nav:pinkie-new-project",
  sessions: ["session:agent:project:a"],
  archive: "还有 2 个子会话在跑",
  archiveDefault: "parent",
  naming: "碧琪 3",
  folder: true,
  mode: "metre",
  storageKey: "laolao.sidebar.v2.project",
  tooltip: { left: 10, top: 126 },
  shown: true,
};

await captureShots({
  name: "k6-sidebar-helpers",
  route: "chat",
  scenario,
  async setup({ page }) {
    await page.waitForFunction(() => typeof window.Pinkie?.sidebarHelpers === "object", null, {
      timeout: 30_000,
    });
    const actual = await page.evaluate(() => {
      const h = window.Pinkie.sidebarHelpers;
      return {
        frozen: Object.isFrozen(h),
        keys: Object.keys(h).toSorted(),
        palette: h.paletteCommands.projectCommandPaletteItem("打开项目")?.action ?? null,
        sessions: h.paletteCommands
          .mapSessionSearchResults(
            [{ key: "agent:project:a", title: "甲" }, { key: "agent:main:b" }],
            "project",
          )
          .map((item) => item.action),
        archive: h.sessionArchive.archiveChildPromptCopy(2).title,
        archiveDefault: h.sessionArchive.defaultArchiveChoiceForRunningChildren(0),
        naming: h.projectNaming.uniqueProjectName("碧琪", new Set(["碧琪", "碧琪 2"])),
        folder: h.projectNaming.sameFolder("/Proj/", "/proj"),
        mode: h.state.sidebarModeForSessionKey("agent:metre:x"),
        storageKey: h.state.sidebarStateStorageKey("project"),
        tooltip: h.tooltip.tooltipPosition(
          { left: 10, top: 100, bottom: 120 },
          { width: 50, height: 20 },
          { width: 800, height: 600 },
        ),
        shown: h.tooltip.isTextFullyShown("abc", "x abc y", []),
      };
    });
    if (JSON.stringify(actual) !== JSON.stringify(EXPECTED)) {
      throw new Error(`Pinkie.sidebarHelpers mismatch: ${JSON.stringify(actual)}`);
    }
  },
});
