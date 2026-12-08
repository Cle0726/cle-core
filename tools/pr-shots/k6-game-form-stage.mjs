// K6 game-form-stage: native window.__pinkieFormStage (ui/src/pages/chat/game-form-stage-boot.ts
// on top of lib/study-game/form-stage.ts) replacing super-pinkie
// ui/injections/laolao-game-form-stage.js. The injection draws nothing by itself — battle, the
// HUD camp and the shop mount it — so the script mounts a form with the native bridge in a panel
// above the composer: stage mode (WebGL backdrop + character) and avatar mode, Pinkie mode,
// 1440 / 820, day / night.
//
// Legacy injection blocked in pinkie mode (coordinator rule for K6 migrations):
//   - laolao-game-form-stage.js
// answered with an empty 200 before navigation; pinkie mode asserts it was requested and
// blocked. The game HUD is still injected, so the art manifest comes from the live
// window.__pinkieGame. (The injection has no stylesheet; its .pkfs-* rules live in the HUD
// and shop sheets, which are not part of this PR.)
import { captureShots } from "./lib.mjs";

const STAGE_KEY = "__pinkieFormStage";
const GAME_KEY = "__pinkieGame";
const LEGACY = /\/laolao-game-form-stage\.js(?:\?|$)/;
const SESSION_KEY = "agent:learning:main";
const state = new WeakMap();

const scenario = {
  assistantName: "Pinkie",
  sessionKey: SESSION_KEY,
  historyMessages: [],
  methodResponses: {
    "pinkie.session.lineage": { children: {}, states: {}, away: {} },
    "pinkie.session.title.metadata": { rows: {} },
    "exec.approval.list": { approvals: [] },
    "plugin.approval.list": { approvals: [] },
    "pinkie.learning.game.state": { boss: { exam: "pretco-b" }, forms: [] },
    "pinkie.learning.game.forms.list": { forms: [] },
    "pinkie.learning.game.awards.pending": { awards: [] },
  },
};

async function prepare({ page, pinkie }) {
  const blocked = [];
  state.set(page, { blocked, pinkie });
  // Live WebGL, not the reduced-motion still.
  await page.emulateMedia({ reducedMotion: "no-preference" });
  await page.route(LEGACY, (route) => {
    blocked.push(route.request().url());
    return route.fulfill({ status: 200, contentType: "text/javascript", body: "" });
  });
  await page.addInitScript(() => {
    localStorage.setItem("laolao:active-mode", "learning");
    localStorage.setItem("laolao.workspaceMode.v1", "learning");
  });
}

async function setup({ page }) {
  const st = state.get(page);
  await page.waitForFunction((key) => Object.hasOwn(window, key), STAGE_KEY, { timeout: 30000 });
  if (st?.pinkie) {
    await page.waitForFunction((key) => typeof window[key]?.manifest === "function", GAME_KEY, {
      timeout: 30000,
    });
  }
  const report = await page.evaluate(
    async ([key, gameKey]) => {
      const desc = Object.getOwnPropertyDescriptor(window, key);
      const fs = window[key];
      const game = window[gameKey];
      const manifest = (await game?.manifest?.()) || {};
      const ids = Object.keys(manifest)
        .map((slot) => /^form\/([^/]+)\/plate$/.exec(slot)?.[1])
        .filter(Boolean);
      const id = ids.includes("daily") ? "daily" : ids[0] || "daily";
      const shell = document.querySelector(".agent-chat__composer-shell")?.getBoundingClientRect();
      const panel = document.createElement("div");
      panel.id = "k6-game-form-stage-shot";
      const box =
        shell && shell.width > 0 && shell.top > 240
          ? `left:${Math.round(shell.left)}px;width:${Math.round(shell.width)}px;top:16px;` +
            `bottom:${Math.round(innerHeight - shell.top + 12)}px;`
          : "inset:16px 16px 16px auto;width:min(760px,calc(100vw - 32px));";
      panel.style.cssText =
        `position:fixed;${box}z-index:9999;display:grid;grid-template-columns:2fr 1fr;gap:14px;` +
        "padding:14px;border-radius:14px;background:var(--bg, #fff);box-shadow:0 8px 32px rgba(0,0,0,.18)";
      const cell = () => {
        const c = document.createElement("div");
        c.style.cssText = "position:relative;overflow:hidden;border-radius:10px;min-height:240px";
        panel.append(c);
        return c;
      };
      document.body.append(panel);
      const stageCell = cell();
      const avatarCell = cell();
      const stage = fs.mount(stageCell, id, { mode: "stage" });
      const avatar = fs.mount(avatarCell, id, { mode: "avatar" });
      let timer = 0;
      const settled = await Promise.race([
        Promise.all([stage.ready, avatar.ready]).then(() => "ready"),
        new Promise((r) => {
          timer = setTimeout(() => r("timeout"), 15000);
        }),
      ]);
      clearTimeout(timer);
      // The still fallback resolves ready before its <img> has loaded.
      await Promise.all(
        [...panel.querySelectorAll("img.pkfs-still")].map((el) => el.decode().catch(() => {})),
      );
      // Per cell: a sized canvas or a loaded still image. mount() swallows a failed ready and
      // falls back to a still, so only the cell's own DOM says whether it drew.
      const drawn = (c) => ({
        canvas: [...c.querySelectorAll("canvas")].filter((el) => el.width > 0 && el.height > 0)
          .length,
        still: [...c.querySelectorAll("img.pkfs-still")].filter(
          (el) => el.complete && el.naturalWidth > 0,
        ).length,
      });
      return {
        native: typeof desc?.get === "function" && Object.isFrozen(fs),
        keys: fs ? Object.keys(fs).toSorted() : [],
        id,
        forms: ids.length,
        has: fs.has(id),
        settled,
        stageStill: Boolean(stage.still),
        avatarStill: Boolean(avatar.still),
        stage: drawn(stageCell),
        avatar: drawn(avatarCell),
      };
    },
    [STAGE_KEY, GAME_KEY],
  );
  console.log("[game-form-stage] legacy injection blocked", st);
  console.log("[game-form-stage] boot", report);
  if (!report.native || report.keys.join(",") !== "LOOK,has,mount,tone") {
    throw new Error(`window.__pinkieFormStage is not the native boot: ${JSON.stringify(report)}`);
  }
  if (
    st?.pinkie &&
    !st.blocked.some((url) => new URL(url).pathname.endsWith("laolao-game-form-stage.js"))
  ) {
    throw new Error(
      "pinkie mode: laolao-game-form-stage.js was never requested, so it was not blocked",
    );
  }
  if (report.settled !== "ready") {
    throw new Error(`form mounts not ready within 15s: ${JSON.stringify(report)}`);
  }
  for (const cellName of ["stage", "avatar"]) {
    const d = report[cellName];
    if (d.canvas + d.still < 1) {
      throw new Error(`${cellName} mount drew nothing: ${JSON.stringify(report)}`);
    }
  }
  // Let a few frames land before the capture.
  await page.waitForTimeout(600);
}

await captureShots({
  name: "k6-game-form-stage",
  // lib.mjs only accepts [a-zA-Z0-9/_-] routes; the session comes from scenario.sessionKey.
  route: "chat",
  scenario,
  prepare,
  // learning mode hides #laolao-session-manager; the study desk is the landmark.
  ready: "#pinkie-study-desk",
  setup,
});
