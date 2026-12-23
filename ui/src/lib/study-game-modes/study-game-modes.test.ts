// Unit tests for K6-22b Study Game Modes (battle, shop, world, exam, loadout, practice),
// Hotspot #28 guards, zero-MutationObserver / zero-window-global hygiene, and CSS invariants.

import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  BATTLE_BAND_SEGMENTS,
  computeGaugeFraction,
  computeStrikeOutcome,
  createBattleMode,
  monsterEnemy,
  shouldTriggerUlt,
  ultThreshold,
  type BattleModeDeps,
} from "./battle.ts";
import {
  createExamMode,
  createExamTts,
  formatExamMmss,
  formatExamScore,
  formatExamVerdict,
  isPureLatinText,
  splitTtsDialogueLines,
  type ExamAudioLike,
  type ExamSpeechSynthesisLike,
  type ExamSpeechUtteranceLike,
  type ExamStartPayload,
  type ExamModeDeps,
} from "./exam.ts";
import {
  LOADOUT_TABLES,
  canDemoLoadoutItem,
  createLoadoutMode,
  getLoadoutStyle,
  getLoadoutTag,
  splitLoadoutId,
  type LoadoutModeDeps,
} from "./loadout.ts";
import {
  classifyPointState,
  computePracticeRank,
  computePracticeRecommendation,
  computePracticeSplitKey,
  createPracticeMode,
  formatPracticePct,
  letterChoices,
  type PracticeSetData,
  type PracticeModeDeps,
} from "./practice.ts";
import {
  CODEX_SPECIES,
  SHOP_RARITY,
  createShopMode,
  formatGachaRateText,
  formatShopNumber,
  getHighestRarityResult,
  getShopItemName,
  learnShopItemNames,
  splitGachaAwards,
  type ShopModeDeps,
} from "./shop.ts";
import type {
  StudyDeskHost,
  StudyDeskViewDef,
  StudyGameForm,
  StudyGameFxHost,
  StudyGameHost,
  StudyGameState,
  StudyStageHost,
  StudyStageInstance,
  StudyStageWave,
  StudyStorageLike,
  StudyWorldRegion,
  StudyDrillHost,
  StudyFormStageHost,
  StudyModeBaseDeps,
  StudyRewardHost,
} from "./types.ts";
import {
  computeFlatPinPosition,
  createWorldMode,
  layoutWorldNodes,
  resolveInitialMapMode,
  resolveInitialRegionIndex,
  type WorldModeDeps,
} from "./world.ts";

interface StudyGameModesDeps extends StudyModeBaseDeps {
  stage?: StudyStageHost | null;
  formStage?: StudyFormStageHost | null;
  drill?: StudyDrillHost | null;
  reward?: StudyRewardHost | null;
  storage?: StudyStorageLike | null;
  sessionStorage?: StudyStorageLike | null;
  now?: () => number;
  perfNow?: () => number;
  random?: () => number;
}

function createStudyGameModes(deps: StudyGameModesDeps = {}) {
  const loadoutDeps: LoadoutModeDeps = {
    game: deps.game,
    fx: deps.fx,
    desk: deps.desk,
    document: deps.document,
    random: deps.random,
  };
  const loadout = createLoadoutMode(loadoutDeps);

  const battleDeps: BattleModeDeps = {
    game: deps.game,
    fx: deps.fx,
    desk: deps.desk,
    document: deps.document,
    stage: deps.stage,
    formStage: deps.formStage,
    loadout,
    drill: deps.drill,
    reward: deps.reward,
    now: deps.now,
    perfNow: deps.perfNow,
    random: deps.random,
  };
  const battle = createBattleMode(battleDeps);

  const shopDeps: ShopModeDeps = {
    game: deps.game,
    fx: deps.fx,
    desk: deps.desk,
    document: deps.document,
    loadout,
    formStage: deps.formStage,
    stage: deps.stage,
    now: deps.now,
  };
  const shop = createShopMode(shopDeps);

  const worldDeps: WorldModeDeps = {
    game: deps.game,
    fx: deps.fx,
    desk: deps.desk,
    document: deps.document,
    loadout,
    random: deps.random,
  };
  const world = createWorldMode(worldDeps);

  const examDeps: ExamModeDeps = {
    game: deps.game,
    fx: deps.fx,
    desk: deps.desk,
    document: deps.document,
    storage: deps.storage,
    now: deps.now,
  };
  const exam = createExamMode(examDeps);

  const practiceDeps: PracticeModeDeps = {
    game: deps.game,
    fx: deps.fx,
    desk: deps.desk,
    document: deps.document,
    stage: deps.stage,
    loadout,
    sessionStorage: deps.sessionStorage,
    now: deps.now,
    perfNow: deps.perfNow,
    random: deps.random,
  };
  const practice = createPracticeMode(practiceDeps);

  function registerAll(): boolean {
    const results = [
      battle.register(),
      shop.register(),
      world.register(),
      exam.register(),
      practice.register(),
    ];
    return results.every(Boolean);
  }

  return {
    loadout,
    battle,
    shop,
    world,
    exam,
    practice,
    registerAll,
  };
}

const here = path.dirname(fileURLToPath(import.meta.url));
const modeStyles = ["battle", "shop", "world", "loadout", "practice", "exam"];

function createMemoryStorage(): StudyStorageLike & { dump: () => Record<string, string> } {
  const map = new Map<string, string>();
  return {
    getItem: (k) => map.get(k) ?? null,
    setItem: (k, v) => {
      map.set(k, v);
    },
    removeItem: (k) => {
      map.delete(k);
    },
    dump: () => Object.fromEntries(map.entries()),
  };
}

function createFakeForm(overrides: Partial<StudyGameForm> = {}): StudyGameForm {
  return {
    id: "daily",
    name: "日常碧琪",
    rarity: "N",
    palette: ["#F7A8C8", "#DB1F74", "#FFE36E"],
    hit: "sparkle",
    particle: "sparkle",
    ult: "burst",
    owned: true,
    equipped: true,
    level: { lv: 5, xp: 40, next: 100 },
    ...overrides,
  };
}

function createFakeGame(
  callImpl?: (method: string, params?: Record<string, unknown>, timeoutMs?: number) => unknown,
  stateOverride?: StudyGameState,
  formsOverride?: StudyGameForm[],
): {
  game: StudyGameHost;
  callSpy: ReturnType<
    typeof vi.fn<(m: string, p?: Record<string, unknown>, t?: number) => Promise<unknown>>
  >;
  playSpy: ReturnType<typeof vi.fn<(awards: unknown[], opts?: unknown) => Promise<void>>>;
  toastSpy: ReturnType<typeof vi.fn<(text: string) => void>>;
  openSpy: ReturnType<typeof vi.fn<(id: string, opts?: unknown) => void>>;
  startNodeSpy: ReturnType<typeof vi.fn<(node: unknown, mode: string) => void>>;
  markSeenSpy: ReturnType<typeof vi.fn<(ids: string[]) => void>>;
} {
  const formsList = formsOverride ?? [
    createFakeForm(),
    createFakeForm({
      id: "alicorn",
      name: "天角碧琪",
      rarity: "SSR",
      ult: "beam",
      bonus: { kind: "ultThreshold", value: 8, text: "8 连击触发大招 ⭐" },
      owned: false,
      equipped: false,
      howToGet: "扭蛋获得",
    }),
  ];
  const state: StudyGameState = stateOverride ?? {
    form: { equipped: "daily" },
    wallet: { stars: 1200, seals: 5, shards: { daily: 15, any: 10 } },
    items: { owned: ["hit:neon", "cover:night", "title:ace"], equipped: { hit: "hit:neon" } },
    today: { jar: { sets: 1, goal: 2 } },
  };
  const callSpy = vi.fn<(m: string, p?: Record<string, unknown>, t?: number) => Promise<unknown>>(
    async (method, params, timeoutMs) =>
      callImpl ? await callImpl(method, params, timeoutMs) : {},
  );
  const playSpy = vi.fn<(awards: unknown[], opts?: unknown) => Promise<void>>(async () => {});
  const toastSpy = vi.fn<(text: string) => void>();
  const openSpy = vi.fn<(id: string, opts?: unknown) => void>();
  const startNodeSpy = vi.fn<(node: unknown, mode: string) => void>();
  const markSeenSpy = vi.fn<(ids: string[]) => void>();

  const game: StudyGameHost = {
    call: callSpy as StudyGameHost["call"],
    state: vi.fn<() => Promise<StudyGameState | null>>().mockResolvedValue(state),
    refresh: vi.fn<() => Promise<StudyGameState>>().mockResolvedValue(state),
    snapshot: () => state,
    forms: vi.fn<() => Promise<StudyGameForm[]>>().mockResolvedValue(formsList),
    formOf: (id) => formsList.find((f) => f.id === id) ?? null,
    equippedForm: () => formsList.find((f) => f.id === state.form?.equipped) ?? formsList[0],
    manifest: vi.fn<() => Promise<Record<string, string>>>().mockResolvedValue({}),
    art: (key) => `https://art.test/${key}.png`,
    portrait: (id) => `https://art.test/form/${id}/portrait.png`,
    ultArt: (id) => `https://art.test/form/${id}/ult.png`,
    iconArt: (id) => `https://art.test/form/${id}/icon.png`,
    fxForm: (f) => ({ id: f?.id }),
    play: playSpy as StudyGameHost["play"],
    pending: vi.fn<() => void>(),
    hud: vi.fn<(host: HTMLElement) => void>(),
    glyph: (kind) => {
      const s = document.createElement("i");
      s.dataset.glyph = kind;
      return s;
    },
    open: openSpy as StudyGameHost["open"],
    startNode: startNodeSpy as StudyGameHost["startNode"],
    toast: toastSpy,
    plain: (text) => String(text ?? ""),
    markSeen: markSeenSpy,
    cache: { state, manifest: {}, itemNames: {} },
  };
  return { game, callSpy, playSpy, toastSpy, openSpy, startNodeSpy, markSeenSpy };
}

