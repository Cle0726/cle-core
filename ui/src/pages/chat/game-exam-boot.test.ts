import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { StudyDeskViewDef } from "../../lib/study-game-modes/types.ts";
import {
  GAME_EXAM_RETRY_LIMIT_MS,
  GAME_EXAM_RETRY_MS,
  installGameExam,
  type GameExamBoot,
  type GameExamTarget,
} from "./game-exam-boot.ts";

const BRIDGE = "__pinkieGameExam";
const DESK = "__pinkieStudyDesk";
const GAME = "__pinkieGame";
const here = dirname(fileURLToPath(import.meta.url));
const styles = resolve(here, "../../styles");

function makeDesk() {
  const views = new Map<string, StudyDeskViewDef>();
  return {
    views,
    registerView: vi.fn((id: string, def: StudyDeskViewDef) => void views.set(id, def)),
    go: vi.fn(),
  };
}

let boot: GameExamBoot | null = null;

afterEach(() => {
  boot?.dispose();
  boot = null;
  vi.useRealTimers();
  document.body.replaceChildren();
});

describe("installGameExam", () => {
  it("publishes the injection's bridge under its existing name and ignores writes", () => {
    const target: GameExamTarget = { document };
    boot = installGameExam(target);
    expect(boot).not.toBeNull();
    const bridge = target[BRIDGE] as Record<string, unknown>;
    expect(Object.keys(bridge).toSorted()).toEqual(["bossSettle", "report", "tts"]);
    expect(Object.isFrozen(bridge)).toBe(true);
    expect(typeof (bridge.tts as { play?: unknown }).play).toBe("function");
    // The injection's own guard sees it and steps aside; a late write changes nothing.
    target[BRIDGE] = { tts: null };
    expect(target[BRIDGE]).toBe(bridge);
    // Nothing else is published.
    expect(Object.keys(target).toSorted()).toEqual(["__pinkieGameExam", "document"]);
  });

  it("stays inert when the name is already owned or there is no document", () => {
    const legacy = { tts: {} };
    const owned: GameExamTarget = { document, [BRIDGE]: legacy };
    const create = vi.fn();
    expect(installGameExam(owned, { create })).toBeNull();
    expect(owned[BRIDGE]).toBe(legacy);
    expect(installGameExam({}, { create })).toBeNull();
    expect(create).not.toHaveBeenCalled();
  });

  it("registers the gameexam view once the legacy desk appears", () => {
    vi.useFakeTimers();
    const target: GameExamTarget = { document };
    boot = installGameExam(target);
    expect(boot?.registered()).toBe(false);
    vi.advanceTimersByTime(GAME_EXAM_RETRY_MS * 3);
    const desk = makeDesk();
    target[DESK] = desk;
    vi.advanceTimersByTime(GAME_EXAM_RETRY_MS);
    expect(boot?.registered()).toBe(true);
    expect(desk.registerView).toHaveBeenCalledTimes(1);
    expect(desk.views.get("gameexam")).toMatchObject({ title: "考场", wide: true });
    vi.advanceTimersByTime(GAME_EXAM_RETRY_MS * 10);
    expect(desk.registerView).toHaveBeenCalledTimes(1);
    expect(vi.getTimerCount()).toBe(0);
  });

  it("gives up after 20 s when no desk ever appears", () => {
    vi.useFakeTimers();
    boot = installGameExam({ document });
    vi.advanceTimersByTime(GAME_EXAM_RETRY_LIMIT_MS);
    expect(boot?.registered()).toBe(false);
    expect(vi.getTimerCount()).toBe(0);
  });

  it("registers straight away with a desk passed in, and reads the game host live", async () => {
    const desk = makeDesk();
    const target: GameExamTarget = { document };
    boot = installGameExam(target, { desk: () => desk });
    expect(boot?.registered()).toBe(true);
    expect(Object.hasOwn(target, "__pinkieStudyDesk")).toBe(false);
    // The game host is published after install, as the legacy HUD does.
    const call = vi.fn(() => new Promise(() => {}));
    target[GAME] = { call, art: () => "", portrait: () => "" };
    const root = document.createElement("div");
    root.id = "pinkie-study-desk";
    const host = document.createElement("div");
    root.append(host);
    document.body.append(root);
    desk.views.get("gameexam")?.mount(host, {} as never);
    await vi.waitFor(() =>
      expect(call.mock.calls.map((c) => (c as unknown[])[0]).toSorted()).toEqual([
        "boss.state",
        "exam.papers",
      ]),
    );
  });
});

describe("study-game-exam.css", () => {
  const css = readFileSync(resolve(styles, "study-game-exam.css"), "utf8");
  const modes = readFileSync(resolve(styles, "study-game-modes.css"), "utf8");
  const app = readFileSync(resolve(here, "../../styles.css"), "utf8");

  it("carries the exam hall styles and is imported by the app", () => {
    expect(css).toContain("#pinkie-study-desk .view.pke-page");
    expect(app).toContain('@import "./styles/study-game-exam.css";');
    // Moved, not copied: the unimported modes sheet no longer has the exam section.
    expect(modes).not.toContain(".pke-page");
  });

  it("follows the K6 rules", () => {
    expect(css).not.toContain("!important");
    expect(css).not.toContain(":host-context");
    const open = css.split("{").length;
    expect(css.split("}").length).toBe(open);
  });
});
