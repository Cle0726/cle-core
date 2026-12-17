/**
 * K6: native port of `ui/injections/laolao-game-demo.js` — the `?game-demo`
 * developer / QA page that plays every FX recipe, hit, ultimate cut-in, sigil
 * and award once. Without the query parameter nothing is installed.
 *
 * With it, the injection's existing name `window.__pinkieGameDemo` is claimed
 * immediately as a write-ignoring accessor (no new global name), so the
 * deferred legacy script's `|| window.__pinkieGameDemo` guard exits and only
 * one panel is built. The returned object is filled in once the FX engine
 * (`window.__pinkieGameFx`, native or legacy) is ready, as before. Its styles
 * (`.pk-gamefx-demo*`) ship with the FX stylesheet.
 */
import { poll as domPoll } from "../../lib/dom-watch/dom-watch.ts";
import type { FxTarget, FxTierId, StudyGameFxEngine } from "../../lib/study-game/types.ts";

const BRIDGE = "__pinkieGameDemo";
const FX_BRIDGE = "__pinkieGameFx";
const DEMO_FORM = { id: "daily", name: "日常碧琪", palette: ["#F7A8C8", "#DB1F74", "#FFD36E"] };

export type GameDemoApi = {
  playAll?: (opts?: { gap?: number; cineGap?: number }) => Promise<string[]>;
  target?: HTMLElement;
  center?: () => { x: number; y: number };
  hud?: HTMLElement;
  form?: typeof DEMO_FORM;
};

export type GameDemoTarget = {
  document?: Document;
  location?: { search: string };
  addEventListener?: (type: string, fn: () => void, opts?: AddEventListenerOptions) => void;
  [key: string]: unknown;
};

export type GameDemoBootOptions = {
  /** Stats refresher (tests). Defaults to dom-watch `poll`. */
  poll?: (handler: () => void, ms: number) => unknown;
};

const wait = (ms: number) =>
  new Promise<void>((resolve) => {
    setTimeout(resolve, ms);
  });

function whenFx(target: GameDemoTarget): Promise<StudyGameFxEngine> {
  return new Promise((resolve) => {
    const now = target[FX_BRIDGE] as StudyGameFxEngine | undefined;
    if (now) {
      resolve(now);
      return;
    }
    target.addEventListener?.(
      "pinkie:gamefx-ready",
      () => resolve(target[FX_BRIDGE] as StudyGameFxEngine),
      { once: true },
    );
  });
}

