/* K6-22a: Study Game Battle Stage Band & Shared SVG Controls (migrated from laolao-game-stage.js).
 * Provides the battle stage band (scene parallax, hero/foe sprites, hearts, skill gem, buffs, combo,
 * gauge, progress pips, bolt strike/counter/defeat/flee choreography) plus SVG UI controls
 * (optionButton, actionButton, ghostButton, closeButton, rankBadge, icon) and wave partitioning.
 * Zero module-load side effects, zero ambient global writes, zero DOM mutation watchers.
 */

import type {
  BattleBuffsState,
  BattleEnemy,
  BattleHpState,
  BattleIconName,
  BattleItemLike,
  BattleProgressState,
  BattleRank,
  BattleSceneId,
  BattleSkillState,
  BattleStageCreateOptions,
  BattleStageInstance,
  BattleStageStrikeOptions,
  BattleWave,
  FxSfxOptions,
  StudyGameStageApi,
  StudyGameStageOptions,
} from "./types.ts";

const SVG_NS = "http://www.w3.org/2000/svg";
const SOUND_STORAGE_KEY = "pinkie.study.sound.v1";

export const BATTLE_SCENES: Readonly<Record<BattleSceneId, string>> = {
  training: "训练场",
  vocab: "词汇森林",
  grammar: "语法工坊",
  reading: "阅读图书馆",
  translation: "翻译桥",
  writing: "写作塔",
  listening: "听力港",
  boss: "巴别塔",
  exam: "考场",
};

export const BATTLE_SPECIES: Readonly<Record<string, ReadonlyArray<readonly [string, string]>>> = {
  listening: [
    ["echo-bat", "回声蝙蝠"],
    ["shell-crab", "海螺小蟹"],
  ],
  vocab: [
    ["block-golem", "字母积木魔像"],
    ["sticky-ghost", "便利贴幽灵"],
    ["quiz-shroom", "题目蘑菇"],
  ],
  grammar: [
    ["ink-slime", "迷糊史莱姆"],
    ["tangle-yarn", "时态毛线团"],
    ["clock-beetle", "时钟甲虫"],
  ],
  reading: [
    ["bookworm", "书虫"],
    ["paper-fox", "纸狐"],
  ],
  translation: [
    ["lost-crane", "迷路纸鹤"],
    ["bridge-troll", "小桥怪"],
  ],
  writing: [
    ["inkpot-imp", "墨水瓶小鬼"],
    ["eraser-gnome", "橡皮小精灵"],
    ["shaving-hog", "卷笔刀刺猬"],
  ],
  training: [["fog-puff", "迷雾团"]],
};

export const BATTLE_QKIND_SCENE: Readonly<Record<string, BattleSceneId>> = {
  choice: "grammar",
  "word-form": "vocab",
  "passage-choice": "reading",
  "practical-fill": "reading",
  "passage-short": "reading",
  "term-match": "reading",
  "translate-choice": "translation",
  "translate-passage": "translation",
  writing: "writing",
  "listen-response": "listening",
  "listen-dialogue": "listening",
  "listen-conversation": "listening",
  "listen-dictation": "listening",
};

export const BATTLE_VOCAB_POINT_RE = /词义|搭配|短语|代词|冠词|变名词|变形容词|变副词/;

export const BATTLE_ELITE: Readonly<Record<string, readonly [string, string]>> = {
  listening: ["elite-siren-conch", "留声海螺"],
  vocab: ["elite-dictionary-mimic", "词典宝箱怪"],
  grammar: ["elite-gear-knight", "齿轮骑士"],
  reading: ["elite-tome-owl", "书页猫头鹰"],
  translation: ["elite-twin-mask", "双面译灵"],
  writing: ["elite-quill-dragon", "羽笔小龙"],
  training: ["elite-tome-owl", "书页猫头鹰"],
};

