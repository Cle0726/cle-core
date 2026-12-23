// Ported from super-pinkie/ui/injections/laolao-game-loadout.js (K6-22b).
// Cosmetic loadout resolution, emblems, battle/result FX playback, and shelf preview demos.

import type {
  LoadoutSlot,
  LoadoutStyleBase,
  StudyGameForm,
  StudyLoadoutApi,
  StudyModeBaseDeps,
} from "./types.ts";

export interface HitStyleEntry {
  fx: string;
  pal: readonly [string, string, string];
  snd: string;
  tag: string;
}

export interface ParticleStyleEntry {
  fx: string;
  pal: readonly [string, string, string];
  tag: string;
}

export interface UltStyleEntry {
  fx: string;
  pal: readonly [string, string, string];
  tag: string;
}

export interface ResultStyleEntry {
  pal: readonly [string, string, string];
  tag: string;
}

export interface CoverStyleEntry {
  board: string;
  css: string;
  tag: string;
}

export const LOADOUT_HIT_STYLES: Record<string, HitStyleEntry> = {
  ink: {
    fx: "ink",
    pal: ["#3A0D18", "#8C1730", "#E8314F"],
    snd: "hit-ink",
    tag: "红笔两道，墨点四溅",
  },
  star: {
    fx: "star",
    pal: ["#FFD36E", "#FF9BC8", "#FFF6DC"],
    snd: "hit-star",
    tag: "星芒炸开，一串玻璃响",
  },
  bubble: {
    fx: "bubble",
    pal: ["#9FE6FF", "#D9CBFF", "#FFFFFF"],
    snd: "hit-bubble",
    tag: "啵的一声，泡泡往上飘",
  },
  petal: {
    fx: "petal",
    pal: ["#FFC2DA", "#F27FB0", "#FFF2F7"],
    snd: "hit-petal",
    tag: "一道花风扫过去",
  },
  neon: {
    fx: "neon",
    pal: ["#FF3FD1", "#3FF3FF", "#B3FF3F"],
    snd: "hit-neon",
    tag: "霓虹电弧，合成器一声",
  },
  stamp: {
    fx: "stamp",
    pal: ["#5A0F16", "#C4122F", "#F2C35B"],
    snd: "hit-stamp",
    tag: "金印砸下，很重",
  },
};

export const LOADOUT_PARTICLE_STYLES: Record<string, ParticleStyleEntry> = {
  sakura: { fx: "petals", pal: ["#FFC6DC", "#F08AB4", "#FFF2F7"], tag: "樱花纸片慢慢落" },
  snowfall: { fx: "snow", pal: ["#FFFFFF", "#CFE6FF", "#8FC6FF"], tag: "大片雪花，安静" },
  firefly: { fx: "embers", pal: ["#FFB24A", "#FFE08A", "#FF6A3A"], tag: "暖色火星往上升" },
  galaxy: { fx: "stars", pal: ["#B9A4FF", "#6FD3FF", "#FFF4D6"], tag: "星砂和光环" },
  notes: { fx: "notes", pal: ["#C46BFF", "#FF6FB7", "#7FD3FF"], tag: "声波一圈圈荡开" },
  coins: { fx: "coins", pal: ["#FFD25E", "#C8902A", "#FFF1C2"], tag: "金币翻着面弹出来" },
};

export const LOADOUT_ULT_STYLES: Record<string, UltStyleEntry> = {
  curtain: { fx: "curtain", pal: ["#C4122F", "#F2C35B", "#FFF4DC"], tag: "红幕拉开，聚光灯" },
  ink: { fx: "ink", pal: ["#1E1620", "#5B4A5E", "#DB1F74"], tag: "一滴墨晕满全场" },
  warp: { fx: "warp", pal: ["#7B5CFF", "#3DE0C8", "#FFFFFF"], tag: "星线拉长，穿过去" },
  stamp: { fx: "stamp", pal: ["#C4122F", "#F2C35B", "#FFF4DC"], tag: "巨印从天而降" },
};