function createFakeFx(overrides: Partial<StudyGameFxHost> = {}): StudyGameFxHost {
  return {
    settings: vi.fn<() => { tier: string }>().mockReturnValue({ tier: "standard" }),
    hit: vi.fn<(kind: string, target: unknown, opts?: Record<string, unknown>) => void>(),
    burst: vi.fn<(kind: string, target: unknown, opts?: Record<string, unknown>) => void>(),
    cinematic: vi
      .fn<(preset: string, opts?: Record<string, unknown>) => Promise<void>>()
      .mockResolvedValue(undefined),
    sfx: vi.fn<(name: string, opts?: Record<string, unknown>) => boolean>().mockReturnValue(true),
    scene: vi.fn<() => Promise<null>>().mockResolvedValue(null),
    registerScene: vi.fn<(name: string, factory: unknown) => void>(),
    ...overrides,
  };
}

function createFakeDesk(rootEl?: HTMLElement | null): {
  desk: StudyDeskHost;
  views: Map<string, StudyDeskViewDef>;
  goSpy: ReturnType<typeof vi.fn<(v: string) => void>>;
  paneState: Record<string, unknown>;
} {
  const views = new Map<string, StudyDeskViewDef>();
  const goSpy = vi.fn<(v: string) => void>();
  const paneState: Record<string, unknown> = {};
  const desk: StudyDeskHost = {
    motion: { reduced: false },
    registerView: (id, def) => {
      views.set(id, def);
    },
    go: goSpy,
    backName: (v) => `返回:${v}`,
    pane: () => ({ view: "today", state: paneState }),
    openBuiltinModel: vi.fn<() => void>(),
    rootElement: () => rootEl ?? null,
  };
  return { desk, views, goSpy, paneState };
}

function createFakeStageHost(): {
  stageHost: StudyStageHost;
  instances: StudyStageInstance[];
  sfxSpy: ReturnType<typeof vi.fn<(name: string, opts?: Record<string, unknown>) => void>>;
} {
  const instances: StudyStageInstance[] = [];
  const sfxSpy = vi.fn<(name: string, opts?: Record<string, unknown>) => void>();
  const stageHost: StudyStageHost = {
    create: (opts = {}) => {
      const root = document.createElement("div");
      root.className = "pk-stage";
      root.dataset.scene = opts.scene || "training";
      const top = document.createElement("div");
      const hero = document.createElement("div");
      const foe = document.createElement("div");
      const skillButton = document.createElement("button");
      skillButton.type = "button";
      let currentEnemy: unknown = null;
      let skillHandler: (() => void) | undefined;
      skillButton.addEventListener("click", () => {
        skillHandler?.();
      });
      root.append(top, hero, foe, skillButton);
      const inst: StudyStageInstance = {
        root,
        top,
        hero,
        foe,
        skillButton,
        get enemy() {
          return currentEnemy;
        },
        setHearts: vi.fn<() => void>(),
        setSkill: vi.fn<(sk: unknown, o?: { onUse?: () => void }) => void>((_sk, o) => {
          if (o?.onUse) {
            skillHandler = o.onUse;
          }
        }),
        setBuffs: vi.fn<() => void>(),
        castSkill: vi.fn<() => void>(),
        guarded: vi.fn<() => void>(),
        knockdown: vi.fn<() => void>(),
        rise: vi.fn<() => void>(),
        setScene: vi.fn<(s: string) => void>((s) => {
          root.dataset.scene = s;
        }),
        setEnemy: vi.fn<(e: unknown) => void>((e) => {
          currentEnemy = e;
        }),
        setEnemyHp: vi.fn<(hp: number) => void>(),
        strike: vi.fn<() => void>(),
        counter: vi.fn<() => void>(),
        defeat: vi.fn<() => void>(),
        flee: vi.fn<() => void>(),
        setCombo: vi.fn<() => void>(),
        setGauge: vi.fn<() => void>(),
        setProgress: vi.fn<() => void>(),
        setWaveMarks: vi.fn<() => void>(),
        setTitle: vi.fn<() => void>(),
        addGain: vi.fn<() => void>(),
        banner: vi.fn<() => void>(),
        intro: vi.fn<() => void>(),
        victory: vi.fn<() => void>(),
        refreshArt: vi.fn<() => void>(),
        destroy: vi.fn<() => void>(),
      };
      instances.push(inst);
      return inst;
    },
    waves: (items): StudyStageWave[] => [
      {
        index: 0,
        from: 0,
        size: items.length,
        scene: "vocab",
        species: "block-golem",
        speciesName: "积木魔像",
        name: "字母积木魔像",
        level: 2,
      },
    ],
    sceneOf: () => "vocab",
    optionButton: (key, text) => {
      const b = document.createElement("button");
      b.type = "button";
      b.className = "pkq-opt";
      b.dataset.key = key;
      b.textContent = `${key}: ${text}`;
      return b;
    },
    actionButton: (label) => {
      const b = document.createElement("button");
      b.type = "button";
      b.className = "pkq-act";
      const sp = document.createElement("span");
      sp.className = "pkq-act__text";
      sp.textContent = label;
      b.append(sp);
      return b;
    },
    ghostButton: (label) => {
      const b = document.createElement("button");
      b.type = "button";
      const sp = document.createElement("span");
      sp.textContent = label;
      b.append(sp);
      return b;
    },
    closeButton: (aria) => {
      const b = document.createElement("button");
      b.type = "button";
      b.setAttribute("aria-label", aria);
      return b;
    },
    rankBadge: (rank) => {
      const d = document.createElement("div");
      d.className = "pkq-rank";
      d.textContent = rank;
      return d;
    },
    icon: (name) => {
      const s = document.createElement("i");
      s.dataset.icon = name;
      return s;
    },
    sfx: sfxSpy,
    reduced: () => true,
  };
  return { stageHost, instances, sfxSpy };
}

function createFakeAudio(): ExamAudioLike & { trigger: (ev: string) => void } {
  const listeners = new Map<string, Array<() => void>>();
  const audio: ExamAudioLike & { trigger: (ev: string) => void } = {
    paused: true,
    duration: 120,
    currentTime: 0,
    preload: "none",
    play: vi.fn<() => Promise<void>>(async () => {
      audio.paused = false;
      audio.trigger("play");
    }),
    pause: vi.fn<() => void>(() => {
      audio.paused = true;
      audio.trigger("pause");
    }),
    addEventListener: (ev, fn) => {
      const arr = listeners.get(ev) ?? [];
      arr.push(fn);
      listeners.set(ev, arr);
    },
    trigger: (ev) => {
      for (const fn of listeners.get(ev) ?? []) {
        fn();
      }
    },
  };
  return audio;
}