export const BATTLE_ICONS: Readonly<Record<BattleIconName, string>> = {
  x: 'viewBox="0 0 24 24"><path class="a" d="M6 6l12 12"/><path class="b" d="M18 6L6 18"/>',
  check: 'viewBox="0 0 24 24"><path pathLength="1" d="M4.5 12.5l5 5L19.5 7"/>',
  cross:
    'viewBox="0 0 24 24"><path pathLength="1" d="M6 6l12 12"/><path pathLength="1" d="M18 6L6 18"/>',
  spark:
    'viewBox="0 0 24 24"><path d="M12 1.5c.9 5.6 3.9 8.600 10.5 10.5-6.6 1.9-9.6 4.900-10.5 10.500C11.100 16.900 8.100 13.900 1.500 12 8.100 10.100 11.100 7.100 12 1.500z"/>',
  chev: 'viewBox="0 0 30 24"><path d="M4 5l7 7-7 7"/><path d="M12 5l7 7-7 7"/><path d="M20 5l7 7-7 7"/>',
  star: 'viewBox="0 0 24 24"><path d="M12 2.6l2.9 5.9 6.500.900-4.700 4.600 1.100 6.500L12 17.400 6.200 20.500l1.100-6.500L2.600 9.400l6.500-.9z"/>',
  sound:
    'viewBox="0 0 24 24"><path d="M4 9.500v5h3.500L12 18.500v-13L7.500 9.500z"/><path class="w1" d="M15.500 9.200a4 4 0 0 1 0 5.600"/><path class="w2" d="M18 6.800a7.400 7.400 0 0 1 0 10.400"/><path class="mute" d="M15.500 9.500l5 5M20.500 9.500l-5 5"/>',
  heart:
    'viewBox="0 0 24 24"><path d="M12 20.500S3.500 15.300 3.500 9.300A4.300 4.300 0 0 1 12 7.600a4.300 4.300 0 0 1 8.500 1.700c0 6-8.500 11.200-8.500 11.200z"/>',
  book: 'viewBox="0 0 24 24"><path d="M4 5.500C6.500 4.500 9.500 4.500 12 6v13c-2.500-1.500-5.500-1.500-8-.5zM20 5.500C17.500 4.500 14.500 4.500 12 6v13c2.500-1.500 5.500-1.500 8-.5z"/>',
  flag: 'viewBox="0 0 24 24"><path d="M6 21V4"/><path d="M6 5c4-2 7 2 12 0v8c-5 2-8-2-12 0"/>',
  bolt: 'viewBox="0 0 24 24"><path d="M13.500 2.500L5 13.500h6l-1 8 8.500-11h-6z"/>',
  shield:
    'viewBox="0 0 24 24"><path d="M12 2.800l7.500 2.700v6c0 4.600-3.100 8-7.500 9.700-4.400-1.700-7.500-5.100-7.500-9.700v-6z"/><path class="in" d="M8.600 12l2.500 2.500 4.500-5"/>',
  lens: 'viewBox="0 0 24 24"><circle cx="10.500" cy="10.500" r="6"/><path d="M15 15l5.500 5.500"/><path class="in" d="M8 10.500h5"/>',
  twin: 'viewBox="0 0 24 24"><path d="M8 3.500l1.500 3.200 3.500.5-2.500 2.500.6 3.500L8 11.500 4.900 13.200l.6-3.500L3 7.200l3.500-.5z"/><path d="M16.500 10.500l1.200 2.500 2.800.4-2 2 .5 2.800-2.500-1.300-2.500 1.300.5-2.800-2-2 2.800-.4z"/>',
  skull:
    'viewBox="0 0 24 24"><path d="M5 11a7 7 0 0 1 14 0c0 2.600-1.300 4.300-3 5.300V19H8v-2.700C6.300 15.300 5 13.600 5 11z"/><circle cx="9.300" cy="11.500" r="1.400"/><circle cx="14.700" cy="11.500" r="1.400"/>',
};

export const BATTLE_RANK_TONE: Readonly<Record<BattleRank, readonly [string, string, string]>> = {
  S: ["#FFE08A", "#E9A93B", "#8A5A12"],
  A: ["#FFB7D5", "#DB1F74", "#7A1242"],
  B: ["#BFD4FF", "#5B7FE0", "#263E86"],
  D: ["#E7C9CF", "#A2586A", "#55202E"],
  C: ["#D9D2DB", "#8E8294", "#4B4252"],
};

const SKILL_ICON: Readonly<Record<string, BattleIconName>> = {
  eliminate: "lens",
  heal: "heart",
  shield: "shield",
  double: "twin",
};

export function sceneOf(item: BattleItemLike | null | undefined): BattleSceneId {
  if (!item) {
    return "training";
  }
  if (item.qkind === "choice") {
    return BATTLE_VOCAB_POINT_RE.test(item.point || "") ? "vocab" : "grammar";
  }
  return (item.qkind ? BATTLE_QKIND_SCENE[item.qkind] : undefined) || "training";
}

export function speciesOf(
  scene: string,
  seed = 0,
  elite = false,
  resolveArt?: (slot: string) => string | null,
): [string, string] {
  if (elite) {
    const e = BATTLE_ELITE[scene] ?? BATTLE_ELITE.training!;
    if (resolveArt?.(`monster/${e[0]}`)) {
      return [e[0], e[1]];
    }
  }
  const list = BATTLE_SPECIES[scene] ?? BATTLE_SPECIES.training!;
  const chosen = list[Math.abs(seed) % list.length] ?? list[0]!;
  return [chosen[0], chosen[1]];
}

export function buildWaves(
  items: readonly BattleItemLike[],
  resolveArt?: (slot: string) => string | null,
): BattleWave[] {
  const n = items.length;
  if (!n) {
    return [];
  }
  const count = n <= 4 ? 1 : n <= 8 ? 2 : Math.min(4, Math.round(n / 3.4));
  const out: BattleWave[] = [];
  let at = 0;
  for (let w = 0; w < count; w += 1) {
    const size = w === count - 1 ? n - at : Math.floor(n / count);
    const first = items[at];
    const scene = sceneOf(first);
    const isElite = count > 1 && w === count - 1;
    const sp = speciesOf(
      scene,
      (first?.no || 0) + w * 7 + String(first?.itemId || "").length,
      isElite,
      resolveArt,
    );
    const topic = first?.point && first.point !== "未分类" ? first.point : "";
    out.push({
      index: w,
      from: at,
      size,
      scene,
      species: sp[0],
      speciesName: sp[1],
      name: topic ? `${topic} · ${sp[1]}` : sp[1],
      level: Math.min(5, w + 1 + (isElite ? 1 : 0)),
      elite: isElite,
    });
    at += size;
  }
  return out;
}