export const LOADOUT_RESULT_STYLES: Record<string, ResultStyleEntry> = {
  fireworks: { pal: ["#FF6FA8", "#FFD36E", "#7FD3FF"], tag: "五发烟花，各炸各的颜色" },
  ribbon: { pal: ["#DB1F74", "#F2C35B", "#FFF4DC"], tag: "两条缎带横着抖开" },
  "stamp-rain": { pal: ["#C4122F", "#8C1730", "#F2C35B"], tag: "一枚枚印章盖下来" },
  popup: { pal: ["#F7A8C8", "#8FC6FF", "#FFE08A"], tag: "像立体书一样翻开" },
};

export const LOADOUT_COVER_STYLES: Record<string, CoverStyleEntry> = {
  sakura: {
    board: "#F08AB4",
    css: "radial-gradient(circle at 24% 20%,#fff 0 5%,transparent 6%),radial-gradient(circle at 70% 66%,#ffd9e8 0 7%,transparent 8%),linear-gradient(135deg,#FFC6DC,#F08AB4)",
    tag: "粉底，落樱",
  },
  night: {
    board: "#2A2157",
    css: "radial-gradient(circle at 30% 26%,#fff 0 1.4%,transparent 2%),radial-gradient(circle at 64% 44%,#fff 0 1%,transparent 1.6%),radial-gradient(circle at 78% 20%,#FFE08A 0 6%,transparent 7%),linear-gradient(160deg,#1B1740,#3B2A6B)",
    tag: "深蓝，一弯月",
  },
  kraft: {
    board: "#A67C52",
    css: "repeating-linear-gradient(90deg,rgba(90,60,30,.07) 0 2px,transparent 2px 6px),linear-gradient(135deg,#C9A277,#A67C52)",
    tag: "牛皮纸，粗纤维",
  },
  palace: {
    board: "#7A1426",
    css: "repeating-linear-gradient(45deg,rgba(242,195,91,.22) 0 2px,transparent 2px 12px),repeating-linear-gradient(-45deg,rgba(242,195,91,.22) 0 2px,transparent 2px 12px),linear-gradient(135deg,#8C1730,#5A0F16)",
    tag: "朱红，金线菱格",
  },
  ink: {
    board: "#D6CEC0",
    css: "radial-gradient(ellipse at 30% 70%,rgba(30,22,32,.75) 0 22%,transparent 46%),radial-gradient(ellipse at 74% 30%,rgba(30,22,32,.4) 0 14%,transparent 38%),linear-gradient(135deg,#F4EFE6,#DDD5C8)",
    tag: "宣纸，两团墨",
  },
  winter: {
    board: "#8FB6E8",
    css: "radial-gradient(circle at 22% 24%,#fff 0 3%,transparent 4%),radial-gradient(circle at 62% 60%,#fff 0 4%,transparent 5%),radial-gradient(circle at 80% 22%,#fff 0 2%,transparent 3%),linear-gradient(160deg,#CFE6FF,#8FB6E8)",
    tag: "浅蓝，初雪",
  },
};

export const LOADOUT_TABLES: Record<LoadoutSlot, Record<string, Record<string, unknown>>> = {
  hit: LOADOUT_HIT_STYLES as unknown as Record<string, Record<string, unknown>>,
  particles: LOADOUT_PARTICLE_STYLES as unknown as Record<string, Record<string, unknown>>,
  ult: LOADOUT_ULT_STYLES as unknown as Record<string, Record<string, unknown>>,
  result: LOADOUT_RESULT_STYLES as unknown as Record<string, Record<string, unknown>>,
  cover: LOADOUT_COVER_STYLES as unknown as Record<string, Record<string, unknown>>,
};

