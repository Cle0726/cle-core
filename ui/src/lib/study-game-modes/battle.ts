// Ported from super-pinkie/ui/injections/laolao-game-battle.js (K6-22b, Hotspot #28).
// Preserves all combo/crit/timing/guard/cinematic/skip/leave-confirm/keyboard invariants.

import { createStudyProgress } from "./game-progress.ts";
import type {
  StudyDeskViewContext,
  StudyDrillHost,
  StudyFormStageHost,
  StudyFormStageLive,
  StudyGameAward,
  StudyGameForm,
  StudyGameFxHost,
  StudyLoadoutApi,
  StudyModeBaseDeps,
  StudyMonsterRecord,
  StudyRewardHost,
  StudyStageHost,
  StudyViewRuntime,
  StudyWorldData,
} from "./types.ts";

export const BATTLE_ULT_TITLES: Record<string, string> = {
  burst: "新星",
  slash: "一闪",
  spell: "星阵",
  curtain: "谢幕",
  ink: "泼墨",
  warp: "跃迁",
  rain: "星落",
  stamp: "落印",
  beam: "天光",
};

export const BATTLE_GUARDIANS: Record<string, string> = {
  listening: "echo-bat",
  vocab: "block-golem",
  grammar: "ink-slime",
  reading: "bookworm",
  translation: "lost-crane",
  writing: "inkpot-imp",
  other: "fog-puff",
};

export const BATTLE_REGION_NAMES: Record<string, string> = {
  listening: "听力港",
  vocab: "词汇森林",
  grammar: "语法工坊",
  reading: "阅读图书馆",
  translation: "翻译桥",
  writing: "写作塔",
  other: "迷雾",
};

export const BATTLE_LEVEL_TONES: readonly string[] = [
  "",
  "#8FA8C8",
  "#C99A4A",
  "#C8577A",
  "#8E5BD8",
  "#E2C07A",
];

export const BATTLE_SPECIES_SCENE: Record<string, string> = {
  "echo-bat": "listening",
  "shell-crab": "listening",
  "block-golem": "vocab",
  "sticky-ghost": "vocab",
  "quiz-shroom": "vocab",
  "ink-slime": "grammar",
  "tangle-yarn": "grammar",
  "clock-beetle": "grammar",
  bookworm: "reading",
  "paper-fox": "reading",
  "lost-crane": "translation",
  "bridge-troll": "translation",
  "inkpot-imp": "writing",
  "eraser-gnome": "writing",
  "shaving-hog": "writing",
  "fog-puff": "training",
};

export const BATTLE_BAND_SEGMENTS = 8;

/**
 * Overscan for the live form-stage hero canvas, so the figure's hair and jumps are not cut off.
 * The form stage sizes its canvas inline (inset 0, 100% × 100%), which the injection overrode
 * from CSS with an important flag; here it is set inline after mounting.
 */
export const BATTLE_HERO_CANVAS_OVERSCAN: Readonly<Record<string, string>> = Object.freeze({
  left: "-18%",
  top: "-22%",
  right: "auto",
  bottom: "auto",
  width: "136%",
  height: "122%",
});

export const BATTLE_TARGET_SVG =
  '<svg viewBox="0 0 120 120" aria-hidden="true"><defs><radialGradient id="pkb-paper" cx="45%" cy="38%"><stop offset="0" stop-color="#FFFDF8"/><stop offset="1" stop-color="#EFE4D8"/></radialGradient></defs><circle cx="60" cy="60" r="54" fill="url(#pkb-paper)" stroke="#3A2A35" stroke-opacity=".28" stroke-width="1"/><circle cx="60" cy="60" r="42" fill="none" stroke="#3A2A35" stroke-opacity=".22"/><circle cx="60" cy="60" r="30" fill="none" stroke="#DB1F74" stroke-opacity=".55" stroke-width="1.2"/><circle cx="60" cy="60" r="18" fill="none" stroke="#3A2A35" stroke-opacity=".22"/><circle cx="60" cy="60" r="7" fill="#DB1F74" fill-opacity=".85"/><path d="M60 2v14M60 104v14M2 60h14M104 60h14" stroke="#3A2A35" stroke-opacity=".35" stroke-width="1"/></svg>';

export interface BattleEnemySpec {
  kind: "target" | "guard" | "monster" | string;
  id?: string;
  species?: string;
  name?: string;
  level?: number;
  evolved?: boolean;
  note?: string;
  scene?: string;
}

export interface BattleMonsterVariant {
  source?: string;
}

export interface BattleRoute {
  source?: string;
  scope?: { nodeId?: string };
  node?: string;
  forceBattle?: boolean;
}

export interface BattleArenaApi {
  band?: boolean;
  readonly root: HTMLElement;
  readonly foe: HTMLElement;
  readonly hero: HTMLElement;
  readonly threshold: number;
  readonly hp: number;
  place?: (top: HTMLElement) => void;
  setForm: (form: StudyGameForm | null | undefined) => void;
  setEnemy: (next: BattleEnemySpec | null, opts?: { instant?: boolean }) => void;
  setHp: (frac: number, opts?: { instant?: boolean }) => void;
  setCombo: (n: number) => void;
  strike: (opts?: { crit?: boolean; damage?: number; partial?: boolean }) => void;
  dodge: () => void;
  defeat: (opts?: { capture?: boolean }) => void;
  ult: (n: number) => Promise<void>;
  destroy: () => void;
}

export interface BattleAttachHandle {
  arena: BattleArenaApi;
  show: (
    item?: { monster?: StudyMonsterRecord | null; variant?: BattleMonsterVariant | null },
    opts?: { total?: number },
  ) => void;
  strike: (opts?: {
    correct?: boolean;
    firstTry?: boolean;
    learned?: boolean;
    partial?: boolean;
    ms?: number;
  }) => void;
  settled: (opts?: {
    response?: { game?: { awards?: StudyGameAward[] } };
    combo?: number;
    correctCount?: number;
    total?: number;
    ok?: boolean;
  }) => void;
  finish: (summary?: { game?: { awards?: StudyGameAward[] } }) => void;
  detach: () => void;
}

export interface GuardQuestionItem {
  itemId: string;
  prompt: string;
  point?: string;
  source?: string;
  options: string[];
}

export interface GuardPayload {
  attemptId: string;
  items: GuardQuestionItem[];
}

export interface GuardAnswerResponse {
  correct: boolean;
  answer: number;
  combo?: number;
  crit?: boolean;
  damage?: number;
  explain?: string;
}

export interface GuardExplainResponse {
  text?: string;
  error?: string;
}

export interface GuardFinishResponse {
  passed?: boolean;
  perfect?: boolean;
  score?: number;
  awards?: StudyGameAward[];
}

export interface GuardRouteOptions {
  node?: {
    id?: string;
    name?: string;
    region?: string;
  };
  payload?: GuardPayload;
}

