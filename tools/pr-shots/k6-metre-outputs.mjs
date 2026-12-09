// Run with: node --import tsx tools/pr-shots/k6-metre-outputs.mjs --out shots
// K6: Metre workbench page 「本会话文件」 + 「文件 N」 status item (ported from
// laolao-metre-outputs.js + .css, now installed by ui/src/boot/743-metre-outputs.ts
// via metre-outputs-boot.ts with styles from ui/src/styles/boot/743-metre-outputs.css).
//
// Legacy injection blocked (17:32 rule): every request for
//   laolao-metre-outputs.js
//   laolao-metre-outputs.css
// is answered with an empty 200, so the page in the shot is drawn by the
// cle-core module. The script fails unless both files were requested and
// blocked, and unless Pinkie.metreOutputs is present (only cle-core can have
// published it once the injection is blocked).
import { captureShots } from "./lib.mjs";

const now = Date.now();
const sessionKey = "agent:metre:dashboard:current";
const BLOCKED = ["laolao-metre-outputs.js", "laolao-metre-outputs.css"];
const WORKBENCH_KEY = "__pinkieWorkbench";
// OUTPUTS_PAGE in ui/src/lib/metre-outputs/metre-outputs-boot.ts: the key of the
// 「文件 N」 factory in the workbench's extraStatus Map.
const OUTPUTS_STATUS_KEY = "outputs";
const BLOCKED_RE = /\/laolao-metre-outputs\.(?:js|css)(?:\?|$)/;

const write = (id, name, path) => ({ type: "toolCall", id, name, arguments: { path } });
const ok = (id, at) => ({
  role: "toolResult",
  toolCallId: id,
  content: [{ type: "text", text: "ok" }],
  timestamp: at,
});
const say = (text, at, stopReason = "stop") => ({
  role: "assistant",
  model: "gpt-5.5",
  provider: "openai",
  content: typeof text === "string" ? [{ type: "text", text }] : text,
  stopReason,
  timestamp: at,
});

const scenario = {
  assistantName: "Pinkie",
  sessionKey,
  models: [{ provider: "openai", id: "gpt-5.5", name: "GPT-5.5" }],
  historyMessages: [
    {
      role: "user",
      content: [{ type: "text", text: "登录页按钮改成钴蓝，顺便写个说明。" }],
      timestamp: now - 9000,
    },
    say(
      [
        write("w1", "edit", "/mock/workspace/src/pages/login.tsx"),
        write("w2", "write", "/mock/workspace/docs/login-notes.md"),
      ],
      now - 8000,
      "toolUse",
    ),
    ok("w1", now - 7900),
    ok("w2", now - 7800),
    say("按钮已改，说明写在 docs/login-notes.md。", now - 7000),
    {
      role: "user",
      content: [{ type: "text", text: "夜间描边再提亮一点，出一张对比图。" }],
      timestamp: now - 5000,
    },
    say(
      [
        write("w3", "edit", "/mock/workspace/src/pages/login.tsx"),
        write("w4", "edit", "/mock/workspace/src/styles/theme.css"),
      ],
      now - 4000,
      "toolUse",
    ),
    ok("w3", now - 3900),
    ok("w4", now - 3800),
    say("描边已提亮，对比图放在作品库。", now - 2000),
  ],
  methodResponses: {
    "skills.status": {
      workspaceDir: "/mock/workspace",
      managedSkillsDir: "/mock/skills",
      skills: [],
    },
    // Pinkie mode: the mode switcher derives Metre from agent:metre:* keys, and
    // metre-lock would send a locked Metre back to chat.
    "pinkie.guard.metreStatus": { locked: false, required: false, unlocked: true },
    "pinkie.session.lineage": { children: {}, states: {}, away: {} },
    "pinkie.session.title.metadata": { rows: {} },
    // The workbench closes every tab when pinkie.fs.status reports a new root
    // (the gateway mock answers unknown methods with {} = root undefined), so
    // give it a stable root and only open the page after it was adopted. The
    // rest is what opening the workbench asks for (tree, git, quick-open list,
    // extensions), answered with empty but well-formed results.
    "pinkie.fs.status": {
      root: "/mock/workspace",
      workspaceRoot: "/mock/workspace",
      name: "workspace",
      bound: true,
      agentId: "metre",
    },
    "pinkie.fs.list": { entries: [] },
    "pinkie.fs.git": { changes: [] },
    "pinkie.fs.find": { files: [] },
    "pinkie.ext.list": { items: [] },
    "pinkie.artifacts.list": {
      ok: true,
      items: [
        { id: "art-doc", path: "/mock/workspace/docs/login-notes.md", exists: true },
        { id: "art-png", path: "/mock/workspace/out/login-night-compare.png", exists: true },
      ],
    },
    "sessions.list": {
      count: 1,
      defaults: { model: "gpt-5.5", modelProvider: "openai", contextTokens: null },
      path: "",
      ts: now,
      sessions: [
        {
          key: sessionKey,
          agentId: "metre",
          kind: "direct",
          label: "登录页",
          displayName: "登录页",
          model: "gpt-5.5",
          modelProvider: "openai",
          updatedAt: now,
        },
      ],
    },
  },
};