export const LOADOUT_MOTIFS: Record<string, string> = {
  "hit:ink":
    '<path d="M14 44L46 14" stroke-width="5"/><path d="M22 50L50 26" stroke-width="3" opacity=".7"/><circle cx="13" cy="20" r="3" fill="currentColor" stroke="none"/><circle cx="50" cy="46" r="2" fill="currentColor" stroke="none"/>',
  "hit:star":
    '<path d="M32 6c2 14 12 24 26 26-14 2-24 12-26 26-2-14-12-24-26-26 14-2 24-12 26-26z" fill="currentColor" stroke="none"/><circle cx="50" cy="13" r="2.500" fill="currentColor" stroke="none"/>',
  "hit:bubble":
    '<circle cx="26" cy="36" r="15"/><circle cx="46" cy="20" r="8"/><circle cx="48" cy="46" r="4.500"/><path d="M17 31a10 10 0 0 1 7-7" opacity=".7"/>',
  "hit:petal":
    '<path d="M10 44C24 46 44 36 56 14" stroke-width="3"/><path d="M40 40c-8-2-10-10-4-16 8 2 10 10 4 16z" fill="currentColor" stroke="none"/><path d="M22 28c-5-3-5-9 0-13 5 3 5 9 0 13z" fill="currentColor" stroke="none" opacity=".7"/>',
  "hit:neon":
    '<path d="M8 40l12-16 10 12 10-20 8 14 8-8" stroke-width="3.500"/><path d="M8 50h48" opacity=".5"/>',
  "hit:stamp":
    '<rect x="14" y="14" width="36" height="36" rx="4" stroke-width="4"/><path d="M23 24h18M23 32h18M23 40h12" stroke-width="3"/>',
  "particles:sakura":
    '<g fill="currentColor" stroke="none"><path d="M32 30c-5-8-3-16 0-20 3 4 5 12 0 20z"/><path d="M34 31c8-5 16-3 20 0-4 3-12 5-20 0z" opacity=".85"/><path d="M33 34c5 8 3 16 0 20-3-4-5-12 0-20z" opacity=".7"/><path d="M30 33c-8 5-16 3-20 0 4-3 12-5 20 0z" opacity=".85"/></g><circle cx="32" cy="32" r="2.500"/>',
  "particles:snowfall":
    '<path d="M32 8v48M11 20l42 24M53 20L11 44"/><path d="M26 12l6 6 6-6M26 52l6-6 6 6"/>',
  "particles:firefly":
    '<path d="M32 10c8 9 12 15 12 22a12 12 0 0 1-24 0c0-7 4-13 12-22z" fill="currentColor" stroke="none" opacity=".85"/><circle cx="14" cy="16" r="2" fill="currentColor" stroke="none"/><circle cx="52" cy="24" r="1.500" fill="currentColor" stroke="none"/><path d="M26 54h12"/>',
  "particles:galaxy":
    '<ellipse cx="32" cy="32" rx="24" ry="9" transform="rotate(-24 32 32)"/><circle cx="32" cy="32" r="6" fill="currentColor" stroke="none"/><circle cx="52" cy="18" r="1.800" fill="currentColor" stroke="none"/><circle cx="12" cy="46" r="1.400" fill="currentColor" stroke="none"/>',
  "particles:notes":
    '<path d="M24 44V16l22-5v28"/><ellipse cx="19" cy="45" rx="6" ry="4.500" fill="currentColor" stroke="none"/><ellipse cx="41" cy="40" rx="6" ry="4.500" fill="currentColor" stroke="none"/>',
  "particles:coins":
    '<ellipse cx="32" cy="22" rx="16" ry="7"/><path d="M16 22v10c0 4 7 7 16 7s16-3 16-7V22"/><path d="M16 32v10c0 4 7 7 16 7s16-3 16-7V32" opacity=".7"/>',
  "ult:curtain":
    '<path d="M8 10h48"/><path d="M10 10c2 16 0 30-2 44M22 10c0 14-4 28-12 40M54 10c-2 16 0 30 2 44M42 10c0 14 4 28 12 40"/><path d="M32 30l3 7 7 1-5 5 1 7-6-4-6 4 1-7-5-5 7-1z" fill="currentColor" stroke="none"/>',
  "ult:ink":
    '<path d="M32 8c10 12 16 20 16 28a16 16 0 0 1-32 0c0-8 6-16 16-28z" fill="currentColor" stroke="none"/><circle cx="50" cy="50" r="3" fill="currentColor" stroke="none" opacity=".6"/><circle cx="12" cy="18" r="2" fill="currentColor" stroke="none" opacity=".6"/>',
  "ult:warp":
    '<path d="M32 32L6 10M32 32L58 10M32 32L6 54M32 32L58 54M32 32V6M32 32v26M32 32H6M32 32h26" stroke-width="2"/><circle cx="32" cy="32" r="5" fill="currentColor" stroke="none"/>',
  "ult:stamp":
    '<path d="M22 8h20v14l6 8v8H16v-8l6-8z" fill="currentColor" stroke="none"/><path d="M12 46h40M18 54h28" stroke-width="4"/>',
  "result:fireworks":
    '<path d="M32 30V12M32 30l12-12M32 30l16 2M32 30l10 12M32 30L20 18M32 30l-16 2M32 30L22 42" stroke-width="2.500"/><path d="M32 40v16" opacity=".6"/><circle cx="32" cy="30" r="3" fill="currentColor" stroke="none"/>',
  "result:ribbon":
    '<path d="M6 22h52v14H6z" fill="currentColor" stroke="none" opacity=".9"/><path d="M6 22l8 7-8 7M58 22l-8 7 8 7" stroke-width="2.500"/><path d="M18 36l-4 16 8-5 6 7 2-18" opacity=".7"/>',
  "result:stamp-rain":
    '<rect x="8" y="10" width="20" height="20" rx="3" stroke-width="3" transform="rotate(-10 18 20)"/><rect x="34" y="18" width="22" height="22" rx="3" stroke-width="3" transform="rotate(8 45 29)"/><rect x="14" y="38" width="18" height="18" rx="3" stroke-width="3" transform="rotate(6 23 47)"/>',
  "result:popup":
    '<path d="M6 48l26-8 26 8M32 40V20M6 48V22l26-6 26 6v26"/><path d="M20 30l12-14 12 14" opacity=".7"/>',
};