async function boot(
  target: GameDemoTarget,
  doc: Document,
  api: GameDemoApi,
  poll: (handler: () => void, ms: number) => unknown,
): Promise<void> {
  const fx = await whenFx(target);
  const el = (tag: string, cls?: string, text?: string) => {
    const n = doc.createElement(tag);
    if (cls) {
      n.className = cls;
    }
    if (text != null) {
      n.textContent = text;
    }
    return n;
  };
  const stage = el("div", "pk-gamefx-demo-stage");
  const foe = el("div", "target", "错题怪");
  stage.append(foe);
  const hud = el("div", "target");
  hud.dataset.gameHud = "stars";
  hud.textContent = "星星 0";
  hud.style.cssText =
    "position:absolute;right:40px;top:30px;width:120px;height:52px;border-radius:14px;font-size:15px";
  stage.append(hud);
  const panel = el("aside", "pk-gamefx-demo");
  panel.append(el("h2", "", "Game FX"));
  const out = el("output");
  const center = () => {
    const r = foe.getBoundingClientRect();
    return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
  };
  const at = (): FxTarget => center();
  const section = (title: string) => {
    panel.append(el("h3", "", title));
    const g = el("div", "grid");
    panel.append(g);
    return g;
  };
  const button = (grid: HTMLElement, label: string, fn: () => unknown) => {
    const b = el("button", "", label);
    b.addEventListener("click", () => void fn());
    grid.append(b);
    return b;
  };

  const tiers = section("档位");
  const paint = () => {
    const s = fx.settings();
    for (const [id, b] of tierButtons) {
      b.setAttribute("aria-pressed", String(s.tier === id));
    }
  };
  const tierButtons = fx.tiers.map(
    (t) =>
      [
        t.id,
        button(tiers, t.label, () => {
          fx.setTier(t.id as FxTierId);
          paint();
        }),
      ] as const,
  );
  paint();
  target.addEventListener?.("pinkie:gamefx-settings", paint);

  const kinds = section(`配方（${fx.kinds.length}）`);
  for (const k of fx.kinds) {
    button(kinds, k, () => fx.burst(k, at()));
  }
  const hits = section(`命中招式（${fx.hits.length}）`);
  for (const h of fx.hits) {
    button(hits, h, () => fx.hit(h, at(), { crit: false }));
  }
  const crit = section("暴击 / 法阵 / 彗星");
  button(crit, "暴击·一闪", () => fx.hit("slash", at(), { crit: true }));
  button(crit, "暴击·水晶", () => fx.hit("shard", at(), { crit: true }));
  button(crit, "法阵", () => fx.sigil({ x: center().x, y: center().y + 70 }));
  button(crit, "彗星 → HUD", () => fx.comet(at(), hud, { count: 14 }));
  button(crit, "冲击", () => fx.impact(at()));
  const presets = section(`大招切入（${fx.presets.length}）`);
  for (const p of fx.presets) {
    button(presets, fx.presetLabel[p], () =>
      fx.cinematic(p, {
        text: "星砂 · 流转",
        sub: "连续盖章 7 天",
        kicker: DEMO_FORM.name,
        palette: DEMO_FORM.palette,
        particle: "stars",
        form: DEMO_FORM,
      }),
    );
  }
  const awards = section("奖励");
  for (const lv of ["small", "medium", "big", "cinematic"]) {
    button(awards, lv, () =>
      fx.playAward(
        {
          id: "demo-" + lv + Date.now(),
          kind: lv === "cinematic" ? "awaken" : "stars",
          amount: lv === "small" ? 3 : 48,
          reason: "背一背 · 全对",
          fx: lv,
        },
        {
          from: foe,
          form: DEMO_FORM,
          palette: lv === "cinematic" ? DEMO_FORM.palette : undefined,
          kicker: DEMO_FORM.name,
        },
      ),
    );
  }
  button(awards, "金印", () =>
    fx.playAward(
      { id: "seal-" + Date.now(), kind: "seals", amount: 2, reason: "守关成功", fx: "medium" },
      { from: foe },
    ),
  );
  button(awards, "碎片", () =>
    fx.playAward(
      { id: "shard-" + Date.now(), kind: "shards", amount: 5, reason: "收服错题怪", fx: "small" },
      { from: foe },
    ),
  );

  async function playAll({ gap = 380, cineGap = 300 } = {}): Promise<string[]> {
    const log: string[] = [];
    for (const k of fx.kinds) {
      await fx.burst(k, at());
      log.push(k);
      await wait(gap);
    }
    for (const h of fx.hits) {
      await fx.hit(h, at(), { sound: false });
      log.push("hit:" + h);
      await wait(gap);
    }
    for (const p of fx.presets) {
      const r = await fx.cinematic(p, {
        text: "星砂 · 流转",
        sub: fx.presetLabel[p],
        kicker: DEMO_FORM.name,
        palette: DEMO_FORM.palette,
        particle: "stars",
      });
      log.push(p + ":" + (r.played ? "ok" : r.reason));
      await wait(cineGap);
    }
    for (const lv of ["small", "medium", "big"]) {
      await fx.playAward(
        { id: "all-" + lv + Date.now(), kind: "stars", amount: 12, reason: "演示", fx: lv },
        { from: foe },
      );
    }
    return log;
  }

  const all = el("button", "", "▶ 全部放一遍");
  all.style.marginTop = "14px";
  all.addEventListener("click", () => void playAll());
  panel.append(all, out);
  doc.body.append(stage, panel);
  poll(() => {
    const s = fx.stats();
    const f = fx.fps(1500);
    const gl = s.webgl ? "on" : s.fallback ? "flat" : "idle";
    out.textContent = [
      `tier ${fx.settings().label}`,
      `WebGL ${gl}  ctx ${s.contexts}`,
      `rAF ${s.rafActive ? "run" : "stop"}  frames ${s.frames}`,
      `fps median ${f.median}  p5 ${f.p5}`,
    ].join("\n");
  }, 500);
  Object.assign(api, { playAll, target: foe, center, hud, form: DEMO_FORM });
}

/**
 * Install the `?game-demo` panel. Returns false (and changes nothing) without
 * the query parameter, without a document, or when the name is already taken.
 */
export function installGameDemo(
  target: GameDemoTarget = globalThis as unknown as GameDemoTarget,
  options: GameDemoBootOptions = {},
): boolean {
  const doc = target.document;
  if (
    !doc ||
    !/[?&]game-demo\b/.test(target.location?.search ?? "") ||
    Object.hasOwn(target, BRIDGE)
  ) {
    return false;
  }
  const api: GameDemoApi = {};
  Object.defineProperty(target, BRIDGE, {
    configurable: false,
    enumerable: true,
    get: () => api,
    // Late `window.__pinkieGameDemo = {...}` writes from the injection are ignored (#432).
    set: () => {},
  });
  const poll = options.poll ?? ((handler: () => void, ms: number) => domPoll(handler, ms));
  const start = () => void boot(target, doc, api, poll);
  if (doc.readyState === "loading") {
    doc.addEventListener("DOMContentLoaded", start, { once: true });
  } else {
    start();
  }
  return true;
}