describe("study-game-modes (K6-22b)", () => {
  afterEach(() => {
    document.body.innerHTML = "";
    vi.useRealTimers();
  });

  // ───────────── 1. Loadout ─────────────
  describe("loadout", () => {
    it("splits ids, resolves styles/tags, and reports demo capability", () => {
      expect(splitLoadoutId("hit:neon")).toStrictEqual(["hit", "neon"]);
      expect(splitLoadoutId("bare")).toStrictEqual(["", "bare"]);
      expect(getLoadoutStyle("hit:neon")?.snd).toBe("hit-neon");
      expect(getLoadoutStyle("cover:palace")?.board).toBe("#7A1426");
      expect(getLoadoutStyle("hit:unknown")).toBeNull();
      expect(getLoadoutTag("ult:warp")).toContain("星线");
      expect(canDemoLoadoutItem("hit:star")).toBe(true);
      expect(canDemoLoadoutItem("particles:sakura")).toBe(true);
      expect(canDemoLoadoutItem("ult:stamp")).toBe(true);
      expect(canDemoLoadoutItem("result:fireworks")).toBe(true);
      expect(canDemoLoadoutItem("cover:sakura")).toBe(false);
      expect(Object.keys(LOADOUT_TABLES)).toHaveLength(5);
    });

    it("resolves equipped loadout overrides and falls back to form defaults", () => {
      const { game } = createFakeGame();
      const fx = createFakeFx();
      const loadout = createLoadoutMode({ game, fx });
      const target = document.createElement("div");
      const form = createFakeForm({ hit: "sparkle", particle: "gold", ult: "slash" });

      expect(loadout.current("hit")?.name).toBe("neon");
      expect(loadout.hit(target, { form, crit: true, size: 1 })).toBe(true);
      expect(fx.hit).toHaveBeenCalledWith(
        "neon",
        target,
        expect.objectContaining({ crit: true, sfxName: "hit-neon", size: 1 }),
      );

      expect(loadout.burst(target, { form, scale: 1.2 })).toBe(true);
      expect(fx.burst).toHaveBeenCalledWith(
        "gold",
        target,
        expect.objectContaining({ scale: 1.2 }),
      );

      expect(loadout.ultOf(form)).toStrictEqual({
        preset: "slash",
        palette: form.palette,
        item: false,
      });

      game.cache.state!.items!.equipped!.ult = "ult:curtain";
      expect(loadout.ultOf(form)).toMatchObject({ preset: "curtain", item: true });
    });

    it("builds cover & SVG emblems and plays result celebrations & demos", async () => {
      vi.useFakeTimers();
      const { game } = createFakeGame();
      const fx = createFakeFx();
      const loadout = createLoadoutMode({ game, fx, random: () => 0.123456 });

      const coverEm = loadout.emblem("cover:night", { size: "sm" });
      expect(coverEm.classList.contains("is-cover")).toBe(true);
      expect(coverEm.dataset.slot).toBe("cover");

      const hitEm = loadout.emblem("hit:ink");
      expect(hitEm.querySelector("svg.pkl-emblem__svg")).not.toBeNull();
      expect(loadout.emblem("unknown:x").textContent).toBe("?");

      const card = document.createElement("div");
      card.className = "pks-sku";
      document.body.append(card);

      expect(
        await loadout.result(card, { style: getLoadoutStyle("result:fireworks"), rank: "C" }),
      ).toBe(true);
      vi.advanceTimersByTime(600);
      expect(card.querySelectorAll(".pkl-rocket")).toHaveLength(2);
      vi.advanceTimersByTime(2500);
      expect(card.querySelector(".pkl-res")).toBeNull();

      expect(
        await loadout.result(card, { style: getLoadoutStyle("result:ribbon"), rank: "S" }),
      ).toBe(true);
      expect(card.textContent).toContain("PERFECT");

      expect(
        await loadout.result(card, { style: getLoadoutStyle("result:stamp-rain"), rank: "S" }),
      ).toBe(true);
      vi.advanceTimersByTime(1200);
      expect(card.querySelectorAll(".pkl-seal")).toHaveLength(7);

      expect(
        await loadout.result(card, { style: getLoadoutStyle("result:popup"), rank: "A" }),
      ).toBe(true);
      expect(card.classList.contains("pkl-popup")).toBe(true);
      vi.advanceTimersByTime(1300);
      expect(card.classList.contains("pkl-popup")).toBe(false);

      expect(await loadout.demo("ult:warp", card)).toBe(true);
      expect(fx.cinematic).toHaveBeenCalledWith(
        "warp",
        expect.objectContaining({ text: "跃迁", sub: "PREVIEW · 试看" }),
      );
      expect(await loadout.demo("cover:night", card)).toBe(false);

      const disconnected = document.createElement("div");
      expect(await loadout.result(disconnected, { style: getLoadoutStyle("result:popup") })).toBe(
        false,
      );
    });

    it("replaces stale result previews on replay, reflows popup, and cancels detached/reduced timers", async () => {
      vi.useFakeTimers();
      const { game } = createFakeGame();
      const fx = createFakeFx();
      const motion = { reduced: false };
      const loadout = createLoadoutMode({
        game,
        fx,
        desk: { motion } as unknown as StudyDeskHost,
      });

      const ribbonCard = document.createElement("div");
      const popupCard = document.createElement("div");
      document.body.append(ribbonCard, popupCard);

      // Replay replaces previous :scope > .pkl-res and suppresses the replaced burst timer.
      await loadout.result(ribbonCard, { style: getLoadoutStyle("result:ribbon"), rank: "A" });
      expect(ribbonCard.querySelectorAll(":scope > .pkl-res")).toHaveLength(1);
      vi.advanceTimersByTime(180);
      await loadout.result(ribbonCard, { style: getLoadoutStyle("result:ribbon"), rank: "A" });
      expect(ribbonCard.querySelectorAll(":scope > .pkl-res")).toHaveLength(1);
      vi.advanceTimersByTime(210);
      expect(fx.burst).not.toHaveBeenCalled();
      vi.advanceTimersByTime(200);
      expect(fx.burst).toHaveBeenCalledTimes(1);
      expect(fx.burst).toHaveBeenCalledWith("confetti", expect.any(Object), expect.any(Object));

      // Another card's preview must not cancel ribbonCard's still-visible layer.
      await loadout.result(popupCard, { style: getLoadoutStyle("result:popup"), rank: "A" });
      expect(ribbonCard.querySelectorAll(":scope > .pkl-res")).toHaveLength(1);
      expect(popupCard.querySelectorAll(":scope > .pkl-res")).toHaveLength(1);
      expect(popupCard.classList.contains("pkl-popup")).toBe(true);

      // Replaying popup forces a reflow before re-adding .pkl-popup and cancels old burst & class timers.
      const offsetWidthGetter = vi.spyOn(popupCard, "offsetWidth", "get").mockReturnValue(120);
      vi.advanceTimersByTime(110);
      await loadout.result(popupCard, { style: getLoadoutStyle("result:popup"), rank: "A" });
      expect(offsetWidthGetter).toHaveBeenCalledTimes(1);
      expect(popupCard.querySelectorAll(":scope > .pkl-res")).toHaveLength(1);
      expect(popupCard.classList.contains("pkl-popup")).toBe(true);
      // At t=1250ms from first popup (1140ms into second), old 420ms burst was suppressed
      // and old 1200ms timer must NOT strip .pkl-popup from the active replay.
      vi.advanceTimersByTime(1140);
      expect(popupCard.classList.contains("pkl-popup")).toBe(true);
      expect(fx.burst).toHaveBeenCalledTimes(2);
      expect(fx.burst).toHaveBeenLastCalledWith("cards", expect.any(Object), expect.any(Object));

      // Switching to reduced motion clears existing preview layer and popup class.
      motion.reduced = true;
      await loadout.result(popupCard, { style: getLoadoutStyle("result:popup"), rank: "A" });
      expect(popupCard.querySelectorAll(":scope > .pkl-res")).toHaveLength(0);
      expect(popupCard.classList.contains("pkl-popup")).toBe(false);

      // Detaching host suppresses delayed timers for fireworks & stamp-rain.
      motion.reduced = false;
      vi.mocked(fx.burst!).mockClear();
      vi.mocked(fx.sfx!).mockClear();
      await loadout.result(popupCard, { style: getLoadoutStyle("result:fireworks"), rank: "S" });
      popupCard.remove();
      vi.advanceTimersByTime(3000);
      expect(fx.burst).not.toHaveBeenCalled();
      expect(fx.sfx).not.toHaveBeenCalled();
    });
  });

  // ───────────── 2. Battle (Hotspot #28) ─────────────
  describe("battle (Hotspot #28)", () => {
    it("enforces ult threshold, gauge rollover, crit timing, and monster notes", () => {
      expect(ultThreshold(null)).toBe(10);
      expect(ultThreshold(createFakeForm({ bonus: { kind: "ultThreshold", value: 8 } }))).toBe(8);
      expect(ultThreshold(createFakeForm({ bonus: { kind: "ultThreshold", value: 0 } }))).toBe(10);

      expect(computeGaugeFraction(0, 10)).toStrictEqual({ ratio: 0, full: false });
      expect(computeGaugeFraction(5, 10)).toStrictEqual({ ratio: 0.5, full: false });
      expect(computeGaugeFraction(10, 10)).toStrictEqual({ ratio: 1, full: true });
      expect(computeGaugeFraction(16, 8)).toStrictEqual({ ratio: 1, full: true });

      expect(shouldTriggerUlt({ ok: true, combo: 8, prevCombo: 7, threshold: 8 })).toBe(true);
      expect(shouldTriggerUlt({ ok: true, combo: 8, prevCombo: 8, threshold: 8 })).toBe(false);
      expect(shouldTriggerUlt({ ok: false, combo: 8, prevCombo: 7, threshold: 8 })).toBe(false);

      const fifthCrit = computeStrikeOutcome({
        combo: 4,
        firstTry: true,
        elapsedMs: 5000,
        random: () => 0,
      });
      expect(fifthCrit.crit).toBe(true);
      expect(fifthCrit.damage).toBe(Math.round((96 + 5 * 6) * 1.8));

      const fastCrit = computeStrikeOutcome({
        combo: 2,
        firstTry: true,
        elapsedMs: 2200,
        random: () => 0,
      });
      expect(fastCrit.crit).toBe(true);

      const partialNoCrit = computeStrikeOutcome({
        combo: 4,
        firstTry: true,
        partial: true,
        elapsedMs: 500,
        random: () => 0,
      });
      expect(partialNoCrit.crit).toBe(false);
      expect(partialNoCrit.damage).toBe(48);

      expect(monsterEnemy(null)).toBeNull();
      expect(
        monsterEnemy(
          { id: "m1", species: "ink-slime", name: "史莱姆", level: 2, wins: 1 },
          { source: "local" },
        )?.note,
      ).toContain("不算收服");
      expect(
        monsterEnemy({ id: "m2", species: "ink-slime", name: "史莱姆", level: 2, wins: 1 })?.note,
      ).toBe("已打赢 1 次 · 再赢 1 次收服");
      expect(
        monsterEnemy({ id: "m3", species: "ink-slime", name: "史莱姆", level: 1, wins: 0 })?.note,
      ).toBe("第一次讨伐");
    });

    it("attaches to drill, guards learned/detached state, caps pops, and tolerates skipped ult", async () => {
      vi.useFakeTimers();
      const { game, playSpy } = createFakeGame();
      const fx = createFakeFx({
        cinematic: vi.fn<() => Promise<void>>().mockRejectedValue(new Error("skipped")),
      });
      const loadout = createLoadoutMode({ game, fx });
      const battle = createBattleMode({
        game,
        fx,
        loadout,
        perfNow: () => 1000,
        random: () => 0,
      });

      expect(battle.attach(null, {})).toBeNull();

      const root = document.createElement("div");
      const top = document.createElement("header");
      root.append(top);
      document.body.append(root);

      vi.spyOn(top, "getBoundingClientRect").mockReturnValue(new DOMRect(100, 40, 400, 40));
      const handle = battle.attach(root, { route: { source: "hunt" }, top });
      expect(handle).not.toBeNull();
      expect(root.dataset.battle).toBe("1");
      vi.advanceTimersByTime(20);
      const style = document.documentElement.style;
      expect(style.getPropertyValue("--pkb-arena-bottom")).toBe("80px");
      expect(style.getPropertyValue("--pkb-arena-cx")).toBe("300px");

      handle!.show(
        { monster: { id: "m1", species: "echo-bat", name: "回声蝙蝠", level: 3, wins: 1 } },
        { total: 2 },
      );
      // learned: true must be ignored
      handle!.strike({ correct: true, firstTry: true, learned: true });
      expect(top.querySelectorAll(".pkb-pop")).toHaveLength(0);

      // Pop cap at 5
      for (let k = 0; k < 7; k++) {
        handle!.strike({ correct: true, firstTry: true, ms: 500 });
      }
      expect(top.querySelectorAll(".pkb-pop")).toHaveLength(5);

      // Ult triggers at threshold 10 without throwing when cinematic rejects
      handle!.settled({
        ok: true,
        combo: 10,
        correctCount: 2,
        total: 2,
        response: { game: { awards: [{ kind: "stars", amount: 5 }] } },
      });
      expect(fx.cinematic).toHaveBeenCalledOnce();
      expect(playSpy).toHaveBeenCalledOnce();

      // Finish triggers capture defeat and schedules summary awards at 500ms
      handle!.finish({ game: { awards: [{ kind: "stars", amount: 20 }] } });
      expect(top.querySelector(".pkb-foe")?.classList.contains("is-captured")).toBe(true);
      vi.advanceTimersByTime(500);
      expect(playSpy).toHaveBeenCalledTimes(2);

      // Detach cleans up and disables subsequent calls
      handle!.detach();
      expect(root.dataset.battle).toBeUndefined();
      handle!.strike({ correct: false });
      expect(top.querySelectorAll(".pkb-pop")).toHaveLength(0);
    });

    it("preserves Hotspot #28 guard battle leave, keyboard, error unlock, and on-demand explain rules", async () => {
      const { game, callSpy } = createFakeGame((method) => {
        if (method === "guard.answer") {
          return { correct: true, answer: 1, combo: 1, damage: 120, explain: "因为 B 对" };
        }
        if (method === "guard.explain") {
          return { text: "详细讲解内容" };
        }
        if (method === "guard.finish") {
          return { passed: true, perfect: true, score: 2, awards: [{ kind: "stars", amount: 50 }] };
        }
        return {};
      });
      const fx = createFakeFx();
      const { desk, goSpy } = createFakeDesk();
      const { stageHost, instances } = createFakeStageHost();
      const feedbackSheet = vi.fn<
        (h: HTMLElement, opts: { onContinue: () => void }) => { sheet: HTMLElement }
      >((h, opts) => {
        const sheet = document.createElement("div");
        sheet.className = "pk-sheet";
        const copy = document.createElement("div");
        copy.className = "pk-sheet-copy";
        const cont = document.createElement("button");
        cont.className = "pk-btn";
        cont.textContent = "继续";
        cont.addEventListener("click", opts.onContinue);
        sheet.append(copy, cont);
        h.append(sheet);
        return { sheet };
      });
      const battle = createBattleMode({
        game,
        fx,
        desk,
        stage: stageHost,
        reward: { feedbackSheet },
      });

      // Hotspot #28: ctx.go returns void — desk.go must NOT also be called!
      const hostEmpty = document.createElement("div");
      document.body.append(hostEmpty);
      const ctxGo = vi.fn<(v: string) => void>();
      battle.mountGuard(hostEmpty, { local: () => ({ returnView: "today" }), go: ctxGo });
      hostEmpty.querySelector<HTMLButtonElement>(".pkb-x")!.click();
      expect(ctxGo).toHaveBeenCalledOnce();
      expect(ctxGo).toHaveBeenCalledWith("today");
      expect(goSpy).not.toHaveBeenCalled();

      // Active guard battle with 2 questions
      const host = document.createElement("div");
      document.body.append(host);
      const rt = battle.mountGuard(host, {
        local: () => ({
          returnView: "today",
          guardRoute: {
            node: { id: "n1", name: "第一关", region: "vocab" },
            payload: {
              attemptId: "att-1",
              items: [
                { itemId: "q1", prompt: "Question 1?", options: ["A1", "B1", "C1", "D1"] },
                { itemId: "q2", prompt: "Question 2?", options: ["A2", "B2", "C2", "D2"] },
              ],
            },
          },
        }),
        go: ctxGo,
      });
      expect(rt).toBeDefined();
      expect(instances).toHaveLength(1);
      expect(BATTLE_BAND_SEGMENTS).toBe(8);

      // Keyboard '2' selects option B, Enter checks
      rt!.keydown!(new KeyboardEvent("keydown", { key: "2" }));
      expect(host.querySelector(".pk-drill-check")?.classList.contains("is-ready")).toBe(true);
      rt!.keydown!(new KeyboardEvent("keydown", { key: "Enter" }));
      await vi.waitFor(() => {
        expect(host.querySelector(".pk-sheet")).not.toBeNull();
      });

      // Explain must NOT auto-run; only runs when clicking 「讲给我听」
      expect(callSpy.mock.calls.some(([m]) => m === "guard.explain")).toBe(false);
      const askBtn = host.querySelector<HTMLButtonElement>(".pk-sheet-explain .pkb-link");
      expect(askBtn?.textContent).toBe("讲给我听");
      askBtn!.click();
      await vi.waitFor(() => {
        expect(host.querySelector(".pk-sheet-explain")?.textContent).toBe("详细讲解内容");
      });

      // Continue to question 2
      host.querySelector<HTMLButtonElement>(".pk-sheet .pk-btn")!.click();
      expect(host.querySelector(".pkb-guard__count")?.textContent).toBe("2 / 2");

      // Mid-battle Escape opens leave confirm dialog (not immediate leave)
      rt!.keydown!(new KeyboardEvent("keydown", { key: "Escape" }));
      const dlg = host.querySelector("dialog");
      expect(dlg).not.toBeNull();
      expect(dlg?.hasAttribute("open")).toBe(true);
      // Duplicate askLeave is ignored while open
      rt!.keydown!(new KeyboardEvent("keydown", { key: "Escape" }));
      expect(host.querySelectorAll("dialog")).toHaveLength(1);
      // Stay closes dialog without leaving
      dlg!.querySelector<HTMLButtonElement>(".pk-btn")!.click();
      expect(host.querySelector("dialog")).toBeNull();

      // Finish question 2
      rt!.keydown!(new KeyboardEvent("keydown", { key: "b" }));
      rt!.keydown!(new KeyboardEvent("keydown", { key: "Enter" }));
      await vi.waitFor(() => {
        expect(host.querySelector(".pk-sheet")).not.toBeNull();
      });
      host.querySelector<HTMLButtonElement>(".pk-sheet .pk-btn")!.click();
      await vi.waitFor(() => {
        expect(host.querySelector(".pkb-result")?.getAttribute("data-passed")).toBe("true");
      });
      expect(instances[0].defeat).toHaveBeenCalledOnce();
      ctxGo.mockClear();
      host.querySelector<HTMLButtonElement>(".pkb-result__act .pkg-btn")!.click();
      expect(ctxGo).toHaveBeenCalledExactlyOnceWith("today");
      expect(goSpy).not.toHaveBeenCalled();
      rt!.unmount!();
    });

    it("resumes guard progress without resubmitting answers and retries failed settlement", async () => {
      const key = "pinkie-guard-resume-v1";
      const { game, callSpy } = createFakeGame((method) => {
        if (method === "guard.finish" && failed) {
          failed = false;
          throw new Error("offline");
        }
        return { passed: true };
      });
      let failed = true;
      const host = document.createElement("div");
      document.body.append(host);
      const { stageHost } = createFakeStageHost();
      const battle = createBattleMode({ game, stage: stageHost });
      const items = ["a", "b"].map((itemId) => ({
        itemId,
        prompt: itemId,
        options: ["yes", "no"],
      }));
      const payload = { attemptId: "resume", items, doneIds: ["a"], combo: 1, rightCount: 1 };
      try {
        const first = battle.mountGuard(host, { local: () => ({ guardRoute: { payload } }) });
        expect(host.querySelector(".pkb-guard__count")?.textContent).toBe("2 / 2");
        first?.keydown?.(new KeyboardEvent("keydown", { key: "Escape" }));
        expect(host.querySelector("dialog")?.textContent).toContain("下次可接着打");
        first?.unmount?.();
        host.replaceChildren();
        localStorage.setItem(key, JSON.stringify({ payload: { ...payload, doneIds: ["a", "b"] } }));
        const restored = battle.mountGuard(host);
        await vi.waitFor(() =>
          expect(host.querySelector(".pkg-btn")?.textContent).toBe("再结算一次"),
        );
        expect(localStorage.getItem(key)).not.toBeNull();
        host.querySelector<HTMLButtonElement>(".pkg-btn")!.click();
        await vi.waitFor(() => expect(host.querySelector(".pkb-result")).not.toBeNull());
        expect(localStorage.getItem(key)).toBeNull();
        expect(callSpy.mock.calls.filter(([m]) => m === "guard.answer")).toHaveLength(0);
        expect(callSpy.mock.calls.filter(([m]) => m === "guard.finish")).toHaveLength(2);
        restored?.unmount?.();
      } finally {
        localStorage.removeItem(key);
      }
    });

    it("clears the hunt action while loading and ignores stale lists and errors", async () => {
      let pending = Promise.withResolvers<unknown>();
      const { game } = createFakeGame((_method, params) => {
        if (params?.filter === "active") {
          return pending.promise;
        }
        return { monsters: params?.filter === "due" ? [{ state: "due", name: "到期题" }] : [] };
      });
      const host = document.createElement("div");
      document.body.append(host);
      await createBattleMode({ game }).mountHunt(host, { local: () => ({}) });
      expect(host.querySelector(".pkb-hunt__go")).not.toBeNull();
      const [, active, captured] = host.querySelectorAll<HTMLButtonElement>(".pkg-seg button");
      const grid = host.querySelector(".pkb-hunt__grid");
      for (const failed of [false, true]) {
        pending = Promise.withResolvers<unknown>();
        active.click();
        expect(host.querySelector(".pkb-hunt__go")).toBeNull();
        captured.click();
        await vi.waitFor(() => expect(grid?.textContent).toContain("还没有收服"));
        if (failed) {
          pending.reject(new Error("旧请求失败"));
        } else {
          pending.resolve({ monsters: [{ state: "lurking", name: "潜伏题" }] });
        }
        await new Promise<void>((resolve) => {
          setTimeout(resolve, 0);
        });
        expect(grid?.textContent).toContain("还没有收服");
      }
    });

    it("mounts hunt list and launches hunt drill + handles pinkie:game-open", async () => {
      const { game } = createFakeGame((method) => {
        if (method === "monsters.list") {
          return {
            monsters: [
              { id: "m1", species: "echo-bat", name: "蝙蝠1", level: 2, state: "due", wins: 1 },
            ],
          };
        }
        if (method === "hunt.start") {
          return { setId: "hunt-1" };
        }
        return {};
      });
      const drillStart = vi.fn<(opts: Record<string, unknown>) => void>();
      const { desk, paneState } = createFakeDesk();
      const goBack = vi.fn<() => void>();
      const battle = createBattleMode({
        game: { ...game, goBack, backLabel: () => "回地图" },
        desk,
        drill: { start: drillStart },
      });

      const host = document.createElement("div");
      document.body.append(host);
      await battle.mountHunt(host, { local: () => ({}) });
      const goBtn = host.querySelector<HTMLButtonElement>(".pkb-hunt__go");
      expect(goBtn).not.toBeNull();
      goBtn!.click();
      await vi.waitFor(() => {
        expect(drillStart).toHaveBeenCalledWith({
          session: { setId: "hunt-1" },
          source: "hunt",
          returnTo: "gamehunt",
        });
      });

      const back = host.querySelector<HTMLButtonElement>(".pkb-x")!;
      expect(back.getAttribute("aria-label")).toBe("回地图");
      back.click();
      expect(goBack).toHaveBeenCalledOnce();
      const target = new EventTarget();
      const unbind = battle.bindOpenEvent(target);
      target.dispatchEvent(
        new CustomEvent("pinkie:game-open", { detail: { id: "guard", opts: { x: 1 } } }),
      );
      expect(paneState.guardRoute).toStrictEqual({ x: 1 });
      unbind();
    });
  });

  // ───────────── 3. Shop, Wardrobe, Codex, Gacha ─────────────
  describe("shop, wardrobe, codex, and gacha", () => {
    it("formats shop numbers, learns item names, computes gacha rates and splits awards", () => {
      expect(formatShopNumber(12345)).toBe("12,345");
      expect(SHOP_RARITY.SSR.name).toBe("传说");
      expect(CODEX_SPECIES).toHaveLength(16);

      const cache = { itemNames: {} as Record<string, string> };
      learnShopItemNames(cache, [
        { kind: "hit", itemId: "hit:neon", name: "霓虹电弧" },
        { kind: "form", itemId: "alicorn", name: "天角碧琪" },
      ]);
      expect(getShopItemName(cache, "hit:neon")).toBe("霓虹电弧");
      expect(getShopItemName(cache, "cover:unknown")).toBe("书封");

      const banner = {
        id: "star",
        name: "星星扭蛋",
        formShare: { SR: 0.25 },
        cost: { single: { stars: 100 } },
      };
      expect(formatGachaRateText("SSR", banner)).toBe("传说形态");
      expect(formatGachaRateText("SR", banner)).toContain("25%");
      expect(formatGachaRateText("N", banner)).toContain("贴纸");

      expect(
        getHighestRarityResult([
          { rarity: "N", kind: "shards", itemId: "s1" },
          { rarity: "SR", kind: "hit", itemId: "hit:ink" },
          { rarity: "R", kind: "cover", itemId: "cover:night" },
        ])?.rarity,
      ).toBe("SR");

      const split = splitGachaAwards([
        { id: "a1", kind: "form", source: { type: "gacha" } },
        { id: "a2", kind: "stars", source: { type: "achievement" } },
      ]);
      expect(split.shown).toHaveLength(1);
      expect(split.other).toHaveLength(1);
    });

    it("supports two-step armed shop purchase and wishlist pinning", async () => {
      let owned = false;
      const { game, callSpy } = createFakeGame((method) => {
        if (method === "shop.catalog") {
          return {
            refreshAt: Date.now() + 7200_000,
            shelves: {
              daily: [
                {
                  sku: "sku-neon",
                  kind: "hit",
                  itemId: "hit:neon",
                  name: "霓虹电弧",
                  price: { stars: 200 },
                  discount: 0.8,
                  owned,
                },
              ],
            },
          };
        }
        if (method === "shop.buy") {
          owned = true;
          return { awards: [{ kind: "item", id: "hit:neon" }] };
        }
        return {};
      });
      const fx = createFakeFx();
      const loadout = createLoadoutMode({ game, fx });
      const shop = createShopMode({ game, fx, loadout });

      const host = document.createElement("div");
      document.body.append(host);
      await shop.mountShop(host);

      const buy = host.querySelector<HTMLButtonElement>(".pks-buy");
      expect(buy?.textContent).toBe("购买");
      buy!.click();
      expect(buy?.textContent).toBe("确认购买");
      expect(callSpy.mock.calls.some(([m]) => m === "shop.buy")).toBe(false);

      buy!.click();
      await vi.waitFor(() => {
        expect(host.querySelector(".pks-owned")?.textContent).toBe("已拥有");
      });
      expect(callSpy).toHaveBeenCalledWith("shop.buy", { sku: "sku-neon" });
    });

    it("renders wardrobe forms, awakening checklist, loadout picker, codex tabs, and gacha pull", async () => {
      vi.useFakeTimers();
      const forms = [
        createFakeForm({
          id: "daily",
          name: "日常碧琪",
          owned: true,
          equipped: true,
          level: { lv: 10, xp: 100, next: 0 },
          awaken: { text: "连胜 5 场", progress: 5, count: 5, shards: 20, ready: true },
        }),
        createFakeForm({
          id: "alicorn",
          name: "天角碧琪",
          rarity: "SSR",
          owned: false,
          equipped: false,
          howToGet: "扭蛋获得",
        }),
      ];
      const { game, callSpy, markSeenSpy } = createFakeGame(
        (method) => {
          if (method === "monsters.list") {
            return {
              monsters: [{ id: "m1", species: "echo-bat", name: "回声蝙蝠", state: "captured" }],
            };
          }
          if (method === "gacha.banners") {
            return [
              {
                id: "star",
                name: "星星扭蛋",
                rates: { SSR: 0.02, SR: 0.1, R: 0.3, N: 0.58 },
                pity: { sr: 10, ssr: 60, softStart: 45, count: { sr: 2, ssr: 12 } },
                cost: { single: { stars: 100 }, ten: { stars: 900 }, firstTen: true },
              },
            ];
          }
          if (method === "gacha.pull") {
            return {
              results: [{ rarity: "SSR", kind: "form", itemId: "alicorn", dup: false }],
              awards: [{ id: "aw-1", kind: "form", source: { type: "gacha" } }],
            };
          }
          return { awards: [] };
        },
        undefined,
        forms,
      );
      const fx = createFakeFx();
      const loadout = createLoadoutMode({ game, fx });
      const shop = createShopMode({ game, fx, loadout });

      // Wardrobe
      const wrHost = document.createElement("div");
      document.body.append(wrHost);
      const wrRt = await shop.mountWardrobe(wrHost, { local: () => ({}) });
      const awakenBtn = wrHost.querySelector<HTMLButtonElement>(".pks-awaken .pkg-btn");
      expect(awakenBtn?.disabled).toBe(false);
      expect(wrHost.querySelectorAll(".pkl-pick")).toHaveLength(4);
      wrRt?.unmount?.();

      // Codex
      const cdHost = document.createElement("div");
      document.body.append(cdHost);
      await shop.mountCodex(cdHost, { local: () => ({}) });
      expect(cdHost.querySelectorAll(".pks-dex__card")).toHaveLength(16);
      expect(cdHost.querySelector('.pks-dex__card[data-state="caught"]')).not.toBeNull();

      // Gacha (flat fallback + SSR cinematic + result sheet + ack)
      const gaHost = document.createElement("div");
      document.body.append(gaHost);
      const gaRt = await shop.mountGacha(gaHost, { local: () => ({}) });
      expect(gaHost.querySelector(".pks-ga__flat")).not.toBeNull();
      const singleBtn = gaHost.querySelector<HTMLButtonElement>(".pks-pull");
      singleBtn!.click();
      await vi.waitFor(() => {
        expect(gaHost.querySelector(".pks-results")).not.toBeNull();
      });
      expect(fx.cinematic).toHaveBeenCalledOnce();
      gaHost.querySelector<HTMLButtonElement>(".pks-results__ok")!.click();
      vi.advanceTimersByTime(300);
      await vi.waitFor(() => {
        expect(markSeenSpy).toHaveBeenCalledWith(["aw-1"]);
      });
      expect(callSpy).toHaveBeenCalledWith("awards.ack", { ids: ["aw-1"] });
      gaRt?.unmount?.();
    });

    it("guards codex tab switches and detached hosts with revision/ticket ownership and atomic paint", async () => {
      const pendingMonsters: Array<{
        filter: string;
        resolve: (value: { monsters: Array<{ species: string }> }) => void;
      }> = [];
      let releasePreload: (() => void) | null = null;
      const preloadGate = new Promise<void>((resolve) => {
        releasePreload = resolve;
      });
      const forms: StudyGameForm[] = [
        createFakeForm({ id: "pinkie", name: "碧琪", owned: true, awakened: false }),
      ];
      const { game } = createFakeGame(
        (method, params) => {
          if (method === "monsters.list") {
            return new Promise<{ monsters: Array<{ species: string }> }>((resolve) => {
              pendingMonsters.push({ filter: String(params?.filter ?? ""), resolve });
            });
          }
          if (method === "shop.catalog") {
            return { shelves: { permanent: [{ kind: "hit", itemId: "hit:ink", name: "墨水" }] } };
          }
          return {};
        },
        undefined,
        forms,
      );
      const origManifest = game.manifest;
      game.manifest = vi.fn(async () => {
        await preloadGate;
        return origManifest();
      });

      const fx = createFakeFx();
      const loadout = createLoadoutMode({ game, fx });
      const shop = createShopMode({ game, fx, loadout });

      const host = document.createElement("div");
      document.body.append(host);

      const mountPromise = shop.mountCodex(host, { local: () => ({}) });
      const tabBtn = (label: string) =>
        [...host.querySelectorAll<HTMLButtonElement>(".pkg-seg button")].find(
          (b) => b.textContent === label,
        )!;

      // User clicks "收藏品" before initial preload resolves: initial !revision guard must not clobber it.
      tabBtn("收藏品").click();
      await vi.waitFor(() => {
        expect(host.querySelector(".pks-dex.is-items")).not.toBeNull();
      });
      releasePreload!();
      await mountPromise;
      expect(host.querySelector(".pks-dex.is-items")).not.toBeNull();
      expect(pendingMonsters).toHaveLength(0);

      // Switch to "错题怪" (request batch 0..1), then immediately to "收藏品": late monsters reply must be dropped.
      tabBtn("错题怪").click();
      await vi.waitFor(() => expect(pendingMonsters).toHaveLength(2));
      tabBtn("收藏品").click();
      await vi.waitFor(() => expect(host.querySelector(".pks-dex.is-items")).not.toBeNull());
      for (const req of pendingMonsters.slice(0, 2)) {
        req.resolve({ monsters: req.filter === "captured" ? [{ species: "echo-bat" }] : [] });
      }
      await Promise.resolve();
      await Promise.resolve();
      expect(host.querySelector(".pks-dex.is-items")).not.toBeNull();

      // Switch monsters -> forms -> monsters: newer monsters reply (batch 4..5) must not be overwritten by older (batch 2..3).
      tabBtn("错题怪").click();
      await vi.waitFor(() => expect(pendingMonsters).toHaveLength(4));
      tabBtn("形态").click();
      await vi.waitFor(() => expect(host.querySelector(".pks-dex.is-forms")).not.toBeNull());
      tabBtn("错题怪").click();
      await vi.waitFor(() => expect(pendingMonsters).toHaveLength(6));

      for (const req of pendingMonsters.slice(4, 6)) {
        req.resolve({ monsters: req.filter === "captured" ? [{ species: "paper-fox" }] : [] });
      }
      await vi.waitFor(() => {
        const names = [...host.querySelectorAll('.pks-dex__card[data-state="caught"] b')].map(
          (el) => el.textContent,
        );
        expect(names).toEqual(["纸狐"]);
      });
      for (const req of pendingMonsters.slice(2, 4)) {
        req.resolve({ monsters: req.filter === "captured" ? [{ species: "echo-bat" }] : [] });
      }
      await Promise.resolve();
      await Promise.resolve();
      expect(
        [...host.querySelectorAll('.pks-dex__card[data-state="caught"] b')].map(
          (el) => el.textContent,
        ),
      ).toEqual(["纸狐"]);

      // Detaching host while a tab request is in-flight prevents painting into the detached DOM.
      tabBtn("错题怪").click();
      await vi.waitFor(() => expect(pendingMonsters).toHaveLength(8));
      host.remove();
      for (const req of pendingMonsters.slice(6, 8)) {
        req.resolve({ monsters: req.filter === "captured" ? [{ species: "echo-bat" }] : [] });
      }
      await Promise.resolve();
      await Promise.resolve();
      expect(host.querySelector(".pks-dex")).toBeNull();
    });
  });

  // ───────────── 4. World ─────────────
  describe("world", () => {
    it("computes S-curve layout, flat pin positions, initial region, and map mode", () => {
      const regions: StudyWorldRegion[] = [
        {
          id: "r1",
          name: "听力港",
          order: 1,
          nodes: [{ id: "n1", name: "起点", state: "gold" }],
        },
        {
          id: "r2",
          name: "词汇森林",
          order: 2,
          nodes: [
            { id: "n2", name: "树梢", state: "lit" },
            { id: "n3", name: "守关", kind: "guard", state: "fog" },
          ],
        },
      ];
      const single = layoutWorldNodes(regions[0].nodes);
      expect(single[0].x).toBeCloseTo(0, 5);
      const pair = layoutWorldNodes(regions[1].nodes);
      expect(pair[0].x).toBeCloseTo(-0.82, 5);
      expect(pair[1].x).toBeCloseTo(0.82, 5);
      expect(computeFlatPinPosition({ x: 0, z: 0.5 })).toStrictEqual([500, 360]);

      expect(resolveInitialRegionIndex(regions, null)).toBe(1);
      expect(resolveInitialRegionIndex(regions, "r1")).toBe(0);
      expect(resolveInitialMapMode(undefined, { tier: "quiet" })).toBe("flat");
      expect(resolveInitialMapMode(undefined, { book: "flat" })).toBe("flat");
      expect(resolveInitialMapMode(undefined, { tier: "standard" })).toBe("3d");
      expect(resolveInitialMapMode("3d", { tier: "quiet" })).toBe("3d");
    });

    it("falls back to flat SVG map, opens node card, starts node, and switches regions via arrows", async () => {
      const { game, startNodeSpy } = createFakeGame((method) => {
        if (method === "world") {
          return {
            title: "上岸之书",
            regions: [
              {
                id: "vocab",
                name: "词汇森林",
                order: 2,
                nodes: [{ id: "v1", name: "守关", kind: "guard", state: "lit", monsters: 1 }],
              },
              {
                id: "listening",
                name: "听力港",
                order: 1,
                nodes: [{ id: "l1", name: "第一港", state: "fog", due: 2 }],
              },
            ],
          };
        }
        return {};
      });
      const fx = createFakeFx();
      const { desk } = createFakeDesk();
      const world = createWorldMode({ game, fx, desk });

      const host = document.createElement("div");
      document.body.append(host);
      const rt = await world.mountMap(host, { local: () => ({}) });
      expect(rt?.page?.mode()).toBe("flat");
      expect(rt?.page?.regions[0].id).toBe("listening");

      const pin = host.querySelector<HTMLButtonElement>(".pkw-pin");
      pin!.click();
      const card = host.querySelector<HTMLElement>(".pkw-card");
      expect(card?.hidden).toBe(false);
      card!.querySelector<HTMLButtonElement>(".pkg-btn")!.click();
      expect(startNodeSpy).toHaveBeenCalledWith(
        expect.objectContaining({ id: "l1" }),
        "learn",
        expect.any(HTMLButtonElement),
      );

      rt?.keydown?.(new KeyboardEvent("keydown", { key: "ArrowRight" }));
      await vi.waitFor(() => {
        expect(host.querySelector(".pkw-pin")?.textContent).toContain("守");
      });
      rt?.unmount?.();
    });
  });

  // ───────────── 5. Exam ─────────────
  describe("exam", () => {
    it("formats timer/score/verdict, detects latin text, splits TTS lines, and picks preferred voices", async () => {
      expect(formatExamMmss(125_000)).toBe("02:05");
      expect(formatExamMmss(-1000)).toBe("00:00");
      expect(formatExamScore(72.34)).toBe("72.3");
      expect(formatExamVerdict(75)).toBe("稳过线以上");
      expect(formatExamVerdict(64)).toContain("及格线");
      expect(formatExamVerdict(52.5)).toContain("7.5");
      expect(isPureLatinText("Hello — world…")).toBe(true);
      expect(isPureLatinText("中文测试")).toBe(false);

      expect(splitTtsDialogueLines("W: Hello?\nM: Hi there.")).toStrictEqual([
        { gender: "f", text: "Hello?" },
        { gender: "m", text: "Hi there." },
      ]);

      const spoken: string[] = [];
      const speech: ExamSpeechSynthesisLike = {
        getVoices: () => [
          { name: "Samantha", lang: "en-US" },
          { name: "Samantha (Enhanced)", lang: "en-US" },
          { name: "Alex", lang: "en-US" },
        ],
        cancel: vi.fn<() => void>(),
        speak: (u) => {
          spoken.push(`${u.voice?.name}:${u.text}`);
          const handlers = (u as unknown as { endHandlers: Array<() => void> }).endHandlers;
          for (const h of handlers) {
            h();
          }
        },
      };
      const tts = createExamTts({
        speech,
        wait: async () => {},
        createUtterance: (text) => {
          const endHandlers: Array<() => void> = [];
          return {
            text,
            lang: "",
            rate: 1,
            voice: null,
            endHandlers,
            addEventListener: (ev: "end" | "error", fn: () => void) => {
              if (ev === "end") {
                endHandlers.push(fn);
              }
            },
          } as unknown as ExamSpeechUtteranceLike;
        },
      });
      expect(tts.pick("f")?.name).toBe("Samantha (Enhanced)");
      expect(tts.pick("m")?.name).toBe("Alex");
      expect(await tts.play({ text: "W: Good morning.\nM: Morning!", repeat: 2 })).toBe(true);
      expect(spoken).toStrictEqual([
        "Samantha (Enhanced):Good morning.",
        "Alex:Morning!",
        "Samantha (Enhanced):Good morning.",
        "Alex:Morning!",
      ]);
    });

    it("runs quiet exam hall with zero FX, draft persistence, autosave, escape guard, and time-up submit", async () => {
      vi.useFakeTimers();
      let nowMs = 1_000_000;
      const storage = createMemoryStorage();
      const { game, callSpy } = createFakeGame((method) => {
        if (method === "exam.save") {
          return { savedAt: nowMs };
        }
        if (method === "exam.submit") {
          return { attemptId: "ex-1", status: "grading" };
        }
        return {};
      });
      const fx = createFakeFx();
      const rootEl = document.createElement("div");
      rootEl.id = "pinkie-study-desk";
      document.body.append(rootEl);
      const { desk } = createFakeDesk(rootEl);

      const exam = createExamMode({
        game,
        fx,
        desk,
        storage,
        audioFactory: () => createFakeAudio(),
        now: () => nowMs,
      });

      const start: ExamStartPayload = {
        attemptId: "ex-1",
        title: "2025年6月B级真题",
        endsAt: nowMs + 60_000,
        audio: { url: "https://audio.test/p1.mp3" },
        paper: {
          kind: "real",
          sections: [
            {
              id: "listening",
              title: "Part I Listening",
              timeMin: 15,
              items: [
                { id: "i1", part: "A", kind: "listen-response", points: 1, options: ["Yes", "No"] },
              ],
            },
            {
              id: "writing",
              title: "Part V Writing",
              timeMin: 25,
              items: [
                { id: "i2", part: "A", kind: "writing", points: 15, prompt: "Write a letter." },
              ],
            },
          ],
        },
      };

      const onDone = vi.fn<(attemptId: string, timeUp: boolean) => void>();
      const hall = exam.openHall({ start, onDone });
      expect(hall).toBeDefined();
      expect(rootEl.dataset.exam).toBe("on");
      expect(rootEl.querySelector(".pke-record")).not.toBeNull();
      // Zero FX during exam
      expect(fx.hit).not.toHaveBeenCalled();
      expect(fx.sfx).not.toHaveBeenCalled();

      // Answer radio option -> persisted to draft
      rootEl.querySelector<HTMLButtonElement>(".pke-opt")!.click();
      expect(storage.getItem("pinkie.exam.draft.ex-1")).toContain('"i1":0');

      // Escape with no modal does NOT close hall
      hall!.escape();
      expect(rootEl.querySelector(".pke-hall")).not.toBeNull();

      // Await the autosave acknowledgement, not just the call, before hitting the deadline.
      nowMs += 15_000;
      await vi.advanceTimersByTimeAsync(15_000);
      expect(callSpy).toHaveBeenCalledWith("exam.save", {
        attemptId: "ex-1",
        answers: { i1: 0 },
      });
      expect(rootEl.querySelector(".pke-save")?.textContent).toMatch(/^已保存 /);
      expect(onDone).not.toHaveBeenCalled();

      // Countdown hits 0 -> a final save is acknowledged and the attempt is submitted once.
      nowMs += 46_000;
      await vi.advanceTimersByTimeAsync(1000);
      expect(callSpy.mock.calls).toEqual([
        ["exam.save", { attemptId: "ex-1", answers: { i1: 0 } }],
        ["exam.save", { attemptId: "ex-1", answers: {} }],
        ["exam.submit", { attemptId: "ex-1" }],
      ]);
      expect(onDone).toHaveBeenCalledExactlyOnceWith("ex-1", true);
      expect(storage.getItem("pinkie.exam.draft.ex-1")).toBeNull();
      expect(rootEl.dataset.exam).toBeUndefined();
    });

    it("guards the boss animation and preserves exam line breaks and WebKit blur", () => {
      const source = readFileSync(path.join(here, "exam.ts"), "utf8");
      expect(source).toMatch(
        /!doc\(\)\.documentElement\.hasAttribute\("data-pinkie-reduce-motion"\)\s*&&\s*typeof art\.animate === "function"\s*\)\s*\{\s*art\.animate\(/,
      );
      const css = readFileSync(path.resolve(here, "../../styles/study-game-exam.css"), "utf8");
      expect(css).toMatch(/\.pke-item__q\s*\{[^}]*white-space:\s*pre-wrap/);
      expect(css).toMatch(/\.pke-note p[^{]*\{[^}]*white-space:\s*pre-wrap/);
      expect(css).toContain("-webkit-backdrop-filter:");
    });

    it("plays skippable bossSettle with broken beam cinematic and renders report & lobby", async () => {
      const { game, playSpy } = createFakeGame((method) => {
        if (method === "boss.state") {
          return { phase: "normal", hpPercent: 60, daysLeft: 0, gap: 5, bestPredicted: 65 };
        }
        if (method === "exam.papers") {
          return {
            papers: [
              {
                paperId: "sim-1",
                title: "仿真卷 1",
                status: "ready",
                attempts: 0,
                createdAt: Date.now(),
              },
              { paperId: "sim-fail", title: "失败卷", status: "failed" },
            ],
            real: [
              { paperId: "r-2024-12", title: "2024年12月", year: 2024, month: 12, audio: true },
            ],
            realStatus: { found: 1, ready: 1, mounted: true },
          };
        }
        if (method === "boss.realScore") {
          return { passed: true, score: 82, awards: [{ kind: "seals", amount: 2 }] };
        }
        return {};
      });
      const fx = createFakeFx();
      const { desk } = createFakeDesk();
      const exam = createExamMode({ game, fx, desk, wait: async () => {} });

      const host = document.createElement("div");
      document.body.append(host);
      await exam.bossSettle(host, {
        score: 88,
        bossBefore: { hpPercent: 30, phase: "normal" },
        bossAfter: { hpPercent: 0, phase: "broken" },
        sections: [{ id: "vocab", score: 14, max: 15, crit: true }],
        awards: [{ kind: "stars", amount: 100 }],
      });
      expect(fx.hit).toHaveBeenCalledOnce();
      expect(fx.cinematic).toHaveBeenCalledWith("beam", expect.objectContaining({ text: "破防" }));
      expect(playSpy).toHaveBeenCalledOnce();

      exam.report(host, {
        score: 76,
        sections: [{ id: "reading", score: 28, max: 35 }],
        explained: [{ no: 12, standard: "C", yours: "A", text: "语境提示" }],
        notes: { writing1: { score: 12, reason: "结构清晰" } },
        review: { text: "稳稳过线！" },
        monstersSpawned: [{ id: "m1" }],
      });
      expect(host.querySelector(".pke-report")?.textContent).toContain("稳稳过线");
      expect(host.querySelector(".pke-mons")?.textContent).toContain("1 道错题");

      const lobbyHost = document.createElement("div");
      document.body.append(lobbyHost);
      const rt = await exam.mountExam(lobbyHost);
      expect(lobbyHost.querySelectorAll(".pke-prow")).toHaveLength(1);
      const scoreInput = lobbyHost.querySelector<HTMLInputElement>(".pke-real input");
      scoreInput!.value = "82";
      lobbyHost.querySelector<HTMLButtonElement>(".pke-real .pkg-btn")!.click();
      await vi.waitFor(() => {
        expect(fx.cinematic).toHaveBeenCalledWith(
          "curtain",
          expect.objectContaining({ text: "上岸" }),
        );
      });
      rt.unmount?.();
    });
  });

  // ───────────── 6. Practice ─────────────
  describe("practice", () => {
    it("parses letter choices, classifies points, recommends next battle, and ranks results", () => {
      expect(letterChoices("A — Invoice\nB: Receipt\nA — Dup")).toStrictEqual([
        { letter: "A", text: "Invoice" },
        { letter: "B", text: "Receipt" },
      ]);
      expect(formatPracticePct(null)).toBe("—");
      expect(formatPracticePct(82)).toBe("82%");

      expect(classifyPointState({ id: "p1", name: "时态", total: 10, done: 4, acc: 50 })).toBe(
        "weak",
      );
      expect(classifyPointState({ id: "p2", name: "语态", total: 10, done: 0, acc: null })).toBe(
        "new",
      );
      expect(classifyPointState({ id: "p3", name: "虚拟", total: 10, done: 8, acc: 90 })).toBe(
        "clear",
      );
      expect(classifyPointState({ id: "p4", name: "非谓语", total: 10, done: 2, acc: 70 })).toBe(
        "open",
      );

      expect(
        computePracticeRecommendation({
          total: 50,
          wrong: 8,
          points: [{ id: "p1", name: "时态", total: 10, done: 4, acc: 40 }],
        }).kick,
      ).toBe("WEAK POINT");
      expect(computePracticeRecommendation({ total: 50, wrong: 6, points: [] }).kick).toBe(
        "REMATCH",
      );
      expect(
        computePracticeRecommendation({
          total: 50,
          wrong: 1,
          points: [{ id: "p2", name: "从句", total: 8, done: 0 }],
        }).kick,
      ).toBe("NEW GROUND");
      expect(computePracticeRecommendation({ total: 50, wrong: 1, points: [] }).kick).toBe(
        "RANDOM",
      );

      expect(computePracticeRank({ scored: 10, correct: 10, lost: false })).toBe("S");
      expect(computePracticeRank({ scored: 10, correct: 8, lost: false })).toBe("A");
      expect(computePracticeRank({ scored: 10, correct: 6, lost: false })).toBe("B");
      expect(computePracticeRank({ scored: 10, correct: 4, lost: false })).toBe("C");
      expect(computePracticeRank({ scored: 10, correct: 10, lost: true })).toBe("D");

      expect(
        computePracticeSplitKey({ itemId: "1", qkind: "passage-choice", material: "m1" }),
      ).toBe("m1");
      expect(
        computePracticeSplitKey({ itemId: "2", qkind: "term-match", material: "m1" }),
      ).toBeNull();
      expect(
        computePracticeSplitKey({ itemId: "3", qkind: "listen-dictation", material: "m2" }),
      ).toBe("m2");
      expect(
        computePracticeSplitKey({ itemId: "4", qkind: "listen-dialogue", material: "m3" }),
      ).toBeNull();
    });

    it("keeps the practice entry and question selectors used by redo-qa distinct", () => {
      const src = readFileSync(path.join(here, "practice.ts"), "utf8");
      expect(src).toContain("pane.state.practiceSet = ");
      for (const name of [
        "pkp-set",
        "pkp-quick",
        "pkp-points",
        "pkg-seg",
        "pkq-opt",
        "pkq-input",
        "pkq-essay",
        "pkq-fb",
        "pkq-result",
      ]) {
        expect(src).toContain(name);
      }
      for (const name of [
        "pk-drill-q",
        "pk-drill-count",
        "pkb-opt",
        "pkp-letter",
        "pkp-input",
        "pkp-essay",
        "pk-drill-check",
        "pkp-fb",
        "pkb-result",
      ]) {
        expect(src).not.toContain(name);
      }
    });

    it("forwards Escape once and unmounts the latest set after repeated replay", async () => {
      const { desk, paneState, goSpy } = createFakeDesk();
      const { stageHost, instances } = createFakeStageHost();
      let seq = 0;
      const nextSet = () => ({
        setId: String(++seq),
        mode: "random",
        items: [{ itemId: "q", qkind: "choice", prompt: "Choose", options: ["A", "B"] }],
      });
      paneState.practiceSet = nextSet();
      const { game } = createFakeGame((method) => {
        if (method === "practice.start") {
          return nextSet();
        }
        if (method === "practice.answer") {
          return { correct: true, answer: 0, key: "A", combo: 1 };
        }
        return { scored: 1, correct: 1, maxCombo: 1, awards: [] };
      });
      const host = document.createElement("div");
      document.body.append(host);
      const practice = createPracticeMode({ desk, game, stage: stageHost, fx: createFakeFx() });
      const rt = practice.mountSet(host, { local: () => paneState });
      for (let round = 1; round <= 3; round++) {
        rt.keydown!(new KeyboardEvent("keydown", { key: "Escape" }));
        expect(goSpy).toHaveBeenCalledTimes(round);
        if (round === 3) {
          break;
        }
        const option = host.querySelector<HTMLButtonElement>(".pkq-opt")!;
        option.click();
        option.click();
        await vi.waitFor(() => expect(host.querySelector(".pkq-fb .pkq-next")).not.toBeNull());
        host.querySelector<HTMLButtonElement>(".pkq-fb .pkq-next")!.click();
        await vi.waitFor(() => expect(host.querySelector(".pkq-again")).not.toBeNull());
        host.querySelector<HTMLButtonElement>(".pkq-again")!.click();
        await vi.waitFor(() => expect(instances).toHaveLength(round + 1));
      }
      rt.unmount!();
      expect(instances[2].destroy).toHaveBeenCalledOnce();
    });

    it("orchestrates practice set: skill eliminate, knockdown/revive, explain on demand, and finish rank", async () => {
      let answerStep = 0;
      const { game, callSpy } = createFakeGame((method) => {
        if (method === "practice.skill") {
          return {
            skill: { kind: "eliminate", name: "排除", ready: false },
            removed: { q1: [2, 3] },
            used: { kind: "eliminate" },
          };
        }
        if (method === "practice.answer") {
          answerStep += 1;
          if (answerStep === 1) {
            return {
              correct: false,
              answer: 0,
              key: "A",
              why: "固定搭配",
              combo: 0,
              battle: { hp: { current: 0, max: 3, down: true }, down: true },
            };
          }
          return {
            correct: true,
            answer: 1,
            key: "B",
            combo: 1,
            awards: [{ kind: "stars", amount: 12 }],
          };
        }
        if (method === "practice.revive") {
          return { hp: { current: 1, max: 3, down: false }, down: false };
        }
        if (method === "practice.explain") {
          return { text: "解析讲解" };
        }
        if (method === "practice.finish") {
          return { scored: 2, correct: 1, maxCombo: 1, awards: [{ kind: "stars", amount: 10 }] };
        }
        return {};
      });
      const fx = createFakeFx();
      const { desk } = createFakeDesk();
      const { stageHost, instances } = createFakeStageHost();
      const loadout = createLoadoutMode({ game, fx });
      const practice = createPracticeMode({ game, fx, desk, stage: stageHost, loadout });

      const setData: PracticeSetData = {
        setId: "set-1",
        mode: "random",
        title: "随机 2 题",
        battle: {
          hp: { current: 1, max: 3 },
          skill: { kind: "eliminate", name: "排除", ready: true },
        },
        items: [
          { itemId: "q1", qkind: "choice", prompt: "Choose ___.", options: ["A", "B", "C", "D"] },
          { itemId: "q2", qkind: "choice", prompt: "Second ___.", options: ["A", "B", "C", "D"] },
        ],
      };

      const host = document.createElement("div");
      document.body.append(host);
      const rt = practice.mountSet(host, { local: () => ({ practiceSet: setData }) });

      // Press 'q' to trigger eliminate skill -> disables options 2 & 3
      rt.keydown!(new KeyboardEvent("keydown", { key: "q" }));
      await vi.waitFor(() => {
        expect(host.querySelectorAll(".pkq-opt.is-out")).toHaveLength(2);
      });

      // Click option B twice (select -> submit) -> triggers wrong + knockdown
      const optB = host.querySelectorAll<HTMLButtonElement>(".pkq-opt")[1];
      optB.click();
      optB.click();
      await vi.waitFor(() => {
        expect(host.querySelector(".pkq-fb")).not.toBeNull();
      });

      // Click 「看看哪里错了」 -> opens downCard requiring flip before revive
      host.querySelector<HTMLButtonElement>(".pkq-fb .pkq-next")!.click();
      const upBtn = host.querySelector<HTMLButtonElement>(".pkq-down .pkq-act");
      expect(upBtn?.getAttribute("aria-disabled")).toBe("true");
      host.querySelector<HTMLButtonElement>(".pkq-down__row")!.click();
      expect(upBtn?.getAttribute("aria-disabled")).toBe("false");

      // Click revive -> advances to q2
      upBtn!.click();
      await vi.waitFor(() => {
        expect(instances[0].rise).toHaveBeenCalledOnce();
      });
      expect(host.querySelector(".pkq-chip.is-no")?.textContent).toBe("02 / 02");

      // Answer q2 correctly and finish
      const q2OptB = host.querySelectorAll<HTMLButtonElement>(".pkq-opt")[1];
      q2OptB.click();
      q2OptB.click();
      await vi.waitFor(() => {
        expect(host.querySelector(".pkq-fb")).not.toBeNull();
      });
      host.querySelector<HTMLButtonElement>(".pkq-fb .pkq-next")!.click();
      await vi.waitFor(() => {
        expect(host.querySelector(".pkq-result")).not.toBeNull();
      });
      expect(host.querySelector<HTMLElement>(".pkq-result")?.dataset.rank).toBe("C");
      expect(callSpy).toHaveBeenCalledWith("practice.finish", { setId: "set-1" });
      rt.unmount!();
    });
  });

  // ───────────── 7. Composer, Hygiene & CSS Invariants ─────────────
  describe("composer, hygiene, and CSS invariants", () => {
    it("registers all 10 study game mode views through createStudyGameModes", () => {
      const { game } = createFakeGame();
      const fx = createFakeFx();
      const { desk, views } = createFakeDesk();
      const { stageHost } = createFakeStageHost();

      const modes = createStudyGameModes({ game, fx, desk, stage: stageHost });
      expect(modes.registerAll()).toBe(true);
      expect([...views.keys()].toSorted((a, b) => a.localeCompare(b))).toStrictEqual([
        "gamecodex",
        "gameexam",
        "gamegacha",
        "gameguard",
        "gamehunt",
        "gamemap",
        "gamepracset",
        "gamepractice",
        "gameshop",
        "gamewardrobe",
      ]);
      expect(views.get("gameguard")?.wide).toBe(720);
      expect(views.get("gamehunt")?.wide).toBe(720);
      expect(fx.registerScene).toHaveBeenCalledTimes(2);
    });

    it("contains zero MutationObserver and zero window.__* globals across all mode modules", () => {
      const moduleFiles = [
        "types.ts",
        "loadout.ts",
        "battle.ts",
        "shop.ts",
        "world.ts",
        "exam.ts",
        "practice.ts",
      ];
      for (const file of moduleFiles) {
        const src = readFileSync(path.join(here, file), "utf8");
        expect(src).not.toContain("MutationObserver");
        expect(src).not.toMatch(/window\.__/);
      }
    });

    it("supports the loadout night attribute, night camp tabs and compact 720p layout", () => {
      const read = (name: string) =>
        readFileSync(
          path.resolve(here, "../../styles/study-game-" + name + ".css"),
          "utf8",
        ).replace(/\s+/g, "");
      expect(read("loadout")).toContain("[data-pinkie-night]");
      const hud = read("hud");
      expect(hud).toContain(
        '#pinkie-study-desk[data-theme="night"].pkg-segbutton[aria-selected="true"]{background:rgba(240,103,159,0.24);color:#f59ac2;box-shadow:inset0001pxrgba(240,103,159,0.45);}',
      );
      expect(hud).toContain(
        ".pkg-entry__book{position:absolute;top:10px;right:12px;width:30px;height:40px;",
      );
      const compact = hud.split("@media(max-height:760px)")[1];
      expect(compact).toContain(".pkg-entry__book{top:6px;right:8px;width:22px;height:28px;");
      expect(compact).toContain(".view.pkg-camp{gap:12px;padding-block:14px16px;}");
      expect(compact).toContain(".pkg-camp__body{gap:16px;");
      expect(compact).toContain(".pkg-side{gap:10px;");
      expect(compact).not.toContain("padding:14px22px");
    });

    it.each(modeStyles)("verifies study-game-%s.css invariants", (mode) => {
      const css = readFileSync(path.resolve(here, `../../styles/study-game-${mode}.css`), "utf8");
      expect(css.length).toBeGreaterThan(1000);
      expect(css).not.toContain("light-dark(");
      expect(css).not.toContain("!important");

      // Strip block comments and quoted strings before checking brace balance
      const stripped = css
        .replace(/\/\*[\s\S]*?\*\//g, "")
        .replace(/"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'/g, '""');
      let depth = 0;
      let minDepth = 0;
      for (const ch of stripped) {
        if (ch === "{") {
          depth += 1;
        } else if (ch === "}") {
          depth -= 1;
          minDepth = Math.min(minDepth, depth);
        }
      }
      expect(minDepth).toBe(0);
      expect(depth).toBe(0);
    });
  });
});