await captureShots({
  name: "k6-metre-outputs",
  route: "chat",
  scenario,
  widths: [1440, 820],
  async setup({ page }) {
    const blocked = new Set();
    await page.route(BLOCKED_RE, (route) => {
      const file = new URL(route.request().url()).pathname.split("/").pop();
      blocked.add(file);
      return route.fulfill({
        status: 200,
        contentType: file.endsWith(".css") ? "text/css" : "text/javascript",
        body: "",
      });
    });
    // captureShots seeds project mode; this init script runs after it, so the
    // next load boots straight into Metre (the only mode the page shows in).
    await page.addInitScript(() => {
      localStorage.setItem("laolao:active-mode", "metre");
      localStorage.setItem("laolao.workspaceMode.v1", "metre");
      const markMetre = () => document.documentElement?.setAttribute("data-laolao-mode", "metre");
      markMetre();
      document.addEventListener("readystatechange", () => {
        if (document.readyState === "interactive") {
          markMetre();
        }
      });
    });
    await page.goto(new URL(`chat?session=${encodeURIComponent(sessionKey)}`, page.url()).href);
    await page.locator('html[data-laolao-mode="metre"]').waitFor({ state: "attached" });
    await page
      .getByText("描边已提亮，对比图放在作品库。", { exact: true })
      .first()
      .waitFor({ timeout: 30_000 });

    const missing = BLOCKED.filter((file) => !blocked.has(file));
    if (missing.length) {
      throw new Error(`legacy injection not requested/blocked: ${missing.join(", ")}`);
    }
    const native = await page.evaluate(
      () =>
        typeof globalThis.Pinkie?.metreOutputs?.open === "function" &&
        Object.isFrozen(globalThis.Pinkie.metreOutputs),
    );
    if (!native) {
      throw new Error("Pinkie.metreOutputs was not published by the cle-core module");
    }

    // metre-outputs-boot registers 「文件 N」 at boot (DOMContentLoaded while the
    // document is still interactive), not when the workbench opens: it must
    // already sit in the workbench's extraStatus Map while the bench is closed.
    await page.waitForFunction(
      (key) => typeof globalThis[key]?.openPage === "function",
      WORKBENCH_KEY,
      {
        timeout: 30_000,
      },
    );
    const before = await page.evaluate(
      ({ key, id }) => {
        const bench = globalThis[key];
        const items = bench?.extraStatus;
        const isMap = items instanceof Map;
        return {
          visible: Boolean(bench?.state?.visible),
          registered: isMap && typeof items.get(id) === "function",
          keys: isMap ? [...items.keys()] : null,
        };
      },
      { key: WORKBENCH_KEY, id: OUTPUTS_STATUS_KEY },
    );
    if (before.visible) {
      throw new Error("the workbench should still be closed before its real entry is clicked");
    }
    if (!before.registered) {
      throw new Error(
        `metre-outputs-boot did not register ${JSON.stringify(OUTPUTS_STATUS_KEY)} in ` +
          `${WORKBENCH_KEY}.extraStatus before the workbench opened (keys: ${JSON.stringify(before.keys)})`,
      );
    }

    // Open the workbench through its real 「工作台」 button: the same entry at every
    // width/theme, and no Pinkie.metreOutputs.open() / workbench API fallback.
    const reopen = page.locator(".pk-wb-reopen");
    await reopen.waitFor({ state: "visible", timeout: 30_000 });
    await reopen.click();
    // Wait until the workbench adopted the mocked root (it closes all tabs on a
    // root change); opening the outputs page before that loses it.
    await page
      .locator(".pk-wb-welcome__sub")
      .filter({ hasText: "项目文件夹 · /mock/workspace" })
      .waitFor({ timeout: 30_000 });
    // Anchor: the 「PR」 item (boot/540-metre-pr) lives in the same extraStatus Map and
    // always renders in Metre. Until it is visible the status bar itself is not on
    // screen, so a missing 「文件 N」 then means the bar, not metre-outputs-boot.
    const pr = page.locator(".pk-mpr__status:visible");
    try {
      await pr.first().waitFor({ state: "visible", timeout: 30_000 });
    } catch {
      throw new Error("workbench status bar not rendered: the 「PR」 anchor never became visible");
    }
    const status = page.locator(".pk-mout__status:visible");
    const expectStatus = async (text) => {
      if ((await pr.count()) !== 1) {
        throw new Error(`expected exactly 1 visible 「PR」 anchor, got ${await pr.count()}`);
      }
      await status.filter({ hasText: text }).first().waitFor({ state: "visible", timeout: 30_000 });
      const count = await status.count();
      if (count !== 1) {
        throw new Error(`expected exactly 1 visible .pk-mout__status, got ${count}`);
      }
      const label = (await status.textContent())?.trim();
      if (label !== text) {
        throw new Error(
          `.pk-mout__status should read ${JSON.stringify(text)}, got ${JSON.stringify(label)}`,
        );
      }
      const afterPr = await page.evaluate(() => {
        const a = document.querySelector(".pk-mpr__status");
        const b = document.querySelector(".pk-mout__status");
        return Boolean(
          a &&
          b &&
          a.parentElement === b.parentElement &&
          a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING,
        );
      });
      if (!afterPr) {
        throw new Error(`「${text}」 should sit in the same status group right of 「PR」`);
      }
    };
    // Before the page opens only the chat's 3 files count (the library is fetched on open).
    await expectStatus("文件 3");
    await status.click();
    await page.locator(".pk-mout .pk-mout__list").waitFor({ state: "visible", timeout: 30_000 });
    // 3 chat files (login.tsx deduped) + the library-only PNG.
    await page.waitForFunction(() => document.querySelectorAll(".pk-mout__row").length === 4, {
      timeout: 30_000,
    });
    await page.locator(".pk-mout__meta").filter({ hasText: "4 个文件" }).waitFor();
    const meta = (await page.locator(".pk-mout__meta").textContent())?.trim();
    if (meta !== "4 个文件") {
      throw new Error(`outputs meta should read exactly "4 个文件", got ${JSON.stringify(meta)}`);
    }
    // load() repaints the status bar: the entry now counts the library-only PNG too.
    await expectStatus("文件 4");
    // The page must sit at the top of the preview pane: the workbench's .pk-wb-preview carries
    // align-content: center, which vertically centres a block-level .is-page unless cleared.
    const offset = await page.evaluate(() => {
      const pane = document.querySelector(".pk-wb-preview.is-page");
      const sheet = pane?.querySelector(":scope > .pk-wb-page.pk-mout");
      if (!pane || !sheet) {
        return null;
      }
      return sheet.getBoundingClientRect().top - pane.getBoundingClientRect().top + pane.scrollTop;
    });
    if (offset === null || offset > 8) {
      throw new Error(
        `.pk-mout/.pk-wb-page should start at the top of .pk-wb-preview, got offset ${offset}px`,
      );
    }
    await page.waitForTimeout(300);
  },
});