export const LOADOUT_KIND_FRAMES: Record<string, string> = {
  hit: "M32 3l25 14.500v29L32 61 7 46.500v-29z",
  particles: "M32 3a29 29 0 1 0 0 58 29 29 0 0 0 0-58z",
  ult: "M32 3l8 15 17 3-12 12 3 17-16-8-16 8 3-17L7 21l17-3z",
  result: "M8 8h48v40L32 61 8 48z",
};

const ULT_DEMO_TITLES: Record<string, string> = {
  curtain: "谢幕",
  ink: "泼墨",
  warp: "跃迁",
  stamp: "落印",
};

const DEMOABLE_SLOTS = new Set(["hit", "particles", "ult", "result"]);

export function splitLoadoutId(id: string): [string, string] {
  const s = String(id || "");
  const k = s.indexOf(":");
  return k < 0 ? ["", s] : [s.slice(0, k), s.slice(k + 1)];
}

export function getLoadoutStyle(id: string): LoadoutStyleBase | null {
  const [slot, name] = splitLoadoutId(id);
  if (slot === "hit" && Object.hasOwn(LOADOUT_HIT_STYLES, name)) {
    return { slot: "hit", name, ...LOADOUT_HIT_STYLES[name] };
  }
  if (slot === "particles" && Object.hasOwn(LOADOUT_PARTICLE_STYLES, name)) {
    return { slot: "particles", name, ...LOADOUT_PARTICLE_STYLES[name] };
  }
  if (slot === "ult" && Object.hasOwn(LOADOUT_ULT_STYLES, name)) {
    return { slot: "ult", name, ...LOADOUT_ULT_STYLES[name] };
  }
  if (slot === "result" && Object.hasOwn(LOADOUT_RESULT_STYLES, name)) {
    return { slot: "result", name, ...LOADOUT_RESULT_STYLES[name] };
  }
  if (slot === "cover" && Object.hasOwn(LOADOUT_COVER_STYLES, name)) {
    return { slot: "cover", name, ...LOADOUT_COVER_STYLES[name] };
  }
  return null;
}