export function createStudyGameStage(options: StudyGameStageOptions = {}): StudyGameStageApi {
  const doc = options.document ?? (typeof document !== "undefined" ? document : undefined);
  const storage =
    options.storage ?? (typeof localStorage !== "undefined" ? localStorage : undefined);
  const getGame = () => options.getGame?.() ?? options.game ?? null;
  const getFx = () => options.getFx?.() ?? options.fx ?? null;
  const getDesk = () => options.getDesk?.() ?? options.desk ?? null;

  const againTimers = new WeakMap<Element, Map<string, ReturnType<typeof setTimeout>>>();

  function makeEl<K extends keyof HTMLElementTagNameMap>(
    tag: K,
    cls?: string,
    text?: string | null,
  ): HTMLElementTagNameMap[K] {
    if (!doc) {
      throw new Error("StudyGameStage requires a document");
    }
    const n = doc.createElement(tag);
    if (cls) {
      n.className = cls;
    }
    if (text != null) {
      n.textContent = text;
    }
    return n;
  }

  function makeSvg(markup: string, cls?: string): SVGElement {
    if (!doc) {
      throw new Error("StudyGameStage requires a document");
    }
    const t = doc.createElement("template");
    t.innerHTML = `<svg xmlns="${SVG_NS}" ${cls ? `class="${cls}"` : ""} aria-hidden="true" focusable="false" ${markup}</svg>`;
    return t.content.firstChild as SVGElement;
  }

  function reduced(): boolean {
    return Boolean(getDesk()?.motion?.reduced) || getFx()?.settings().tier === "quiet";
  }

  function sfx(name: string, opts?: FxSfxOptions): boolean {
    try {
      return Boolean(getFx()?.sfx(name, opts));
    } catch {
      return false;
    }
  }

  const wait = (ms: number) =>
    new Promise<void>((resolve) => {
      setTimeout(resolve, ms);
    });

  function again(node: HTMLElement, cls: string, ms = 1500): void {
    node.classList.remove(cls);
    const offsetCheck = node.offsetWidth;
    if (offsetCheck < 0) {
      return;
    }
    node.classList.add(cls);
    let map = againTimers.get(node);
    if (!map) {
      map = new Map();
      againTimers.set(node, map);
    }
    const prev = map.get(cls);
    if (prev) {
      clearTimeout(prev);
    }
    map.set(
      cls,
      setTimeout(() => {
        node.classList.remove(cls);
        map?.delete(cls);
      }, ms),
    );
  }

  function icon(name: BattleIconName | string, cls = ""): SVGElement {
    const markup = Object.hasOwn(BATTLE_ICONS, name)
      ? BATTLE_ICONS[name as BattleIconName]
      : BATTLE_ICONS.spark;
    return makeSvg(markup, `pkq-ico pkq-ico--${name} ${cls}`.trim());
  }

  function closeButton(label?: string): HTMLButtonElement {
    const b = makeEl("button", "pkq-x");
    b.type = "button";
    const text = label || "退出";
    b.setAttribute("aria-label", text);
    b.title = text;
    b.append(
      makeSvg(
        'viewBox="0 0 40 40"><circle class="ring" cx="20" cy="20" r="17" pathLength="1"/><path class="a" d="M14 14l12 12"/><path class="b" d="M26 14L14 26"/>',
        "pkq-x__svg",
      ),
    );
    b.addEventListener("pointerenter", () => {
      sfx("ui-hover");
    });
    return b;
  }

  function optionButton(
    key: string,
    text: string,
    { wide = false }: { wide?: boolean } = {},
  ): HTMLButtonElement {
    const b = makeEl("button", `pkq-opt${wide ? " is-wide" : ""}`);
    b.type = "button";
    b.dataset.key = key;
    b.setAttribute("aria-pressed", "false");
    const keyCap = makeEl("span", "pkq-opt__key");
    keyCap.append(
      makeSvg(
        'viewBox="0 0 36 36"><path class="plate" d="M9 2.500h18l6.500 6.500v18L27 33.500H9L2.500 27V9z"/><path class="glint" d="M9 2.500h18l6.500 6.500" />',
        "pkq-opt__keysvg",
      ),
      makeEl("b", "", key),
    );
    const mark = makeEl("span", "pkq-opt__mark");
    mark.append(
      icon("chev", "pkq-opt__chev"),
      icon("check", "pkq-opt__ok"),
      icon("cross", "pkq-opt__no"),
    );
    b.append(
      makeSvg(
        'preserveAspectRatio="none"><rect class="pkq-opt__bg" x="1" y="1" rx="13" ry="13"/><rect class="pkq-opt__line" x="1" y="1" rx="13" ry="13" pathLength="100"/>',
        "pkq-opt__frame",
      ),
      keyCap,
      makeEl("span", "pkq-opt__text", text),
      mark,
    );
    b.addEventListener("pointerenter", () => {
      if (!b.disabled) {
        sfx("ui-hover");
      }
    });
    b.addEventListener("pointermove", (e) => {
      const r = b.getBoundingClientRect();
      if (!r.width || !r.height) {
        return;
      }
      b.style.setProperty("--mx", `${(((e.clientX - r.left) / r.width) * 100).toFixed(1)}%`);
      b.style.setProperty("--my", `${(((e.clientY - r.top) / r.height) * 100).toFixed(1)}%`);
    });
    return b;
  }

  function actionButton(
    text: string,
    { kind = "fire", hint = "" }: { kind?: string; hint?: string } = {},
  ): HTMLButtonElement {
    const b = makeEl("button", "pkq-act");
    b.type = "button";
    b.dataset.kind = kind;
    b.append(
      makeSvg(
        'preserveAspectRatio="none"><rect class="pkq-act__bg" x="1.500" y="1.500" rx="24" ry="24"/><rect class="pkq-act__line" x="1.500" y="1.500" rx="24" ry="24" pathLength="100"/>',
        "pkq-act__frame",
      ),
      icon(kind === "next" ? "bolt" : "spark", "pkq-act__spark"),
      makeEl("span", "pkq-act__text", text),
      icon("chev", "pkq-act__chev"),
    );
    if (hint) {
      b.append(makeEl("kbd", "pkq-act__kbd", hint));
    }
    b.addEventListener("pointerenter", () => {
      if (!b.disabled && b.getAttribute("aria-disabled") !== "true") {
        sfx("ui-hover");
      }
    });
    b.addEventListener("pointerdown", () => {
      b.classList.add("is-down");
    });
    for (const ev of ["pointerup", "pointerleave", "blur"]) {
      b.addEventListener(ev, () => b.classList.remove("is-down"));
    }
    return b;
  }

  function ghostButton(text: string): HTMLButtonElement {
    const b = makeEl("button", "pkq-ghost");
    b.type = "button";
    b.append(
      makeEl("span", "", text),
      makeSvg(
        'viewBox="0 0 100 4" preserveAspectRatio="none"><path d="M0 2h100" pathLength="1"/>',
        "pkq-ghost__line",
      ),
    );
    return b;
  }

  function rankBadge(rank: string): HTMLDivElement {
    const tone = Object.hasOwn(BATTLE_RANK_TONE, rank)
      ? BATTLE_RANK_TONE[rank as BattleRank]
      : BATTLE_RANK_TONE.C;
    const [hi, mid, lo] = tone;
    const id = `pkq-rk-${Math.random().toString(36).slice(2, 8)}`;
    const w = makeEl("div", "pkq-rank");
    w.dataset.rank = rank;
    const rays = Array.from({ length: 12 }, (_, i) => {
      const a0 = (i * Math.PI) / 6 - 0.09;
      const a1 = (i * Math.PI) / 6 + 0.09;
      return `<path d="M100 100L${(100 + Math.cos(a0) * 98).toFixed(1)} ${(100 + Math.sin(a0) * 98).toFixed(1)}L${(100 + Math.cos(a1) * 98).toFixed(1)} ${(100 + Math.sin(a1) * 98).toFixed(1)}Z" fill="${hi}" opacity=".5"/>`;
    }).join("");
    const leaves = [0, 1, 2, 3]
      .map(
        (i) =>
          `<path d="M${34 + i * 4} ${104 + i * 13}c-7-3-10-8-10-14"/><path d="M${166 - i * 4} ${104 + i * 13}c7-3 10-8 10-14"/>`,
      )
      .join("");
    w.append(
      makeSvg(
        `viewBox="0 0 200 200"><defs><linearGradient id="${id}" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="${hi}"/><stop offset=".55" stop-color="${mid}"/><stop offset="1" stop-color="${lo}"/></linearGradient></defs>
      <g class="rays">${rays}</g>
      <path class="shield" d="M100 22l62 34v60c0 28-26 48-62 62-36-14-62-34-62-62V56z" fill="url(#${id})" stroke="${lo}" stroke-width="3"/>
      <path class="inner" d="M100 36l50 27v52c0 22-21 38-50 50-29-12-50-28-50-50V63z" fill="none" stroke="#fff" stroke-opacity=".55" stroke-width="1.500" pathLength="1"/>
      <path class="gloss" d="M100 22l62 34v14C140 58 120 50 100 44 80 50 60 58 38 70V56z" fill="#fff" opacity=".22"/>
      <g class="laurel" fill="none" stroke="${lo}" stroke-width="2.200" stroke-linecap="round" opacity=".7"><path d="M50 150c-16-14-22-34-18-56"/><path d="M150 150c16-14 22-34 18-56"/>${leaves}</g>
      <text class="letter" x="100" y="128" text-anchor="middle" font-size="84" font-weight="900" fill="#fff" stroke="${lo}" stroke-width="2.500" paint-order="stroke" font-family="Georgia, 'Times New Roman', serif" font-style="italic">${rank}</text>`,
        "pkq-rank__svg",
      ),
    );
    return w;
  }

  function create({
    form,
    scene = "training",
    compact = false,
    total = 0,
  }: BattleStageCreateOptions = {}): BattleStageInstance {
    const g = getGame();
    const root = makeEl("div", `pkq-band${compact ? " is-compact" : ""}`);
    root.dataset.scene = scene;
    const pal = form?.palette || ["#F7A8C8", "#DB1F74", "#FFE36E"];
    root.style.setProperty("--pkq-a", pal[0] || "#F7A8C8");
    root.style.setProperty("--pkq-b", pal[1] || "#DB1F74");
    root.style.setProperty("--pkq-c", pal[2] || "#FFE36E");

    const bgA = makeEl("div", "pkq-bg");
    const bgB = makeEl("div", "pkq-bg is-back");
    const haze = makeEl("i", "pkq-haze");
    const motes = makeEl("i", "pkq-motes");
    const world = makeEl("div", "pkq-world");

    const hero = makeEl("div", "pkq-hero");
    const heroImg = makeEl("img");
    heroImg.alt = "";
    heroImg.decoding = "async";
    heroImg.draggable = false;
    const heroAura = makeEl("i", "pkq-hero__aura");
    hero.append(makeEl("i", "pkq-shadow"), heroAura, heroImg);

    const artOf = (id: string, pose: string) =>
      g?.art(`form/${id}/${pose}`) || (pose === "portrait" ? g?.portrait(id) || null : null);
    const formId = form?.id || "daily";
    let poseTimer: ReturnType<typeof setTimeout> | null = null;
    const setPose = (pose: string, hold = 900) => {
      if (poseTimer) {
        clearTimeout(poseTimer);
        poseTimer = null;
      }
      const src = artOf(formId, pose) || artOf(formId, "portrait");
      if (src && heroImg.getAttribute("src") !== src) {
        heroImg.src = src;
      }
      hero.dataset.pose = pose;
      if (pose !== "portrait" && hold) {
        poseTimer = setTimeout(() => setPose("portrait"), hold);
      }
    };
    setPose("portrait");
    if (typeof Image !== "undefined") {
      for (const pose of ["cheer", "hurt"]) {
        const s = artOf(formId, pose);
        if (s) {
          const preload = new Image();
          preload.src = s;
        }
      }
    }

    const foe = makeEl("div", "pkq-foe");
    const foeBody = makeEl("div", "pkq-foe__body");
    foe.append(makeEl("i", "pkq-shadow"), foeBody);
    const pops = makeEl("div", "pkq-pops");
    world.append(hero, foe, pops);

    const hp = makeEl("div", "pkq-plate is-hero");
    const hpRow = makeEl("span", "pkq-plate__row");
    const hpName = makeEl("b", "", form?.name || "碧琪");
    const gaugeTag = makeEl("small", "", "气势");
    hpRow.append(hpName, gaugeTag);
    const gauge = makeEl("div", "pkq-gauge");
    const gaugeFill = makeEl("i");
    gauge.append(gaugeFill);
    const hearts = makeEl("div", "pkq-hearts");
    hearts.hidden = true;
    hearts.setAttribute("role", "img");
    hp.append(hpRow, hearts, gauge);

    const skill = makeEl("button", "pkq-skill");
    skill.type = "button";
    skill.hidden = true;
    skill.setAttribute("aria-disabled", "true");
    const skillIco = makeEl("span", "pkq-skill__ico");
    const skillName = makeEl("b", "", "");
    const skillSub = makeEl("small", "", "");
    const skillTxt = makeEl("span", "pkq-skill__t");
    skillTxt.append(skillName, skillSub);
    skill.append(
      makeSvg(
        'viewBox="0 0 48 48"><path class="gem" d="M14 3.500h20L44.500 14v20L34 44.500H14L3.500 34V14z"/><path class="ring" d="M14 3.500h20L44.500 14v20L34 44.500H14L3.500 34V14z" pathLength="100"/><path class="glint" d="M14 3.500h20L44.500 14"/>',
        "pkq-skill__svg",
      ),
      skillIco,
      skillTxt,
      makeEl("kbd", "", "Q"),
    );
    const buffs = makeEl("div", "pkq-buffs");

    const fp = makeEl("div", "pkq-plate is-foe");
    const fpRow = makeEl("span", "pkq-plate__row");
    const fName = makeEl("b", "", "");
    const fLv = makeEl("small", "", "");
    fpRow.append(fLv, fName);
    const life = makeEl("div", "pkq-life");
    fp.append(fpRow, life);

    const combo = makeEl("div", "pkq-combo");
    const comboN = makeEl("b", "", "0");
    combo.append(comboN, makeEl("small", "", "COMBO"));
    combo.dataset.on = "0";

    const top = makeEl("div", "pkq-top");
    const title = makeEl("div", "pkq-title");
    const kicker = makeEl("small", "", "");
    const name = makeEl("b", "", "");
    title.append(kicker, name);
    const pips = makeEl("div", "pkq-pips");
    pips.setAttribute("role", "img");
    const gain = makeEl("div", "pkq-gain");
    const gainN = makeEl("b", "", "0");
    gain.append(icon("star"), gainN);
    gain.title = "这一组拿到的星星";
    const snd = makeEl("button", "pkq-snd");
    snd.type = "button";
    snd.append(icon("sound"));
    const soundOn = () => {
      try {
        const raw = JSON.parse(storage?.getItem(SOUND_STORAGE_KEY) || "null") as {
          on?: boolean;
        } | null;
        return !(raw && raw.on === false);
      } catch {
        return true;
      }
    };
    const paintSnd = () => {
      const on = soundOn();
      snd.dataset.on = on ? "1" : "0";
      const label = on ? "关掉音效" : "打开音效";
      snd.setAttribute("aria-label", label);
      snd.title = label;
    };
    snd.addEventListener("click", () => {
      const on = !soundOn();
      try {
        storage?.setItem(SOUND_STORAGE_KEY, JSON.stringify({ on }));
      } catch {
        // Ignore private browsing storage failures.
      }
      paintSnd();
      if (on) {
        sfx("ui-pick");
      }
    });
    paintSnd();
    top.append(title, pips, gain, snd);

    const banner = makeEl("div", "pkq-banner");
    banner.hidden = true;
    const flash = makeEl("i", "pkq-flash");
    root.append(bgB, bgA, haze, motes, world, hp, fp, skill, buffs, combo, top, banner, flash);

    let onSkill: (() => void) | null = null;
    let skillState: BattleSkillState | null = null;
    skill.addEventListener("pointerenter", () => {
      if (skill.getAttribute("aria-disabled") !== "true") {
        sfx("ui-hover");
      }
    });
    skill.addEventListener("click", () => {
      if (skill.getAttribute("aria-disabled") === "true" || skill.dataset.busy) {
        if (!reduced()) {
          again(skill, "is-nope", 400);
        }
        return;
      }
      onSkill?.();
    });

    const heartEls: HTMLElement[] = [];
    let heartsLeft: number | null = null;

    function pop(
      text: string | number,
      {
        crit = false,
        miss = false,
        at = "foe",
        small = "",
      }: { crit?: boolean; miss?: boolean; at?: string; small?: string } = {},
    ): void {
      const p = makeEl("div", `pkq-pop${crit ? " is-crit" : ""}${miss ? " is-miss" : ""}`);
      p.dataset.at = at;
      if (small) {
        p.append(makeEl("small", "", small));
      }
      p.append(makeEl("b", "", String(text)));
      p.style.setProperty("--dx", `${(Math.random() * 36 - 18).toFixed(0)}px`);
      pops.append(p);
      setTimeout(() => p.remove(), 1200);
    }

    function setHearts(hpState: BattleHpState | null, { instant = false } = {}): void {
      if (!hpState) {
        hearts.hidden = true;
        return;
      }
      hearts.hidden = false;
      while (heartEls.length < hpState.max) {
        const h = makeEl("i", "pkq-heart");
        h.append(
          makeSvg(
            'viewBox="0 0 24 22"><path class="back" d="M12 20.500S2.500 14.800 2.500 8.300A5 5 0 0 1 12 6a5 5 0 0 1 9.500 2.300c0 6.500-9.500 12.200-9.500 12.200z"/><path class="fill" d="M12 20.500S2.500 14.800 2.500 8.300A5 5 0 0 1 12 6a5 5 0 0 1 9.500 2.300c0 6.500-9.500 12.200-9.500 12.200z"/><path class="crack" d="M12 6.500l-2 4 3.500 2.500-2 4.500" pathLength="1"/><path class="shine" d="M6 7.500c.5-1.200 1.500-2 2.800-2"/>',
          ),
        );
        hearts.append(h);
        heartEls.push(h);
      }
      heartEls.forEach((h, k) => {
        const on = k < hpState.left;
        const was = h.dataset.on;
        h.dataset.on = on ? "1" : "0";
        if (instant || was === undefined || was === h.dataset.on || reduced()) {
          return;
        }
        again(h, on ? "is-heal" : "is-break", 700);
      });
      hearts.dataset.low = hpState.left === 1 ? "1" : "0";
      root.dataset.danger = hpState.left === 1 && !hpState.failed ? "1" : "0";
      hearts.setAttribute("aria-label", `碧琪还有 ${hpState.left} / ${hpState.max} 颗心`);
      if (heartsLeft != null && !instant && hpState.left > heartsLeft) {
        sfx("heal");
        pop("+1", { at: "hero", small: "HEART" });
      }
      heartsLeft = hpState.left;
    }

    function setSkill(sk: BattleSkillState | null, opts: { onUse?: () => void } = {}): void {
      if (opts.onUse) {
        onSkill = opts.onUse;
      }
      if (!sk) {
        skill.hidden = true;
        skillState = null;
        return;
      }
      const was = skillState;
      skillState = sk;
      skill.hidden = false;
      skill.dataset.kind = sk.kind;
      if (skillIco.dataset.k !== sk.kind) {
        skillIco.dataset.k = sk.kind;
        skillIco.replaceChildren(icon(SKILL_ICON[sk.kind] || "spark"));
      }
      skillName.textContent = sk.name || "技能";
      skillSub.textContent = sk.ready ? "可以放了" : `${sk.charge} / ${sk.cost}`;
      skill.style.setProperty("--k", String(Math.min(1, sk.charge / Math.max(1, sk.cost))));
      skill.setAttribute("aria-disabled", String(!sk.ready));
      skill.dataset.ready = sk.ready ? "1" : "0";
      skill.title = sk.text || "";
      skill.setAttribute(
        "aria-label",
        `技能 ${sk.name || "技能"}，${sk.ready ? "可以放了，按 Q" : `攒了 ${sk.charge} / ${sk.cost}`}`,
      );
      if (sk.ready && !was?.ready && !reduced()) {
        again(skill, "is-full", 900);
        sfx("skill-ready");
      }
    }

    function setBuffs({ guard = false, double = false }: BattleBuffsState = {}): void {
      buffs.replaceChildren();
      if (guard) {
        const b = makeEl("span", "pkq-buff");
        b.dataset.k = "shield";
        b.append(icon("shield"), makeEl("em", "", "护盾"));
        buffs.append(b);
      }
      if (double) {
        const b = makeEl("span", "pkq-buff");
        b.dataset.k = "double";
        b.append(icon("twin"), makeEl("em", "", "下一题 ×2"));
        buffs.append(b);
      }
      hero.dataset.guard = guard ? "1" : "0";
    }

    function castSkill(sk?: { name?: string } | null): void {
      setPose("cheer", 900);
      if (!reduced()) {
        again(hero, "is-skill", 800);
        again(flash, "is-skill", 600);
      }
      sfx("skill");
      pop(sk?.name || "技能", { at: "hero", small: "SKILL" });
    }

    function guarded(): void {
      if (!reduced()) {
        again(hero, "is-guard", 700);
      }
      sfx("guard");
      pop("挡住了", { at: "hero", small: "GUARD" });
    }

    function knockdown(): void {
      if (poseTimer) {
        clearTimeout(poseTimer);
        poseTimer = null;
      }
      setPose("hurt", 0);
      hero.dataset.down = "1";
      root.dataset.down = "1";
      sfx("down");
    }

    function rise(): void {
      hero.dataset.down = "0";
      root.dataset.down = "0";
      setPose("cheer", 1000);
      if (!reduced()) {
        again(hero, "is-rise", 800);
      }
      sfx("heal");
    }

    let sceneNow = "";
    function setScene(id: string): void {
      const nextScene: BattleSceneId = Object.hasOwn(BATTLE_SCENES, id)
        ? (id as BattleSceneId)
        : "training";
      if (nextScene === sceneNow) {
        return;
      }
      sceneNow = nextScene;
      root.dataset.scene = nextScene;
      const url = g?.art(`battle/${nextScene}`) || g?.art("battle/training");
      bgB.style.backgroundImage = bgA.style.backgroundImage;
      bgB.style.opacity = "1";
      bgA.style.backgroundImage = url ? `url("${url}")` : "";
      bgA.classList.toggle("is-empty", !url);
      if (!reduced() && typeof bgA.animate === "function") {
        bgA.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 520, easing: "ease-out" });
      }
    }
    setScene(scene);

    const onMove = (e: PointerEvent) => {
      if (reduced()) {
        return;
      }
      const r = root.getBoundingClientRect();
      if (!r.width || !r.height) {
        return;
      }
      const x = (e.clientX - r.left) / r.width - 0.5;
      const y = (e.clientY - r.top) / r.height - 0.5;
      root.style.setProperty("--px", `${(x * -10).toFixed(2)}px`);
      root.style.setProperty("--py", `${(y * -4).toFixed(2)}px`);
    };
    root.addEventListener("pointermove", onMove);

    const pipEls: HTMLElement[] = [];
    function setProgress(states: readonly BattleProgressState[], current: number): void {
      while (pipEls.length < states.length) {
        const p = makeEl("i", "pkq-pip");
        p.append(makeSvg('viewBox="0 0 16 16"><path d="M8 1.500l6.500 6.500L8 14.500 1.500 8z"/>'));
        pips.append(p);
        pipEls.push(p);
      }
      states.forEach((s, i) => {
        const p = pipEls[i];
        if (!p) {
          return;
        }
        const next = s || (i === current ? "now" : "todo");
        if (p.dataset.s !== next) {
          p.dataset.s = next;
          if (s && !reduced()) {
            again(p, "is-pop");
          }
        }
      });
      const done = states.filter(Boolean).length;
      pips.setAttribute(
        "aria-label",
        `第 ${Math.min(current + 1, states.length)} / ${states.length} 题，已答 ${done}`,
      );
    }
    if (total) {
      setProgress(Array.from<BattleProgressState>({ length: total }), 0);
    }

    function setWaveMarks(list: readonly BattleWave[]): void {
      list.forEach((w) => {
        const p = pipEls[w.from + w.size - 1];
        if (p) {
          p.dataset.end = w.elite ? "elite" : "1";
        }
      });
    }

    let enemy: BattleEnemy | null = null;
    let lifeEls: HTMLElement[] = [];

    function setEnemyHp(left: number, { instant = false } = {}): void {
      if (!enemy) {
        return;
      }
      const clampedLeft = Math.max(0, left);
      enemy.left = clampedLeft;
      lifeEls.forEach((s, i) => {
        const on = i < clampedLeft;
        if (s.dataset.on === String(on)) {
          return;
        }
        s.dataset.on = String(on);
        if (!on && !instant && !reduced()) {
          again(s, "is-break");
        }
      });
    }

    function setEnemy(next: BattleEnemy | null, { instant = false } = {}): void {
      enemy = next ? { ...next } : null;
      foe.classList.remove("is-down", "is-flee", "is-hurt", "is-crit", "is-strike");
      foeBody.replaceChildren();
      life.replaceChildren();
      lifeEls = [];
      if (!enemy) {
        fp.hidden = true;
        return;
      }
      fp.hidden = false;
      foe.dataset.elite = enemy.elite ? "1" : "0";
      const src = enemy.species ? g?.art(`monster/${enemy.species}`) : null;
      if (src) {
        const i = makeEl("img");
        i.alt = "";
        i.decoding = "async";
        i.draggable = false;
        i.src = src;
        foeBody.append(i);
      } else {
        foeBody.append(makeEl("span", "pkq-foe__ghost", (enemy.name || "?").slice(0, 1)));
      }
      fName.textContent = enemy.name || "";
      fLv.textContent = `${enemy.elite ? "ELITE" : "LV"}.${enemy.level || 1}`;
      const hpCount = enemy.hp || 1;
      for (let i = 0; i < hpCount; i += 1) {
        const s = makeEl("i", "pkq-life__seg");
        s.append(makeEl("i"));
        life.append(s);
        lifeEls.push(s);
      }
      setEnemyHp(enemy.left ?? hpCount, { instant: true });
      if (!instant && !reduced()) {
        again(foe, "is-enter");
        again(fp, "is-enter");
        sfx("whoosh");
      }
    }

    function bolt(crit: boolean): Promise<void> {
      if (reduced()) {
        return Promise.resolve();
      }
      const w = world.getBoundingClientRect();
      const a = heroImg.getBoundingClientRect();
      const b = foeBody.getBoundingClientRect();
      const x0 = a.left + a.width * 0.62 - w.left;
      const y0 = a.top + a.height * 0.42 - w.top;
      const x1 = b.left + b.width * 0.5 - w.left;
      const y1 = b.top + b.height * 0.5 - w.top;
      const n = makeEl("i", `pkq-bolt${crit ? " is-crit" : ""}`);
      n.style.left = `${x0}px`;
      n.style.top = `${y0}px`;
      const ang = (Math.atan2(y1 - y0, x1 - x0) * 180) / Math.PI;
      n.style.setProperty("--ang", `${ang}deg`);
      world.append(n);
      if (typeof n.animate !== "function") {
        n.remove();
        return Promise.resolve();
      }
      const an = n.animate(
        [
          { transform: `translate(0,0) rotate(${ang}deg) scaleX(.4)`, opacity: 0.2 },
          {
            transform: `translate(${(x1 - x0) * 0.5}px,${(y1 - y0) * 0.5 - 18}px) rotate(${ang}deg) scaleX(1.3)`,
            opacity: 1,
            offset: 0.5,
          },
          {
            transform: `translate(${x1 - x0}px,${y1 - y0}px) rotate(${ang}deg) scaleX(.7)`,
            opacity: 1,
          },
        ],
        { duration: crit ? 230 : 190, easing: "cubic-bezier(.5,0,.9,.6)" },
      );
      return an.finished.catch(() => undefined).then(() => n.remove());
    }

    function defeat(): void {
      foe.classList.add("is-down");
      sfx("defeat");
      try {
        const lo = options.loadout;
        if (lo?.burst) {
          lo.burst(foeBody, { form, scale: compact ? 0.8 : 1.1 });
        } else {
          void getFx()?.burst(form?.particle || "sparkle", foeBody, {
            palette: pal,
            scale: compact ? 0.8 : 1.1,
          });
        }
      } catch {
        // Ignore if FX engine is not mounted.
      }
      pop("击破", { at: "foe", small: "DEFEATED" });
    }

    async function strike({
      crit = false,
      damage = 100,
      kill = false,
      keepHp = false,
    }: BattleStageStrikeOptions = {}): Promise<void> {
      const target = enemy;
      setPose("cheer", 1100);
      if (!reduced()) {
        again(hero, "is-cast");
      }
      sfx("whoosh");
      await bolt(crit);
      try {
        const lo = options.loadout;
        const hitPlayed = lo?.hit
          ? lo.hit(foeBody, { form, crit, size: compact ? 0.8 : 1.1 })
          : getFx()?.hit(form?.hit || "sparkle", foeBody, {
              crit,
              palette: pal,
              form: g?.fxForm(form),
              size: compact ? 0.8 : 1.1,
            });
        if (!hitPlayed) {
          sfx(crit ? "crit" : "hit");
        }
      } catch {
        sfx(crit ? "crit" : "hit");
      }
      if (!reduced()) {
        again(foe, crit ? "is-crit" : "is-hurt");
        if (crit) {
          again(root, "is-quake");
        }
        again(flash, "is-hit");
      }
      if (enemy !== target) {
        return;
      }
      pop(damage, { crit, small: crit ? "CRITICAL" : "" });
      if (enemy && !keepHp) {
        setEnemyHp((enemy.left ?? enemy.hp ?? 1) - 1);
      }
      if (kill) {
        await wait(reduced() ? 0 : 260);
        if (enemy === target) {
          defeat();
        }
      }
    }

    async function counter(): Promise<void> {
      if (!reduced()) {
        again(foe, "is-strike");
      }
      await wait(reduced() ? 0 : 170);
      setPose("hurt", 1200);
      sfx("hurt");
      if (!reduced()) {
        again(hero, "is-hit");
        again(flash, "is-hurt");
        again(root, "is-quake");
      }
      pop(hearts.hidden ? "MISS" : "-1", {
        miss: true,
        at: "hero",
        small: hearts.hidden ? "" : "HEART",
      });
    }

    function flee(n: number): void {
      foe.classList.add("is-flee");
      sfx("flee");
      pop(n > 1 ? `带着 ${n} 道错题溜了` : "带着错题溜了", { miss: true, at: "foe" });
    }

    function setCombo(n: number): void {
      const prev = Number(combo.dataset.n || 0);
      combo.dataset.n = String(n);
      combo.dataset.on = n > 1 ? "1" : "0";
      combo.dataset.hot = n >= 5 ? "1" : "0";
      comboN.textContent = String(n);
      hero.dataset.hot = n >= 5 ? "1" : "0";
      if (n > prev && n > 1) {
        if (!reduced()) {
          again(combo, "is-bump");
        }
        sfx("combo", { n });
      }
    }

    function setGauge(frac: number, { full = false } = {}): void {
      gaugeFill.style.transform = `scaleX(${Math.max(0, Math.min(1, frac))})`;
      gauge.dataset.full = full ? "1" : "0";
    }

    function setTitle(k: string, t: string): void {
      kicker.textContent = k || "";
      name.textContent = t || "";
    }

    function addGain(n: number): void {
      if (!(n > 0)) {
        return;
      }
      const to = Number(gainN.textContent || 0) + n;
      gainN.textContent = String(to);
      gain.dataset.on = "1";
      if (!reduced()) {
        again(gain, "is-bump");
      }
    }

    function showBanner(kick: string, text: string, ms = 1100): Promise<void> {
      banner.replaceChildren(makeEl("small", "", kick), makeEl("b", "", text));
      banner.hidden = false;
      if (reduced()) {
        setTimeout(() => {
          banner.hidden = true;
        }, ms);
        return wait(0);
      }
      again(banner, "is-show");
      setTimeout(() => {
        banner.hidden = true;
        banner.classList.remove("is-show");
      }, ms);
      return wait(Math.min(ms, 520));
    }

    function intro(): void {
      if (!reduced()) {
        again(root, "is-intro");
      }
    }

    function refreshArt(): void {
      const s = sceneNow;
      sceneNow = "";
      setScene(s);
      setPose("portrait");
      if (enemy) {
        setEnemy(enemy, { instant: true });
      }
    }

    function victory(on = true): void {
      root.classList.toggle("is-victory", on);
      if (on) {
        setPose("cheer", 0);
      }
    }

    return {
      root,
      top,
      hero: heroImg,
      foe: foeBody,
      gain,
      skillButton: skill,
      setHearts,
      setSkill,
      setBuffs,
      castSkill,
      guarded,
      knockdown,
      rise,
      setScene,
      setEnemy,
      setEnemyHp,
      strike,
      counter,
      defeat,
      flee,
      setCombo,
      setGauge,
      setProgress,
      setWaveMarks,
      setTitle,
      addGain,
      banner: showBanner,
      intro,
      victory,
      setPose,
      refreshArt,
      get enemy() {
        return enemy;
      },
      destroy() {
        if (poseTimer) {
          clearTimeout(poseTimer);
          poseTimer = null;
        }
        root.removeEventListener("pointermove", onMove);
      },
    };
  }

  return {
    create,
    waves: (items) => buildWaves(items, (slot) => getGame()?.art(slot) ?? null),
    sceneOf,
    speciesOf: (scene, seed = 0, elite = false) =>
      speciesOf(scene, seed, elite, (slot) => getGame()?.art(slot) ?? null),
    SCENES: BATTLE_SCENES,
    optionButton,
    actionButton,
    ghostButton,
    closeButton,
    rankBadge,
    icon,
    sfx,
    reduced,
  };
}
