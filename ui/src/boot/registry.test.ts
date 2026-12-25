import { existsSync, readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it, vi } from "vitest";
import { resolveInstall, runBootModules } from "./registry.ts";

const here = path.dirname(fileURLToPath(import.meta.url));

describe("boot registry", () => {
  it("runs install() in filename order regardless of insertion order", () => {
    const calls: string[] = [];
    const mk = (id: string) => ({ install: () => calls.push(id) });
    const ran = runBootModules({
      "./030-c.ts": mk("c"),
      "./010-a.ts": mk("a"),
      "./020-b.ts": mk("b"),
    });
    expect(calls).toEqual(["a", "b", "c"]);
    expect(ran).toEqual(["./010-a.ts", "./020-b.ts", "./030-c.ts"]);
  });

  it("accepts a default-exported install and skips modules without one", () => {
    const def = vi.fn();
    const named = vi.fn();
    const ran = runBootModules({
      "./010-a.ts": { default: def },
      "./020-b.ts": { install: named },
      "./030-none.ts": {},
    });
    expect(def).toHaveBeenCalledTimes(1);
    expect(named).toHaveBeenCalledTimes(1);
    expect(ran).toEqual(["./010-a.ts", "./020-b.ts"]);
    expect(resolveInstall({})).toBeNull();
  });

  it("every real boot file exports install() and numeric prefixes are unique", async () => {
    const files = readdirSync(here)
      .filter((f) => /^\d+-.+\.ts$/.test(f) && !f.endsWith(".test.ts"))
      .toSorted();
    expect(files.length).toBeGreaterThanOrEqual(68);
    const prefixes = files.map((f) => f.split("-")[0]);
    expect(new Set(prefixes).size).toBe(prefixes.length);
    expect(new Set(prefixes.map((p) => p.length)).size).toBe(1);
    for (const f of files) {
      const mod = (await import(`./${f}`)) as { install?: unknown };
      expect(typeof mod.install, f).toBe("function");
    }
  });

  it("keeps the legacy install order and explicit native early wiring slots", () => {
    const files = readdirSync(here)
      .filter((f) => /^\d+-.+\.ts$/.test(f) && !f.endsWith(".test.ts"))
      .toSorted();
    expect(files).toEqual([
      "005-legacy-css-flags.ts",
      "010-night-mode.ts",
      "020-motion-preference.ts",
      "025-metre-skin.ts",
      "030-pinkie-engines.ts",
      "035-agents-bridge-availability.ts",
      "040-dom-watch.ts",
      "050-metre-brand.ts",
      "060-desensitize.ts",
      "070-token-format.ts",
      "080-tuning-config.ts",
      "090-quiet.ts",
      "100-rest.ts",
      "110-power-settings.ts",
      "120-page-warmup.ts",
      "130-motion.ts",
      "135-stream-fx.ts",
      "140-splash-fx.ts",
      "150-crew.ts",
      "155-crew-summary.ts",
      "160-compaction-glyph.ts",
      "170-cle-signature.ts",
      "175-cle-stage.ts",
      "180-metre-keymap.ts",
      "190-metre-stagefx.ts",
      "200-metre-transition.ts",
      "210-model-name-util.ts",
      "215-tool-kind.ts",
      "220-metre-cmdout.ts",
      "230-metre-engine-upstream.ts",
      "240-pinkie-icons.ts",
      "250-platform-surface.ts",
      "260-selection-actions-toolbar.ts",
      "270-selection-actions.ts",
      "280-game-form-stage.ts",
      "290-image-viewer.ts",
      "300-metre-thumbs.ts",
      "310-game-exam.ts",
      "315-game-progress.ts",
      "320-tool-images.ts",
      "330-first-person.ts",
      "340-game-demo.ts",
      "345-game-lecture.ts",
      "350-biqi-notices.ts",
      "360-metre-home.ts",
      "370-composer-bang.ts",
      "375-metre-cat.ts",
      "376-metre-backstage.ts",
      "377-metre-cat-memory.ts",
      "380-feedback.ts",
      "390-metre-prefs.ts",
      "400-metre-preview.ts",
      "410-laser-pointer.ts",
      "420-session-list.ts",
      "425-sidebar-helpers.ts",
      "430-metre-fav.ts",
      "440-message-actions-bridge.ts",
      "450-metre-cite.ts",
      "460-game-shop.ts",
      "465-game-exam-forms.ts",
      "470-metre-library.ts",
      "475-learning-stage.ts",
      "480-composer-tray.ts",
      "485-composer-history.ts",
      "490-metre-allow.ts",
      "500-metre-ship.ts",
      "510-metre-backdrop.ts",
      "520-metre-minimap.ts",
      "530-update-dialog.ts",
      "540-metre-pr.ts",
      "550-whiteboard.ts",
      "560-workbench-term.ts",
      "561-workbench-code.ts",
      "562-workbench-shell.ts",
      "570-metre-notify.ts",
      "580-capabilities.ts",
      "590-rich.ts",
      "595-rich-math-controller.ts",
      "600-mode-switcher.ts",
      "610-recap.ts",
      "615-splash-immersion.ts",
      "620-desktop-apps.ts",
      "630-sidebar-autohide.ts",
      "640-metre-pins.ts",
      "645-metre-queue.ts",
      "650-phrases.ts",
      "660-study-desk.ts",
      "665-vocab-view.ts",
      "670-game-hud.ts",
      "675-game-exam-review.ts",
      "680-game-loadout.ts",
      "690-classic-shell.ts",
      "695-thread-events.ts",
      "700-game-sig.ts",
      "710-buddy-rig.ts",
      "714-output-preview.ts",
      "715-material-preview.ts",
      "716-markdown-preview.ts",
      "720-composer-dock.ts",
      "726-metre-workspace.ts",
      "728-handoff-bootstrap.ts",
      "730-metre-board.ts",
      "736-metre-stash.ts",
      "743-metre-outputs.ts",
      "745-deep-think.ts",
      "746-session-board-data.ts",
      "748-splash.ts",
      "758-session-tools.ts",
      "759-metre-web-flag.ts",
      "760-ask-user.ts",
      "770-metre-suggest.ts",
      "780-metre-find.ts",
      "790-companion.ts",
      "800-startup-home.ts",
      "805-metre-worktree.ts",
      "810-metre-tasks.ts",
      "814-rich-chart.ts",
      "815-metre-usage.ts",
      "820-model-setup.ts",
      "821-native-rpc-immersion.ts",
      "826-chat-viewport.ts",
      "828-usage-snapshot.ts",
      "829-metre-list.ts",
      "830-usage-stats.ts",
      "831-metre-read.ts",
      "840-game-stage.ts",
      "845-game-practice-session.ts",
      "850-game-world.ts",
      "852-game-exam-hall.ts",
      "855-context-compact.ts",
      "856-settings-user.ts",
      "857-metre-lock.ts",
      "858-side-by-side.ts",
      "859-side-layout.ts",
      "860-game-practice.ts",
      "870-learning-reminder.ts",
      "880-mode-transition-fx.ts",
      "890-artifacts.ts",
      "891-study-desk-reward.ts",
      "894-metre-peek.ts",
      "896-study-game-fx.ts",
      "900-web-gpt-collab.ts",
      "910-game-battle.ts",
      "920-metre-engine.ts",
      "930-workbench-notebook.ts",
      "940-learning-devices.ts",
      "950-learning-practice.ts",
      "960-learning-inline.ts",
      "970-learning-explore.ts",
      "980-learning-library.ts",
      "985-press-feel.ts",
      "995-env-panel.ts",
    ]);
  });

  it("main.ts has no hand-written install calls and styles.css has no boot imports", () => {
    const main = readFileSync(path.resolve(here, "../main.ts"), "utf8");
    expect(main).not.toMatch(/\binstall(?!BootModules)[A-Z]\w*\(/u);
    const css = readFileSync(path.resolve(here, "../styles.css"), "utf8");
    expect(css).not.toMatch(/@import\s+["'][^"']*styles\/boot\//u);
    expect(css).toContain("New stylesheets go in ./styles/boot/");
  });

  it("the production boot glob excludes digit-prefixed test files", () => {
    const src = readFileSync(path.resolve(here, "registry.ts"), "utf8");
    const call = src.match(/import\.meta\.glob<BootModule>\(\s*(\[.*?\])\s*[,)]/su);
    expect(call?.[1]).toBeDefined();
    const patterns = JSON.parse(call![1]) as string[];
    expect(patterns).toContain("./[0-9]*.ts");
    expect(patterns).toContain("!./*.test.ts");
  });

  it("boot stylesheets, when present, are NNN-name.css with unique prefixes", () => {
    const dir = path.resolve(here, "../styles/boot");
    const css = existsSync(dir) ? readdirSync(dir).filter((f) => f.endsWith(".css")) : [];
    for (const f of css) {
      expect(f).toMatch(/^\d{3}-[a-z0-9-]+\.css$/u);
    }
    const prefixes = css.map((f) => f.split("-")[0]);
    expect(new Set(prefixes).size).toBe(prefixes.length);
  });
});