export interface BattleModeDeps extends StudyModeBaseDeps {
  stage?: StudyStageHost | null;
  formStage?: StudyFormStageHost | null;
  loadout?: StudyLoadoutApi | null;
  drill?: StudyDrillHost | null;
  reward?: StudyRewardHost | null;
  now?: () => number;
  perfNow?: () => number;
  random?: () => number;
  scheduleTimer?: (fn: () => void, ms: number) => ReturnType<typeof setTimeout>;
  clearTimer?: (id: ReturnType<typeof setTimeout>) => void;
  raf?: (fn: () => void) => number;
}

export function ultThreshold(form?: StudyGameForm | null): number {
  return form?.bonus?.kind === "ultThreshold" ? Number(form.bonus.value) || 10 : 10;
}

export function isBattleReduced(
  desk?: { motion?: { reduced?: boolean } } | null,
  fx?: StudyGameFxHost | null,
): boolean {
  return Boolean(desk?.motion?.reduced) || fx?.settings?.().tier === "quiet";
}

export function computeGaugeFraction(
  combo: number,
  threshold: number,
): { ratio: number; full: boolean } {
  const safeThreshold = Math.max(1, threshold);
  const safeCombo = Math.max(0, combo);
  const mod = safeCombo % safeThreshold;
  const filled = mod || (safeCombo ? safeThreshold : 0);
  return {
    ratio: filled / safeThreshold,
    full: safeCombo > 0 && mod === 0,
  };
}

export function computeStrikeOutcome(opts: {
  combo: number;
  firstTry?: boolean;
  partial?: boolean;
  elapsedMs: number;
  random?: () => number;
}): { nextCombo: number; fast: boolean; crit: boolean; damage: number } {
  const rnd = opts.random ?? Math.random;
  const nextCombo = opts.combo + 1;
  const fast = opts.elapsedMs < 3500;
  const crit = Boolean(
    opts.firstTry && !opts.partial && (nextCombo % 5 === 0 || (fast && nextCombo >= 3)),
  );
  const base = opts.partial ? 48 : 96 + nextCombo * 6;
  const damage = Math.round(base * (crit ? 1.8 : 1) + rnd() * 9);
  return { nextCombo, fast, crit, damage };
}

export function shouldTriggerUlt(opts: {
  ok?: boolean;
  combo: number;
  prevCombo: number;
  threshold: number;
}): boolean {
  return Boolean(
    opts.ok &&
    opts.combo > opts.prevCombo &&
    opts.combo > 0 &&
    opts.combo % Math.max(1, opts.threshold) === 0,
  );
}

export function monsterEnemy(
  monster: StudyMonsterRecord | null | undefined,
  variant?: BattleMonsterVariant | null,
): BattleEnemySpec | null {
  if (!monster) {
    return null;
  }
  const wins = monster.wins ?? 0;
  const note =
    variant?.source === "local"
      ? "碧琪离线 · 原题换了顺序，这次不算收服"
      : wins
        ? `已打赢 ${wins} 次 · 再赢 ${Math.max(0, 2 - wins)} 次收服`
        : "第一次讨伐";
  return {
    kind: "monster",
    id: monster.id,
    species: monster.species,
    name: monster.name,
    level: monster.level,
    evolved: monster.evolved,
    note,
  };
}

function errorMessage(err: unknown, fallback: string): string {
  if (err instanceof Error && err.message) {
    return err.message;
  }
  if (typeof err === "object" && err !== null && "message" in err) {
    const msg = (err as { message?: unknown }).message;
    if (typeof msg === "string" && msg) {
      return msg;
    }
  }
  return fallback;
}

function showDialogModal(dialog: HTMLDialogElement): void {
  if (typeof dialog.showModal === "function") {
    dialog.showModal();
  } else {
    dialog.setAttribute("open", "");
  }
}

function closeDialogModal(dialog: HTMLDialogElement, returnValue: string): void {
  if (typeof dialog.close === "function") {
    dialog.close(returnValue);
  } else {
    dialog.returnValue = returnValue;
    dialog.removeAttribute("open");
    dialog.dispatchEvent(new Event("close"));
  }
}