export function getLoadoutTag(id: string): string {
  return getLoadoutStyle(id)?.tag ?? "";
}

export function canDemoLoadoutItem(id: string): boolean {
  const [slot] = splitLoadoutId(id);
  return DEMOABLE_SLOTS.has(slot) && Boolean(getLoadoutStyle(id));
}

export interface LoadoutModeDeps extends StudyModeBaseDeps {
  random?: () => number;
  scheduleTimer?: (fn: () => void, ms: number) => ReturnType<typeof setTimeout>;
}

export function createLoadoutMode(deps: LoadoutModeDeps = {}): StudyLoadoutApi {
  const doc = () => deps.document ?? document;
  const random = deps.random ?? Math.random;
  const schedule = deps.scheduleTimer ?? ((fn, ms) => setTimeout(fn, ms));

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

  const svg = (markup: string, cls?: string): Node => {
    const t = doc().createElement("template");
    t.innerHTML = `<svg xmlns="http://www.w3.org/2000/svg" ${cls ? `class="${cls}"` : ""} aria-hidden="true" focusable="false" ${markup}</svg>`;
    return t.content.firstChild ?? doc().createElement("span");
  };

  const reduced = (): boolean =>
    Boolean(deps.desk?.motion?.reduced) || deps.fx?.settings?.().tier === "quiet";

  const sfx = (name: string, opts?: Record<string, unknown>): boolean => {
    try {
      return Boolean(deps.fx?.sfx?.(name, opts));
    } catch {
      return false;
    }
  };

  function current(slot: LoadoutSlot | string): LoadoutStyleBase | null {
    const id = deps.game?.cache?.state?.items?.equipped?.[slot];
    return id ? getLoadoutStyle(id) : null;
  }

  function hit(
    target: Element | { x: number; y: number },
    opts: {
      form?: StudyGameForm | null;
      crit?: boolean;
      size?: number;
      style?: LoadoutStyleBase | null;
    } = {},
  ): boolean {
    const engine = deps.fx;
    if (!engine?.hit) {
      return false;
    }
    const { form, crit = false, size, style } = opts;
    const st = style ?? current("hit");
    const fxForm = deps.game?.fxForm?.(form);
    const sizeOpts = size ? { size } : {};
    if (st?.fx) {
      engine.hit(st.fx, target, {
        crit,
        palette: st.pal,
        sfxName: st.snd,
        form: fxForm,
        ...sizeOpts,
      });
    } else {
      engine.hit(form?.hit || "sparkle", target, {
        crit,
        palette: form?.palette,
        form: fxForm,
        ...sizeOpts,
      });
    }
    return true;
  }

  function burst(
    target: Element | { x: number; y: number },
    opts: {
      form?: StudyGameForm | null;
      scale?: number;
      style?: LoadoutStyleBase | null;
      kind?: string;
    } = {},
  ): boolean {
    const engine = deps.fx;
    if (!engine?.burst) {
      return false;
    }
    const { form, scale = 1, style, kind } = opts;
    const st = style ?? current("particles");
    if (st?.fx) {
      engine.burst(st.fx, target, { palette: st.pal, scale });
    } else {
      engine.burst(kind || form?.particle || "sparkle", target, {
        palette: form?.palette,
        scale,
      });
    }
    return true;
  }

  function ultOf(form?: StudyGameForm | null) {
    const st = current("ult");
    if (st?.fx) {
      return { preset: st.fx, palette: st.pal, item: true };
    }
    return { preset: form?.ult || "burst", palette: form?.palette, item: false };
  }

  async function result(
    host: HTMLElement | null,
    opts: { rank?: string; style?: LoadoutStyleBase | null } = {},
  ): Promise<boolean> {
    const { rank = "A", style } = opts;
    const st = style ?? current("result");
    if (!st || !host?.isConnected) {
      return false;
    }
    host.querySelector(":scope > .pkl-res")?.remove();
    const restartPopup = host.classList.contains("pkl-popup");
    host.classList.remove("pkl-popup");
    if (reduced()) {
      return true;
    }
    const pal = st.pal ?? ["#FF6FA8", "#FFD36E", "#7FD3FF"];
    const layer = el("div", "pkl-res");
    layer.dataset.preset = st.name;
    layer.style.setProperty("--a", pal[0]);
    layer.style.setProperty("--b", pal[1]);
    layer.style.setProperty("--c", pal[2]);
    host.classList.add("pkl-res-host");
    host.append(layer);

    // 旧层被重播替换或随货架离开后，不再发出延迟声画。
    const later = (fn: () => void, ms: number) =>
      schedule(() => {
        if (layer.isConnected) {
          fn();
        }
      }, ms);
    const done = (ms: number) =>
      schedule(() => {
        layer.remove();
      }, ms);

    const point = (x: number, y: number) => {
      const r = host.getBoundingClientRect();
      return { x: r.left + r.width * x, y: r.top + r.height * y };
    };

    if (st.name === "fireworks") {
      const shots: ReadonlyArray<readonly [number, number, string]> = [
        [0.18, 0.3, "stars"],
        [0.8, 0.22, "confetti"],
        [0.5, 0.12, "sparkle"],
        [0.3, 0.6, "gold"],
        [0.72, 0.55, "hearts"],
      ];
      const pals: ReadonlyArray<readonly [string, string, string]> = [
        [pal[0], "#fff", pal[1]],
        [pal[2], pal[0], "#fff"],
        [pal[1], "#fff", pal[2]],
        ["#FFD25E", "#fff1c2", "#C8902A"],
        ["#C39BFF", "#fff", "#7FD3FF"],
      ];
      const count = rank === "C" ? 2 : rank === "B" ? 3 : 5;
      for (const [i, [x, y, kind]] of shots.slice(0, count).entries()) {
        later(() => {
          const trail = el("i", "pkl-rocket");
          trail.style.left = `${x * 100}%`;
          trail.style.setProperty("--y", `${y * 100}%`);
          trail.style.setProperty("--tone", pals[i][0]);
          layer.append(trail);
          sfx("firework", { pitch2: 1 + i * 0.12 });
          later(() => {
            try {
              deps.fx?.burst?.(kind, point(x, y), { palette: pals[i], scale: 1.25 });
            } catch {
              // No FX engine available
            }
          }, 280);
        }, i * 260);
      }
      done(2600);
    } else if (st.name === "ribbon") {
      for (const side of ["l", "r"] as const) {
        const r = el("div", `pkl-ribbon is-${side}`);
        r.append(
          el("span", "", side === "l" ? "STAGE CLEAR" : rank === "S" ? "PERFECT" : "WELL DONE"),
        );
        layer.append(r);
      }
      sfx("ribbon");
      later(() => {
        try {
          deps.fx?.burst?.("confetti", point(0.5, 0.1), { palette: pal, scale: 1.2 });
        } catch {
          // No FX engine available
        }
      }, 360);
      done(2800);
    } else if (st.name === "stamp-rain") {
      const words =
        rank === "S"
          ? ["优", "满", "赞", "妙", "稳", "绝", "优"]
          : rank === "C"
            ? ["阅", "加", "油"]
            : ["阅", "赞", "稳", "过", "好"];
      for (const [i, w] of words.entries()) {
        later(() => {
          const s = el("div", "pkl-seal", w);
          s.style.left = `${8 + ((i * 37) % 84)}%`;
          s.style.top = `${10 + ((i * 53) % 62)}%`;
          s.style.setProperty("--rot", `${((i * 47) % 40) - 20}deg`);
          layer.append(s);
          later(() => {
            sfx("hit-stamp");
          }, 130);
        }, i * 150);
      }
      done(3000);
    } else if (st.name === "popup") {
      if (restartPopup) {
        void host.offsetWidth; // 先提交上一次动画的移除，再重新播放。
      }
      host.classList.add("pkl-popup");
      later(() => {
        host.classList.remove("pkl-popup");
      }, 1200);
      for (let i = 0; i < 5; i++) {
        const p = el("i", "pkl-fold");
        p.style.setProperty("--i", String(i));
        p.style.left = `${12 + i * 19}%`;
        layer.append(p);
      }
      sfx("popup");
      later(() => {
        try {
          deps.fx?.burst?.("cards", point(0.5, 0.3), { palette: pal, scale: 1.1 });
        } catch {
          // No FX engine available
        }
      }, 420);
      done(2400);
    }
    return true;
  }

  function emblem(id: string, opts: { size?: string } = {}): HTMLDivElement {
    const size = opts.size ?? "md";
    const st = getLoadoutStyle(id);
    const [slot, name] = splitLoadoutId(id);
    const box = el("div", `pkl-emblem is-${size}`);
    box.dataset.slot = slot;
    box.dataset.name = name;
    if (!st) {
      box.append(el("b", "", "?"));
      return box;
    }
    if (slot === "cover") {
      box.classList.add("is-cover");
      const c = el("i", "pkl-cover");
      if (st.css) {
        c.style.background = st.css;
      }
      c.append(el("i", "pkl-cover__spine"), el("i", "pkl-cover__label"));
      box.append(c);
      return box;
    }
    const [a, b, c] = st.pal ?? ["#F7A8C8", "#DB1F74", "#FFE36E"];
    box.style.setProperty("--a", a);
    box.style.setProperty("--b", b);
    box.style.setProperty("--c", c);
    const gid = `pkl-g-${random().toString(36).slice(2, 8)}`;
    const frame = LOADOUT_KIND_FRAMES[slot] ?? LOADOUT_KIND_FRAMES.particles;
    box.append(
      svg(
        `viewBox="0 0 64 64"><defs><linearGradient id="${gid}" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="${a}"/><stop offset="1" stop-color="${b}"/></linearGradient></defs>
      <path class="frame" d="${frame}" fill="url(#${gid})"/><path class="rim" d="${frame}" fill="none"/>
      <g fill="none" stroke="currentColor" stroke-width="2.600" stroke-linecap="round" stroke-linejoin="round" transform="translate(13 13) scale(.594)"><g class="motif">${LOADOUT_MOTIFS[id] ?? ""}</g></g>`,
        "pkl-emblem__svg",
      ),
    );
    return box;
  }

  async function demo(id: string, node: Element | null): Promise<boolean> {
    const st = getLoadoutStyle(id);
    if (!st || !node) {
      return false;
    }
    if (st.slot === "hit") {
      hit(node, { style: st, crit: false, size: 0.9 });
      return true;
    }
    if (st.slot === "particles") {
      burst(node, { style: st, scale: 0.9 });
      sfx("reward", {});
      return true;
    }
    if (st.slot === "result") {
      const closest = node.closest(".pks-sku, .pks-wr__detail, .pks-dex__card");
      const targetHost =
        closest instanceof HTMLElement ? closest : node instanceof HTMLElement ? node : null;
      return result(targetHost, { style: st, rank: "S" });
    }
    if (st.slot === "ult") {
      const g = deps.game;
      const form = g?.equippedForm?.();
      const preset = st.fx ?? "burst";
      try {
        await deps.fx?.cinematic?.(preset, {
          text: ULT_DEMO_TITLES[preset] ?? "大招",
          sub: "PREVIEW · 试看",
          kicker: form?.name || "碧琪",
          art: (form?.id ? g?.ultArt?.(form.id) || g?.portrait?.(form.id) : undefined) ?? undefined,
          palette: st.pal,
          particle: form?.particle,
          form: g?.fxForm?.(form),
        });
      } catch {
        // Cinematic skipped or WebGL unavailable
      }
      return true;
    }
    return false;
  }

  return {
    current,
    hit,
    burst,
    ultOf,
    result,
    emblem,
    demo,
    tagOf: getLoadoutTag,
    canDemo: canDemoLoadoutItem,
    styleOf: getLoadoutStyle,
    tables: LOADOUT_TABLES,
  };
}