export function createBattleMode(deps: BattleModeDeps = {}) {
  const doc = () => deps.document ?? document;
  const now = deps.now ?? Date.now;
  const perfNow = deps.perfNow ?? (() => performance.now());
  const random = deps.random ?? Math.random;
  const schedule = deps.scheduleTimer ?? ((fn, ms) => setTimeout(fn, ms));
  const cancelTimer = deps.clearTimer ?? ((id) => clearTimeout(id));
  const raf =
    deps.raf ??
    ((fn) =>
      typeof requestAnimationFrame === "function"
        ? requestAnimationFrame(fn)
        : Number(schedule(fn, 0)));

  const el = <K extends keyof HTMLElementTagNameMap>(
    tag: K,
    cls?: string,
    text?: string,
  ): HTMLElementTagNameMap[K] => {
    const node = doc().createElement(tag);
    if (cls) {
      node.className = cls;
    }
    if (text !== undefined) {
      node.textContent = text;
    }
    return node;
  };

  const reduced = (): boolean => isBattleReduced(deps.desk, deps.fx);

  function bandArena(
    opts: { form?: StudyGameForm | null; scene?: string } = {},
  ): BattleArenaApi | null {
    const stageHost = deps.stage;
    if (!stageHost?.create) {
      return null;
    }
    let currentForm = opts.form ?? null;
    let stage = stageHost.create({
      form: currentForm,
      scene: opts.scene ?? "training",
      compact: true,
    });
    stage.root.classList.add("is-embed");
    let enemy: (BattleEnemySpec & { key: string }) | null = null;
    let hpFrac = 1;
    let threshold = ultThreshold(currentForm);
    let combo = 0;

    const updateGauge = () => {
      const { ratio, full } = computeGaugeFraction(combo, threshold);
      stage.setGauge(ratio, { full });
    };

    const api: BattleArenaApi = {
      band: true,
      get root() {
        return stage.root;
      },
      get foe() {
        return stage.foe;
      },
      get hero() {
        return stage.hero;
      },
      get threshold() {
        return threshold;
      },
      get hp() {
        return hpFrac;
      },
      place(top: HTMLElement) {
        top.after(stage.root);
        top.classList.add("pkb-top--band");
      },
      setForm(nextForm) {
        if ((nextForm?.id || "daily") === (currentForm?.id || "daily")) {
          stage.refreshArt();
          return;
        }
        currentForm = nextForm ?? null;
        threshold = ultThreshold(currentForm);
        const oldStage = stage;
        const nextStage = stageHost.create({
          form: currentForm,
          scene: oldStage.root.dataset.scene,
          compact: true,
        });
        nextStage.root.classList.add("is-embed");
        oldStage.root.replaceWith(nextStage.root);
        oldStage.destroy();
        stage = nextStage;
        if (enemy) {
          const prevEnemy = enemy;
          enemy = null;
          api.setEnemy(prevEnemy, { instant: true });
        }
        api.setCombo(combo);
      },
      setEnemy(next, enemyOpts = {}) {
        const key = next ? `${next.kind}:${next.id || next.species || ""}` : "";
        if (enemy && key === enemy.key) {
          return;
        }
        enemy = next ? { ...next, key } : null;
        if (!next) {
          stage.setEnemy(null);
          return;
        }
        const speciesScene = next.species ? BATTLE_SPECIES_SCENE[next.species] : undefined;
        stage.setScene(
          next.scene || speciesScene || (next.kind === "target" ? "training" : "boss"),
        );
        const lv = Math.max(1, Math.min(5, next.level || 1));
        stage.setEnemy(
          {
            species: next.species || (next.kind === "target" ? "fog-puff" : ""),
            name: next.name || "纸靶",
            level: lv,
            elite: next.kind === "guard" || Boolean(next.evolved),
            hp: BATTLE_BAND_SEGMENTS,
            left: Math.round(hpFrac * BATTLE_BAND_SEGMENTS),
          },
          { instant: Boolean(enemyOpts.instant) },
        );
        const kicker =
          next.kind === "guard" ? "GUARDIAN" : next.kind === "monster" ? "HUNT" : "TRAINING";
        stage.setTitle(kicker, next.note || "");
      },
      setHp(frac) {
        hpFrac = Math.max(0, Math.min(1, frac));
        stage.setEnemyHp(Math.ceil(hpFrac * BATTLE_BAND_SEGMENTS - 1e-6));
      },
      setCombo(n) {
        combo = n || 0;
        stage.setCombo(combo);
        updateGauge();
      },
      strike(strikeOpts = {}) {
        const { crit = false, damage = 0 } = strikeOpts;
        stage.strike({ crit, damage: damage || 100, keepHp: true });
      },
      dodge() {
        stage.counter();
      },
      defeat() {
        stage.defeat();
        stage.victory(true);
      },
      async ult(n) {
        const engine = deps.fx;
        const g = deps.game;
        if (!engine?.cinematic || !currentForm) {
          return;
        }
        const u = deps.loadout?.ultOf(currentForm) ?? {
          preset: currentForm.ult || "burst",
          palette: currentForm.palette,
        };
        try {
          await engine.cinematic(u.preset, {
            text: BATTLE_ULT_TITLES[u.preset] || "大招",
            sub: `${n} COMBO · ${currentForm.name}`,
            kicker: currentForm.name,
            art: g?.ultArt(currentForm.id) || g?.portrait(currentForm.id),
            palette: u.palette,
            particle: currentForm.particle,
            form: g?.fxForm(currentForm),
          });
        } catch {
          // Cinematic skipped or WebGL unavailable
        }
      },
      destroy() {
        stage.destroy();
        stage.root.remove();
      },
    };
    return api;
  }

  function arena(
    opts: { form?: StudyGameForm | null; compact?: boolean; strip?: boolean; scene?: string } = {},
  ): BattleArenaApi {
    const { compact = false, strip = false, scene } = opts;
    if (strip) {
      const band = bandArena({ form: opts.form, scene });
      if (band) {
        return band;
      }
    }
    let currentForm = opts.form ?? null;
    const root = el("div", `pkb-arena${compact ? " is-compact" : ""}${strip ? " is-strip" : ""}`);
    root.setAttribute("aria-hidden", "true");
    if (currentForm?.palette) {
      root.style.cssText = `--pkb-a:${currentForm.palette[0]};--pkb-b:${currentForm.palette[1]};--pkb-c:${currentForm.palette[2]}`;
    }

    const ground = el("i", "pkb-ground");
    const hero = el("div", "pkb-hero");
    const heroImg = el("img");
    heroImg.alt = "";
    heroImg.decoding = "async";
    heroImg.src = deps.game?.portrait(currentForm?.id || "daily") || "";
    hero.append(el("i", "pkb-shadow"), heroImg);

    let live: StudyFormStageLive | null = null;
    const timers = new Set<ReturnType<typeof setTimeout>>();

    const trackTimer = (fn: () => void, ms: number): ReturnType<typeof setTimeout> => {
      const id = schedule(() => {
        timers.delete(id);
        fn();
      }, ms);
      timers.add(id);
      return id;
    };

    const avatarLive = (id: string, src: string): StudyFormStageLive => {
      heroImg.hidden = false;
      heroImg.src = src;
      hero.classList.add("is-avatar");
      hero.classList.remove("is-live");
      let poseTimer: ReturnType<typeof setTimeout> | null = null;
      return {
        state(kind: string) {
          const pose =
            kind === "cheer" || kind === "hurt"
              ? deps.game?.art(`form/${id}/avatar-${kind}`) || deps.game?.art(`form/${id}/${kind}`)
              : null;
          if (poseTimer !== null) {
            cancelTimer(poseTimer);
            timers.delete(poseTimer);
            poseTimer = null;
          }
          if (!pose) {
            return;
          }
          hero.dataset.pose = kind;
          heroImg.src = pose;
          poseTimer = trackTimer(() => {
            heroImg.src = src;
            delete hero.dataset.pose;
            poseTimer = null;
          }, 1300);
        },
        destroy() {
          if (poseTimer !== null) {
            cancelTimer(poseTimer);
            timers.delete(poseTimer);
            poseTimer = null;
          }
          hero.classList.remove("is-avatar");
          delete hero.dataset.pose;
        },
      };
    };

    const mountLive = (id: string) => {
      live?.destroy?.();
      live = null;
      const av = deps.game?.avatarArt?.(id);
      if (av) {
        live = avatarLive(id, av);
        return;
      }
      const fs = deps.formStage;
      if (!fs?.has(id) || reduced()) {
        heroImg.hidden = false;
        hero.classList.remove("is-live");
        return;
      }
      heroImg.hidden = true;
      hero.classList.add("is-live");
      live = fs.mount(hero, id, { mode: "avatar", poke: false });
      const canvas = hero.querySelector<HTMLCanvasElement>(":scope > canvas.pkfs");
      if (canvas) {
        Object.assign(canvas.style, BATTLE_HERO_CANVAS_OVERSCAN);
      }
    };
    mountLive(currentForm?.id || "daily");

    const comboEl = el("div", "pkb-combo");
    const comboN = el("b", "pkb-combo__n", "0");
    comboEl.append(comboN, el("small", "", "COMBO"));
    comboEl.dataset.on = "0";
    const meter = el("i", "pkb-ultmeter");
    const meterFill = el("i");
    meter.append(meterFill);
    comboEl.append(meter);

    const foe = el("div", "pkb-foe");
    const foeBody = el("div", "pkb-foe__body");
    const foeAura = el("i", "pkb-foe__aura");
    foe.append(el("i", "pkb-shadow"), foeAura, foeBody);

    const plate = el("div", "pkb-plate");
    const pName = el("b");
    const pLv = el("small");
    const hp = el("i", "pkb-hp");
    const hpFill = el("i", "pkb-hp__fill");
    const hpLag = el("i", "pkb-hp__lag");
    hp.append(hpLag, hpFill, el("i", "pkb-hp__tick"));
    const pNote = el("em", "pkb-plate__note");
    plate.append(pLv, pName, hp, pNote);

    const pops = el("div", "pkb-pops");
    root.append(ground, hero, comboEl, foe, plate);
    if (strip) {
      foe.append(pops);
    } else {
      root.append(pops);
    }

    let enemy: (BattleEnemySpec & { key: string }) | null = null;
    let hpFrac = 1;
    let threshold = ultThreshold(currentForm);

    function pop(
      damage: number | null,
      popOpts: { crit?: boolean; miss?: boolean; partial?: boolean },
    ) {
      const p = el(
        "div",
        `pkb-pop${popOpts.crit ? " is-crit" : ""}${popOpts.miss ? " is-miss" : ""}${popOpts.partial ? " is-partial" : ""}`,
      );
      if (popOpts.miss) {
        p.append(el("small", "", "EVADE"), el("b", "", "闪开"));
      } else {
        if (popOpts.crit) {
          p.append(el("small", "", "CRITICAL"));
        }
        p.append(el("b", "pkb-pop__n", String(damage ?? 0)));
      }
      p.style.setProperty("--dx", `${(random() * 30 - 15).toFixed(0)}px`);
      pops.append(p);
      trackTimer(() => {
        p.remove();
      }, 1300);
      while (pops.children.length > 5) {
        pops.firstElementChild?.remove();
      }
    }

    const api: BattleArenaApi = {
      root,
      foe: foeBody,
      hero,
      get threshold() {
        return threshold;
      },
      get hp() {
        return hpFrac;
      },
      setForm(nextForm) {
        const changed = (nextForm?.id || "daily") !== (currentForm?.id || "daily");
        currentForm = nextForm ?? null;
        threshold = ultThreshold(currentForm);
        heroImg.src = deps.game?.portrait(currentForm?.id || "daily") || heroImg.src;
        if (changed || !live) {
          mountLive(currentForm?.id || "daily");
        }
        if (currentForm?.palette) {
          root.style.cssText = `--pkb-a:${currentForm.palette[0]};--pkb-b:${currentForm.palette[1]};--pkb-c:${currentForm.palette[2]}`;
        }
      },
      setEnemy(next) {
        const key = next ? `${next.kind}:${next.id || next.species || ""}` : "";
        if (enemy && key === enemy.key) {
          return;
        }
        enemy = next ? { ...next, key } : null;
        foeBody.replaceChildren();
        foe.dataset.kind = next?.kind || "target";
        const lv = Math.max(1, Math.min(5, next?.level || 1));
        foe.dataset.level = String(lv);
        foe.style.setProperty("--tone", BATTLE_LEVEL_TONES[lv] || "transparent");
        foe.toggleAttribute("data-evolved", Boolean(next?.evolved));
        const src = next?.species ? deps.game?.art(`monster/${next.species}`) : null;
        if (src) {
          const img = el("img");
          img.alt = "";
          img.decoding = "async";
          img.src = src;
          foeBody.append(img);
        } else if (next?.kind === "target" || !next) {
          foeBody.innerHTML = BATTLE_TARGET_SVG;
        } else {
          const ghost = el("div", "pkb-foe__ghost");
          ghost.append(el("span", "", (next.name || "?").slice(0, 1)));
          foeBody.append(ghost);
        }
        pName.textContent = next?.name || "纸靶";
        pLv.textContent =
          next?.kind === "target" || !next
            ? "TRAINING"
            : `${next.kind === "guard" ? "GUARDIAN" : "MONSTER"} · LV.${lv}${next.evolved ? " · 进化" : ""}`;
        pNote.textContent = next?.note || "";
        if (!reduced()) {
          foe.classList.remove("is-enter");
          void foe.offsetWidth;
          foe.classList.add("is-enter");
        }
      },
      setHp(frac, hpOpts = {}) {
        hpFrac = Math.max(0, Math.min(1, frac));
        const pct = `${hpFrac * 100}%`;
        hpFill.style.width = pct;
        if (hpOpts.instant) {
          hpLag.style.width = pct;
        } else {
          trackTimer(() => {
            hpLag.style.width = pct;
          }, 420);
        }
      },
      setCombo(n) {
        const prev = Number(comboEl.dataset.n || 0);
        comboEl.dataset.n = String(n);
        comboEl.dataset.on = n > 1 ? "1" : "0";
        comboN.textContent = String(n);
        comboEl.dataset.hot = n >= 5 ? "1" : "0";
        const { ratio } = computeGaugeFraction(n, threshold);
        meterFill.style.width = `${Math.min(100, ratio * 100)}%`;
        if (n > prev && n > 1 && !reduced()) {
          comboEl.classList.remove("is-bump");
          void comboEl.offsetWidth;
          comboEl.classList.add("is-bump");
        }
      },
      strike(strikeOpts = {}) {
        const { crit = false, damage = 0, partial = false } = strikeOpts;
        const engine = deps.fx;
        const sizeOpt = strip ? { size: 1 } : {};
        try {
          if (deps.loadout) {
            deps.loadout.hit(foeBody, { form: currentForm, crit, ...sizeOpt });
          } else {
            engine?.hit?.(currentForm?.hit || "sparkle", foeBody, {
              crit,
              palette: currentForm?.palette,
              form: deps.game?.fxForm(currentForm),
              ...sizeOpt,
            });
          }
        } catch {
          // Damage numbers still display without FX engine
        }
        pop(damage, { crit, partial });
        live?.state?.("cheer");
        if (!reduced()) {
          foe.classList.remove("is-hurt", "is-crit");
          void foe.offsetWidth;
          foe.classList.add(crit ? "is-crit" : "is-hurt");
          hero.classList.remove("is-lunge");
          void hero.offsetWidth;
          hero.classList.add("is-lunge");
        }
      },
      dodge() {
        pop(null, { miss: true });
        live?.state?.("hurt");
        if (!reduced()) {
          foe.classList.remove("is-dodge");
          void foe.offsetWidth;
          foe.classList.add("is-dodge");
        }
      },
      defeat(defeatOpts = {}) {
        const capture = Boolean(defeatOpts.capture);
        foe.classList.add(capture ? "is-captured" : "is-down");
        try {
          if (deps.loadout && !capture) {
            deps.loadout.burst(foeBody, { form: currentForm, scale: 1.1 });
          } else {
            deps.fx?.burst?.(capture ? "ink" : currentForm?.particle || "sparkle", foeBody, {
              palette: currentForm?.palette,
              scale: 1.1,
            });
          }
        } catch {
          // Ignore FX failure
        }
      },
      async ult(n) {
        const engine = deps.fx;
        const g = deps.game;
        if (!engine?.cinematic || !currentForm) {
          return;
        }
        const u = deps.loadout?.ultOf(currentForm) ?? {
          preset: currentForm.ult || "burst",
          palette: currentForm.palette,
        };
        try {
          await engine.cinematic(u.preset, {
            text: BATTLE_ULT_TITLES[u.preset] || "大招",
            sub: `${n} COMBO · ${currentForm.name}`,
            kicker: currentForm.name,
            art: g?.ultArt(currentForm.id) || g?.portrait(currentForm.id),
            palette: u.palette,
            particle: currentForm.particle,
            form: g?.fxForm(currentForm),
          });
        } catch {
          // Cinematic skipped or WebGL unavailable
        }
      },
      destroy() {
        for (const id of timers) {
          cancelTimer(id);
        }
        timers.clear();
        live?.destroy?.();
        live = null;
        root.remove();
      },
    };
    return api;
  }

  async function enemyForRoute(route: BattleRoute): Promise<BattleEnemySpec | null> {
    if (route.source === "hunt") {
      return null;
    }
    const nodeId = route.scope?.nodeId || route.node;
    if (nodeId && deps.game) {
      try {
        const w = await deps.game.call<StudyWorldData>("world", { exam: "pretco-b" });
        for (const r of w?.regions || []) {
          for (const n of r.nodes || []) {
            if (n.id === nodeId) {
              const region = BATTLE_GUARDIANS[r.id] ? r.id : "other";
              return {
                kind: "guard",
                id: n.id,
                species: BATTLE_GUARDIANS[region],
                name: `${r.name || BATTLE_REGION_NAMES[region]} · 守卫`,
                level: Math.min(5, 1 + Math.floor((n.order || 0) / 3)),
                note: n.name,
              };
            }
          }
        }
      } catch {
        // Map unavailable: fall back to paper target
      }
    }
    return {
      kind: "target",
      name:
        route.source === "vocab"
          ? "纸靶 · 生词"
          : route.source === "notes"
            ? "纸靶 · 笔记"
            : "纸靶",
      level: 1,
    };
  }

  function attach(
    root: HTMLElement | null,
    opts: { route?: BattleRoute; top?: HTMLElement | null; stage?: unknown } = {},
  ): BattleAttachHandle | null {
    const g = deps.game;
    const { route = {}, top } = opts;
    if (!g || !root || !top) {
      return null;
    }
    const form0 = g.equippedForm();
    const a = arena({ form: form0, strip: true });
    root.dataset.battle = "1";
    top.classList.add("pkb-top");
    if (a.band && a.place) {
      a.place(top);
    } else {
      top.append(a.root);
    }

    const mark = () => {
      const r = top.getBoundingClientRect();
      if (!r.height) {
        return;
      }
      const s = doc().documentElement.style;
      s.setProperty("--pkb-arena-bottom", `${Math.round(r.bottom)}px`);
      s.setProperty("--pkb-arena-cx", `${Math.round(r.left + r.width / 2)}px`);
    };
    raf(mark);

    let alive = true;
    let original = 0;
    let correct = 0;
    let combo = 0;
    let shown = 0;
    a.setHp(1, { instant: true });
    a.setCombo(0);

    void Promise.all([
      g.state(30000).catch(() => null),
      g.forms().catch(() => null),
      g.manifest().catch(() => null),
    ]).then(() => {
      if (!alive) {
        return;
      }
      const f = g.equippedForm();
      if (f) {
        a.setForm(f);
      }
    });

    void enemyForRoute(route).then((e) => {
      if (alive && e) {
        a.setEnemy(e);
      }
    });

    return {
      arena: a,
      show(item, showOpts = {}) {
        if (showOpts.total) {
          original = showOpts.total;
        }
        if (item?.monster) {
          a.setEnemy(monsterEnemy(item.monster, item.variant));
        }
        shown = perfNow();
      },
      strike(strikeOpts = {}) {
        const { correct: ok, firstTry, learned, partial, ms } = strikeOpts;
        if (!alive || learned) {
          return;
        }
        if (!ok) {
          a.dodge();
          return;
        }
        const elapsedMs = ms ?? perfNow() - shown;
        const { crit, damage } = computeStrikeOutcome({
          combo,
          firstTry,
          partial,
          elapsedMs,
          random,
        });
        a.strike({ crit, damage, partial });
      },
      settled(settledOpts = {}) {
        if (!alive) {
          return;
        }
        const { response, combo: nextCombo, correctCount, total, ok } = settledOpts;
        if (total) {
          original = total;
        }
        if (correctCount !== undefined && Number.isFinite(correctCount)) {
          correct = correctCount;
        }
        const before = combo;
        combo = nextCombo || 0;
        a.setCombo(combo);
        if (original) {
          a.setHp(1 - correct / original);
        }
        const awards = response?.game?.awards || [];
        if (awards.length) {
          void g.play(awards, { from: a.foe });
        }
        if (shouldTriggerUlt({ ok, combo, prevCombo: before, threshold: a.threshold })) {
          void a.ult(combo);
        }
      },
      finish(summary) {
        if (!alive) {
          return;
        }
        if (original && correct >= original) {
          a.defeat({ capture: route.source === "hunt" });
        }
        const awards = summary?.game?.awards || [];
        if (awards.length) {
          schedule(() => {
            void g.play(awards, { from: a.foe });
          }, 500);
        } else {
          void g.pending?.();
        }
      },
      detach() {
        alive = false;
        a.destroy();
        top.classList.remove("pkb-top", "pkb-top--band");
        delete root.dataset.battle;
      },
    };
  }

  function mountGuard(host: HTMLElement, ctx: StudyDeskViewContext = {}): StudyViewRuntime | void {
    const g = deps.game;
    const local = ctx.local?.() || {};
    const progress = createStudyProgress({ doc: doc(), now }).guard(local);
    const opts = progress.opts as GuardRouteOptions;
    host.classList.add("pkb-guard");

    const top = el("header", "pk-drill-top pkb-top pkb-guard__top");
    const back = el("button", "pkb-x", "×");
    back.type = "button";
    back.setAttribute("aria-label", "退出守关战");

    const title = el("div", "pkb-guard__title");
    title.append(
      el("small", "pkb-kicker", "GUARD BATTLE"),
      el("b", "", opts.node?.name ? `守关 · ${opts.node.name}` : "守关战"),
    );
    const count = el("span", "pk-drill-count pkb-guard__count pkb-num", "");
    top.append(back, title, count);
    host.append(top);

    const backTo = (): string => {
      const v = typeof local.returnView === "string" ? local.returnView : "";
      return v && v !== "gameguard" ? v : "gamemap";
    };

    const backName = (v: string): string => {
      const fallbackNames: Record<string, string> = {
        today: "回营地",
        gamemap: "回地图",
        gamehunt: "回讨伐",
        stage: "回舞台",
      };
      return deps.desk?.backName?.(v) || fallbackNames[v] || "返回";
    };

    // Hotspot #28 guard: go() returns void, so never use `ctx.go?.(...) ?? desk.go(...)`.
    const leaveNow = () => {
      if (ctx.go) {
        ctx.go(backTo());
      } else {
        deps.desk?.go(backTo());
      }
    };

    const payload = opts.payload;
    const items = payload?.items ?? [];
    let finished = false;
    let asking = false;
    let i = progress.start;
    let right = progress.payload.rightCount ?? 0;
    let combo = progress.payload.combo ?? 0;

    const askLeave = () => {
      if (finished || !progress.done.size || !items.length) {
        leaveNow();
        return;
      }
      if (asking) {
        return;
      }
      asking = true;
      const dialog = el("dialog", "lesson-dialog pk-drill-ask");
      dialog.setAttribute("aria-label", "退出守关战");
      dialog.append(el("p", "", progress.prompt(right, combo)));
      const row = el("div", "pk-done-actions");
      const stay = el("button", "pk-btn", "接着打");
      stay.type = "button";
      stay.dataset.kind = "go";
      stay.addEventListener("click", () => closeDialogModal(dialog, "stay"));
      const quit = el("button", "pk-link", `退出，${backName(backTo())}`);
      quit.type = "button";
      quit.addEventListener("click", () => closeDialogModal(dialog, "leave"));
      row.append(stay, quit);
      dialog.append(row);
      host.append(dialog);
      showDialogModal(dialog);
      stay.focus();
      dialog.addEventListener(
        "close",
        () => {
          asking = false;
          const shouldLeave = dialog.returnValue === "leave";
          dialog.remove();
          if (shouldLeave) {
            leaveNow();
          }
        },
        { once: true },
      );
    };

    back.addEventListener("click", askLeave);
    const leaveAria = `退出守关战，${backName(backTo())}`;
    back.setAttribute("aria-label", leaveAria);
    back.title = leaveAria;

    if (!payload?.items?.length || !g) {
      host.append(el("p", "pkb-empty", "守关卷还没准备好。回地图再点一次守关。"));
      return;
    }

    const regionKey =
      opts.node?.region && BATTLE_GUARDIANS[opts.node.region] ? opts.node.region : "";
    const a = arena({
      form: g.equippedForm(),
      strip: true,
      scene: regionKey || "boss",
    });
    if (a.band && a.place) {
      a.place(top);
    } else {
      top.append(a.root);
    }
    a.setEnemy({
      kind: "guard",
      scene: regionKey || "boss",
      species: regionKey ? BATTLE_GUARDIANS[regionKey] : "fog-puff",
      name: `${(opts.node?.region && BATTLE_REGION_NAMES[opts.node.region]) || "区域"} · 守卫`,
      level: 3,
      note: opts.node?.name || "",
    });
    a.setHp(1 - right / items.length, { instant: true });
    a.setCombo(combo);

    const stage = el("div", "pk-drill-stage pkb-guard__stage");
    const qWrap = el("section", "pk-drill-col pkb-guard__q");
    stage.append(qWrap);
    host.append(stage);

    const liveRegion = el("div", "pk-sr");
    liveRegion.setAttribute("aria-live", "polite");
    host.append(liveRegion);

    let busy = false;
    let alive = true;
    let picked: { k: number; b: HTMLButtonElement } | null = null;

    const paintCount = () => {
      count.textContent = `${Math.min(i + 1, items.length)} / ${items.length}`;
    };

    async function finish() {
      finished = true;
      qWrap.replaceChildren(el("p", "pkb-empty", "结算中…"));
      try {
        const r = await g!.call<GuardFinishResponse>("guard.finish", {
          attemptId: payload!.attemptId,
        });
        progress.clear();
        if (!alive) {
          return;
        }
        if (r.passed) {
          a.defeat();
        }
        const card = el("div", "pkb-result");
        card.dataset.passed = String(Boolean(r.passed));
        card.append(
          el("small", "pkb-kicker", r.perfect ? "PERFECT" : r.passed ? "CLEARED" : "RETREAT"),
          el("h3", "", r.passed ? (r.perfect ? "满分守关" : "守关成功") : "这次没守住"),
          el("p", "pkb-result__score", ""),
          el(
            "p",
            "pkb-result__line",
            r.passed ? "这一区的路通了。" : "没关系，错的题已经记成错题怪，过几天打回来。",
          ),
        );
        const scoreEl = card.querySelector(".pkb-result__score");
        scoreEl?.append(
          el("b", "pkb-num", String(r.score ?? right)),
          doc().createTextNode(` / ${items.length}`),
        );
        const actions = el("div", "pkb-result__act");
        const home = backTo();
        const primary = el("button", "pkg-btn", backName(home));
        primary.type = "button";
        primary.addEventListener("click", () => {
          if (ctx.go) {
            ctx.go(home);
          } else {
            deps.desk?.go(home);
          }
        });
        actions.append(primary);
        if (home !== "gamemap") {
          const toMap = el("button", "pkb-link", "回地图");
          toMap.type = "button";
          toMap.addEventListener("click", () => {
            if (ctx.go) {
              ctx.go("gamemap");
            } else {
              deps.desk?.go("gamemap");
            }
          });
          actions.append(toMap);
        }
        if (home !== "today") {
          const toCamp = el("button", "pkb-link", "回营地");
          toCamp.type = "button";
          toCamp.addEventListener("click", () => deps.desk?.go("today"));
          actions.append(toCamp);
        }
        card.append(actions);
        qWrap.replaceChildren(card);
        if (r.awards?.length) {
          void g!.play(r.awards, { from: a.foe });
        }
      } catch (e) {
        if (!alive) {
          return;
        }
        finished = false;
        const retry = el("button", "pkg-btn", "再结算一次");
        retry.type = "button";
        retry.addEventListener(
          "click",
          () => {
            void finish();
          },
          { once: true },
        );
        qWrap.replaceChildren(el("p", "pkb-empty", errorMessage(e, "结算失败，再点一次")), retry);
      }
    }

    async function pick(k: number, b: HTMLButtonElement) {
      if (busy || !alive) {
        return;
      }
      busy = true;
      const t0 = perfNow();
      const buttons = [...qWrap.querySelectorAll<HTMLButtonElement>(".pkb-opt")];
      for (const btnNode of buttons) {
        btnNode.disabled = true;
      }
      b.classList.add("is-lock");
      host.dataset.lockMs = String(Math.round(perfNow() - t0));

      const currentItem = items[i];
      let r: GuardAnswerResponse;
      try {
        r = await g!.call<GuardAnswerResponse>("guard.answer", {
          attemptId: payload!.attemptId,
          itemId: currentItem.itemId,
          answer: k,
        });
      } catch (e) {
        for (const btnNode of buttons) {
          btnNode.disabled = false;
        }
        b.classList.remove("is-lock");
        busy = false;
        liveRegion.textContent = errorMessage(e, "没记上");
        return;
      }
      if (!alive) {
        return;
      }
      host.dataset.feedbackMs = String(Math.round(perfNow() - t0));
      b.classList.remove("is-lock");
      buttons[r.answer]?.classList.add("is-answer");
      if (!r.correct) {
        b.classList.add("is-wrong");
      }
      if (r.correct) {
        right++;
        combo = r.combo ?? combo + 1;
        a.strike({ crit: Boolean(r.crit), damage: r.damage || 100 });
      } else {
        combo = 0;
        a.dodge();
      }
      progress.save(currentItem.itemId, right, combo);
      a.setCombo(combo);
      a.setHp(1 - right / items.length);
      if (r.correct && combo > 0 && combo % a.threshold === 0) {
        void a.ult(combo);
      }
      qWrap.querySelector(".pk-drill-bar")?.remove();

      const next = () => {
        do {
          i++;
        } while (i < items.length && progress.done.has(items[i].itemId));
        busy = false;
        show();
      };

      const rewardHost = deps.reward;
      if (rewardHost?.feedbackSheet) {
        const sheet = rewardHost.feedbackSheet(qWrap, {
          kind: r.correct ? "right" : "wrong",
          title: r.correct ? "命中" : "记下了",
          again: false,
          line: r.correct
            ? r.explain || ""
            : `这题会变成错题怪，过几天回来。${r.explain ? ` ${r.explain}` : ""}`,
          onContinue: next,
        });
        const copy = sheet?.sheet?.querySelector(".pk-sheet-copy");
        if (copy) {
          const p = el("p", "pk-sheet-explain", "");
          copy.append(p);
          const explainParams = {
            attemptId: payload!.attemptId,
            itemId: currentItem.itemId,
            yours: currentItem.options[k],
          };
          const retry = (message?: string) => {
            if (!p.isConnected) {
              return;
            }
            p.textContent = message || "这次没有生成讲解，请检查内置模型后重试。";
            const retryBtn = el("button", "pkb-link", "重新讲解");
            retryBtn.type = "button";
            retryBtn.addEventListener("click", runExplain);
            p.append(doc().createTextNode(" "), retryBtn);
            const switchModel = el("button", "pkb-link", "切换模型");
            switchModel.type = "button";
            switchModel.addEventListener("click", () => deps.desk?.openBuiltinModel?.());
            p.append(switchModel);
          };
          const runExplain = () => {
            p.textContent = "碧琪在按标准答案讲…";
            void g!
              .call<GuardExplainResponse>("guard.explain", explainParams, 260000)
              .then((res) => {
                if (!p.isConnected) {
                  return;
                }
                if (res?.text) {
                  p.textContent = res.text;
                } else {
                  retry(res?.error);
                }
              })
              .catch((error: unknown) => retry(errorMessage(error, "")));
          };
          // Hotspot #28 guard: explanation only runs on explicit user click, never automatically.
          const ask = el("button", "pkb-link", "讲给我听");
          ask.type = "button";
          ask.addEventListener("click", runExplain);
          p.append(ask);
        }
      } else {
        const note = el("div", "pkb-guard__explain");
        note.append(
          el("b", "", r.correct ? "命中" : "这题记下了，会变成错题怪回来"),
          el("p", "", r.explain || ""),
        );
        const nb = el("button", "pkg-btn pk-btn", i + 1 < items.length ? "下一题" : "结算");
        nb.type = "button";
        nb.addEventListener("click", next);
        note.append(nb);
        qWrap.append(note);
        nb.focus();
      }
      liveRegion.textContent = r.correct ? "答对了" : "没答对";
    }

    function show() {
      paintCount();
      qWrap.replaceChildren();
      const it = items[i];
      if (!it) {
        void finish();
        return;
      }
      const q = el("div", "pk-drill-q");
      const stem = el("h3", "pk-drill-stem", it.prompt);
      if (String(it.prompt || "").length > 90) {
        stem.classList.add("is-long");
      }
      q.append(
        el(
          "p",
          "pk-drill-kicker",
          [
            `第 ${i + 1} 题`,
            it.point ? `考点 · ${it.point}` : "单选",
            it.source ? `真题 · ${it.source}` : "",
          ]
            .filter(Boolean)
            .join(" · "),
        ),
        stem,
      );
      const list = el("div", "pk-drill-options pkb-guard__opts");
      picked = null;

      const bar = el("footer", "pk-drill-bar");
      const check = el("button", "pk-drill-check");
      check.type = "button";
      check.setAttribute("aria-disabled", "true");
      check.append(el("span", "", "检查"));

      it.options.forEach((optText, k) => {
        const b = el("button", "pk-choice pkb-opt");
        b.type = "button";
        b.append(el("kbd", "", "ABCD"[k] || String(k + 1)), el("span", "", optText));
        b.addEventListener("click", () => {
          if (busy) {
            return;
          }
          picked = { k, b };
          for (const node of list.querySelectorAll(".pk-choice")) {
            node.classList.toggle("is-on", node === b);
            node.setAttribute("aria-pressed", String(node === b));
          }
          check.classList.add("is-ready");
          check.setAttribute("aria-disabled", "false");
        });
        list.append(b);
      });
      q.append(list);

      check.addEventListener("click", () => {
        if (!picked || busy || check.getAttribute("aria-disabled") === "true") {
          return;
        }
        void pick(picked.k, picked.b);
      });
      bar.append(
        el(
          "span",
          "pk-drill-keys",
          `1–${it.options.length} 或 A–${"ABCD"[it.options.length - 1] || "D"} 选择 · Enter 检查`,
        ),
        check,
      );
      qWrap.append(q, bar);
    }

    show();

    return {
      unmount() {
        alive = false;
        a.destroy();
      },
      keydown(event: KeyboardEvent) {
        if (event.metaKey || event.ctrlKey || event.altKey) {
          return;
        }
        if (event.key === "Escape") {
          event.preventDefault();
          askLeave();
          return;
        }
        if (host.querySelector("dialog[open]")) {
          return;
        }
        const key = String(event.key || "").toLowerCase();
        const n = /^[1-4]$/.test(key) ? Number(key) : "abcd".indexOf(key) + 1;
        if (n >= 1 && n <= 4 && !qWrap.querySelector(".pk-sheet, .pkb-guard__explain")) {
          event.preventDefault();
          qWrap.querySelectorAll<HTMLButtonElement>(".pkb-opt")[n - 1]?.click();
          return;
        }
        if (event.key === "Enter") {
          const target = event.target instanceof Element ? event.target : null;
          if (
            back.contains(target) ||
            target?.closest(".pk-drill-check, .pk-sheet .pk-btn, .pkb-guard__explain .pk-btn")
          ) {
            return;
          }
          const nextBtn = qWrap.querySelector<HTMLButtonElement>(
            ".pk-sheet .pk-btn, .pkb-guard__explain .pk-btn",
          );
          const checkBtn = qWrap.querySelector<HTMLButtonElement>(".pk-drill-check.is-ready");
          const actionBtn = nextBtn || checkBtn;
          if (actionBtn) {
            event.preventDefault();
            actionBtn.click();
          }
        }
      },
    };
  }

  async function mountHunt(host: HTMLElement, ctx: StudyDeskViewContext = {}): Promise<void> {
    const g = deps.game;
    host.classList.add("pkb-hunt");
    const head = el("header", "pkb-page__head");
    const back = el("button", "pkb-x", "×");
    back.type = "button";
    back.setAttribute("aria-label", g?.backLabel?.() || "回营地");
    back.addEventListener("click", () => {
      if (g?.goBack) {
        g.goBack();
      } else {
        deps.desk?.go("today");
      }
    });
    const titleBox = el("div");
    titleBox.append(el("small", "pkb-kicker", "HUNT"), el("h2", "", "讨伐错题怪"));
    const hudHost = el("div", "pkb-page__hud");
    head.append(back, titleBox, hudHost);
    host.append(head);

    if (g) {
      try {
        await g.manifest();
        await g.forms();
        await g.state();
        g.hud(hudHost, { compact: true });
      } catch {
        // HUD is optional
      }
    }

    const local = ctx.local?.();
    const tabs = el("div", "pkg-seg");
    let filter = typeof local?.huntFilter === "string" ? local.huntFilter : "due";
    const body = el("div", "pkb-hunt__grid");
    const foot = el("div", "pkb-hunt__foot");

    let revision = 0;
    async function load() {
      const current = ++revision;
      foot.replaceChildren();
      body.replaceChildren(el("p", "pkb-empty", "正在点名…"));
      if (!g) {
        body.replaceChildren(el("p", "pkb-empty", "游戏服务未就绪"));
        return;
      }
      let list: StudyMonsterRecord[];
      try {
        const res = await g.call<{ monsters?: StudyMonsterRecord[] }>("monsters.list", { filter });
        list = res?.monsters || [];
      } catch (e) {
        if (current === revision) {
          body.replaceChildren(el("p", "pkb-empty", errorMessage(e, "名单加载失败")));
        }
        return;
      }
      if (current !== revision) {
        return;
      }
      body.replaceChildren();
      if (!list.length) {
        body.append(
          el(
            "p",
            "pkb-empty",
            filter === "due"
              ? "现在没有到期的错题怪。它们会按记忆曲线回来。"
              : filter === "captured"
                ? "还没有收服的错题怪。"
                : "没有潜伏中的错题怪。答错的题会出现在这里。",
          ),
        );
      }
      for (const m of list) {
        const card = el("article", "pkb-mon");
        card.dataset.state = m.state || "";
        const lv = Math.min(5, m.level || 1);
        card.dataset.level = String(lv);
        card.style.setProperty("--tone", BATTLE_LEVEL_TONES[lv] || "transparent");
        const pic = el("div", "pkb-mon__art");
        const src = g.art(`monster/${m.species}`);
        if (src) {
          const img = el("img");
          img.src = src;
          img.alt = "";
          img.decoding = "async";
          pic.append(img);
        } else {
          pic.append(el("span", "pkb-mon__ghost", (m.name || "?").slice(0, 1)));
        }
        const info = el("div", "pkb-mon__info");
        info.append(
          el(
            "small",
            "pkb-kicker",
            `${(m.region && BATTLE_REGION_NAMES[m.region]) || "迷雾"} · LV.${m.level || 1}${m.evolved ? " · 进化" : ""}`,
          ),
          el("b", "", m.name || "错题怪"),
          el("p", "", m.blurb || ""),
        );
        const dueLabel =
          m.state === "captured"
            ? "已收服"
            : m.state === "due"
              ? "到期 · 可以讨伐"
              : `${Math.max(1, Math.ceil(((m.dueAt || now()) - now()) / 86400000))} 天后回来`;
        info.append(el("em", "", `${dueLabel} · 已打赢 ${m.wins || 0}/2`));
        card.append(pic, info);
        body.append(card);
      }
      const dueN = list.filter((m) => m.state === "due").length;
      if (filter === "due" && dueN) {
        const go = el("button", "pkg-go pkb-hunt__go");
        go.type = "button";
        const tx = el("span", "pkg-go__text");
        const sub = el("em", "", `${Math.min(8, dueN)} 只 · 每只一道新变体题`);
        tx.append(el("small", "", "HUNT"), el("b", "", "讨伐"), sub);
        go.append(tx, el("i", "pkg-go__rule"));
        go.addEventListener("click", () => {
          go.disabled = true;
          sub.textContent = "碧琪在出变体题…";
          void g
            .call("hunt.start", {}, 60000)
            .then((session) => {
              deps.drill?.start({ session, source: "hunt", returnTo: "gamehunt" });
            })
            .catch((e: unknown) => {
              go.disabled = false;
              sub.textContent = errorMessage(e, "没打开，再点一次");
            });
        });
        foot.append(go);
      }
    }

    const tabSpecs: ReadonlyArray<readonly [string, string]> = [
      ["due", "到期"],
      ["active", "潜伏中"],
      ["captured", "已收服"],
    ];
    for (const [id, label] of tabSpecs) {
      const b = el("button", "", label);
      b.type = "button";
      b.setAttribute("aria-selected", String(id === filter));
      b.addEventListener("click", () => {
        filter = id;
        if (local) {
          local.huntFilter = id;
        }
        for (const x of tabs.querySelectorAll("button")) {
          x.setAttribute("aria-selected", String(x === b));
        }
        void load();
      });
      tabs.append(b);
    }

    host.append(
      el(
        "p",
        "pkb-hunt__lede",
        "答错的题会变成错题怪，隔几天回来。打赢两次（中间隔 3 天以上）就收服。讨伐用的是碧琪新出的变体题，不是原题。",
      ),
      tabs,
      body,
      foot,
    );
    await load();
  }

  function handleGameOpen(detail?: { id?: string; opts?: unknown } | null): boolean {
    if (!detail || detail.id !== "guard") {
      return false;
    }
    const pane = deps.desk?.pane?.();
    if (pane?.state) {
      pane.state.guardRoute = detail.opts;
      return true;
    }
    return false;
  }

  function bindOpenEvent(target: EventTarget): () => void {
    const listener = (event: Event) => {
      const custom = event as CustomEvent<{ id?: string; opts?: unknown } | undefined>;
      handleGameOpen(custom.detail);
    };
    target.addEventListener("pinkie:game-open", listener);
    return () => {
      target.removeEventListener("pinkie:game-open", listener);
    };
  }

  function register(): boolean {
    const d = deps.desk;
    if (!d?.registerView) {
      return false;
    }
    d.registerView("gameguard", {
      title: "守关战",
      wide: 720,
      mount: (host, ctx) => mountGuard(host, ctx),
      keydown: (e, ctx) => ctx.pane?.runtime?.keydown?.(e),
    });
    d.registerView("gamehunt", {
      title: "讨伐",
      wide: 720,
      mount: (host, ctx) => mountHunt(host, ctx),
    });
    return true;
  }

  return {
    attach,
    arena,
    bandArena,
    enemyForRoute,
    monsterEnemy,
    ultThreshold,
    mountGuard,
    mountHunt,
    handleGameOpen,
    bindOpenEvent,
    register,
  };
}
