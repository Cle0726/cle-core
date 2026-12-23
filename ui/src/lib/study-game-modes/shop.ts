// Ported from super-pinkie/ui/injections/laolao-game-shop.js (K6-22b).
// Shop, gacha (3D + flat fallback), wardrobe (forms + cosmetic loadout), and codex views.

import type {
  StudyDeskViewContext,
  StudyFormStageHost,
  StudyFormStageLive,
  StudyGameAward,
  StudyGameCache,
  StudyGameForm,
  StudyGameSceneHandle,
  StudyGameState,
  StudyLoadoutApi,
  StudyModeBaseDeps,
  StudyMonsterRecord,
  StudyStageHost,
  StudyThreeColorLike,
  StudyThreeEulerLike,
  StudyThreeObject3DLike,
  StudyThreeRendererLike,
  StudyThreeVector3Like,
  StudyViewRuntime,
} from "./types.ts";

export interface ShopRarityInfo {
  label: string;
  tone: string;
  name: string;
}

export const SHOP_RARITY: Record<string, ShopRarityInfo> = {
  N: { label: "N", tone: "#B9AEA4", name: "普通" },
  R: { label: "R", tone: "#6F8FD6", name: "稀有" },
  SR: { label: "SR", tone: "#C2569A", name: "超稀有" },
  SSR: { label: "SSR", tone: "#D9A441", name: "传说" },
  limited: { label: "限定", tone: "#5BA7B5", name: "节气限定" },
  exclusive: { label: "专属", tone: "#8E6BD8", name: "专属" },
};

export const SHOP_ITEM_KIND: Record<string, readonly [string, string]> = {
  form: ["FORM", "形态"],
  fx: ["HIT FX", "命中特效"],
  hit: ["HIT FX", "命中特效"],
  particles: ["PARTICLES", "粒子主题"],
  ult: ["ULTIMATE", "大招过场"],
  result: ["RESULT", "结算动画"],
  cover: ["COVER", "书封"],
  stickers: ["STICKERS", "贴纸"],
  title: ["TITLE", "称号"],
};

export const CODEX_SPECIES: ReadonlyArray<readonly [string, string, string]> = [
  ["echo-bat", "回声蝙蝠", "listening"],
  ["shell-crab", "海螺小蟹", "listening"],
  ["block-golem", "字母积木魔像", "vocab"],
  ["sticky-ghost", "便利贴幽灵", "vocab"],
  ["quiz-shroom", "题目蘑菇", "vocab"],
  ["ink-slime", "迷糊史莱姆", "grammar"],
  ["tangle-yarn", "时态毛线团", "grammar"],
  ["clock-beetle", "时钟甲虫", "grammar"],
  ["bookworm", "书虫", "reading"],
  ["paper-fox", "纸狐", "reading"],
  ["lost-crane", "迷路纸鹤", "translation"],
  ["bridge-troll", "小桥怪", "translation"],
  ["inkpot-imp", "墨水瓶小鬼", "writing"],
  ["eraser-gnome", "橡皮小精灵", "writing"],
  ["shaving-hog", "卷笔刀刺猬", "writing"],
  ["fog-puff", "迷雾团", "other"],
];

export const GACHA_CAPSULE_TONES: Record<string, readonly [string, string, number]> = {
  N: ["#D8CFC5", "#EFE8DF", 0],
  R: ["#5E7FC8", "#EEF0F6", 0.25],
  SR: ["#B4417F", "#F6ECF2", 0.55],
  SSR: ["#D49A2F", "#FFF4DC", 1],
};

export const WARDROBE_SETS: ReadonlyArray<readonly [string, string, readonly string[]]> = [
  [
    "v2",
    "八面碧琪",
    ["daily", "unrestricted", "alicorn", "crystal", "seapony", "kirin", "batpony", "serious"],
  ],
];

const RARITY_RANK: readonly string[] = ["N", "R", "SR", "SSR"];

const STICKER_ART_MAP: Record<string, string> = {
  pack1: "cheer",
  pack2: "combo",
  pack3: "finish",
  pack4: "focus",
  pack5: "jar",
  pack6: "leave",
  pack7: "oops",
  pack8: "finish",
};

const SKILL_ICON_MAP: Record<string, string> = {
  eliminate: "lens",
  heal: "heart",
  shield: "shield",
  double: "twin",
};

export interface ShopPriceSpec {
  stars?: number;
  seals?: number;
  shards?: number;
}

export interface ShopPreviewEntry {
  kind: string;
  itemId?: string;
  name?: string;
}

export interface ShopSkuItem {
  sku: string;
  kind: string;
  itemId: string;
  name: string;
  desc?: string;
  owned?: boolean;
  discount?: number;
  price?: ShopPriceSpec;
}

export interface ShopCatalogResponse {
  refreshAt: string | number;
  shelves?: Record<string, ShopSkuItem[]>;
}

export interface ShopBuyResponse {
  awards?: StudyGameAward[];
}

export interface GachaResultItem {
  rarity: string;
  kind: string;
  itemId: string;
  name?: string;
  dup?: boolean;
  shards?: number;
}

export interface GachaBanner {
  id: string;
  name: string;
  rates?: Record<string, number>;
  formShare?: Record<string, number>;
  firstTenForm?: boolean;
  effectiveSSR?: number;
  pity?: {
    sr?: number;
    ssr?: number;
    softStart?: number;
    count?: {
      sr?: number;
      ssr?: number;
    };
  };
  cost: {
    single: ShopPriceSpec;
    ten?: ShopPriceSpec;
    firstTen?: boolean;
  };
  pools?: Record<string, Array<{ itemId?: string; name?: string; kind?: string }>>;
}

export interface GachaPullResponse {
  results: GachaResultItem[];
  awards?: StudyGameAward[];
}

export interface GachaSceneInstance {
  opaque: boolean;
  animating: () => boolean;
  resize: (w: number, h: number) => void;
  update: (dt: number) => void;
  render: (renderer: StudyThreeRendererLike) => void;
  pull: (results: GachaResultItem[]) => Promise<{ open: () => Promise<void> }>;
  dispose: () => void;
}

export interface ShopModeDeps extends StudyModeBaseDeps {
  loadout?: StudyLoadoutApi | null;
  formStage?: StudyFormStageHost | null;
  stage?: StudyStageHost | null;
  now?: () => number;
  scheduleTimer?: (fn: () => void, ms: number) => ReturnType<typeof setTimeout>;
}

export function formatShopNumber(n: unknown): string {
  return (Number(n) || 0).toLocaleString("en-US");
}

export function getShopItemName(cache: StudyGameCache | undefined, id: string): string {
  const names = cache?.itemNames || {};
  if (names[id]) {
    return names[id];
  }
  const slot = String(id || "").split(":")[0];
  return (SHOP_ITEM_KIND[slot] || ["ITEM", "收藏品"])[1];
}

export function learnShopItemNames(
  cache: StudyGameCache | undefined,
  list: ReadonlyArray<{ itemId?: string; name?: string; kind?: string }> | undefined,
): void {
  if (!cache) {
    return;
  }
  if (!cache.itemNames) {
    cache.itemNames = {};
  }
  const names = cache.itemNames;
  for (const it of list || []) {
    if (it?.itemId && it.name && it.kind !== "form") {
      names[it.itemId] = it.name;
    }
  }
}

export function formatGachaRateText(rarity: string, banner: GachaBanner): string {
  const fs = banner.formShare?.[rarity];
  const pc = fs !== undefined ? Math.round(fs * 100) : null;
  if (rarity === "SSR") {
    return "传说形态";
  }
  if (rarity === "N") {
    return "贴纸 / 称号 / 碎片";
  }
  const things = rarity === "SR" ? "粒子 / 大招演出 / 碎片" : "封面 / 命中特效 / 结算动画 / 碎片";
  return pc !== null
    ? `${things}，其中形态约 ${pc}%`
    : `${SHOP_RARITY[rarity]?.name || rarity}形态或特效`;
}

export function getHighestRarityResult(
  results: ReadonlyArray<GachaResultItem>,
): GachaResultItem | undefined {
  return results.reduce<GachaResultItem | undefined>((best, item) => {
    if (!best) {
      return item;
    }
    return RARITY_RANK.indexOf(item.rarity) > RARITY_RANK.indexOf(best.rarity) ? item : best;
  }, undefined);
}

export function splitGachaAwards(awards: ReadonlyArray<StudyGameAward> | undefined): {
  shown: StudyGameAward[];
  other: StudyGameAward[];
} {
  const shown: StudyGameAward[] = [];
  const other: StudyGameAward[] = [];
  for (const a of awards || []) {
    if (a.source?.type === "gacha") {
      shown.push(a);
    } else {
      other.push(a);
    }
  }
  return { shown, other };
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

export function createShopMode(deps: ShopModeDeps = {}) {
  const doc = () => deps.document ?? document;
  const now = deps.now ?? Date.now;
  const schedule = deps.scheduleTimer ?? ((fn, ms) => setTimeout(fn, ms));
  let gachaSceneRegistered = false;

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

  const itemName = (id: string): string => getShopItemName(deps.game?.cache, id);
  const learnNames = (list?: ReadonlyArray<{ itemId?: string; name?: string; kind?: string }>) =>
    learnShopItemNames(deps.game?.cache, list);

  function price(p: ShopPriceSpec = {}): HTMLSpanElement {
    const parts: Array<[string, string]> = [];
    if (p.stars) {
      parts.push([formatShopNumber(p.stars), "stars"]);
    }
    if (p.seals) {
      parts.push([formatShopNumber(p.seals), "seals"]);
    }
    if (p.shards) {
      parts.push([formatShopNumber(p.shards), "shards"]);
    }
    const n = el("span", "pks-price");
    for (const [v, k] of parts) {
      const c = el("span", "pks-price__c");
      if (deps.game?.glyph) {
        c.append(deps.game.glyph(k));
      }
      c.append(el("b", "pkg-num", v));
      n.append(c);
    }
    return n;
  }

  function pageHead(
    host: HTMLElement,
    opts: { kicker: string; title: string; back?: string; sub?: string },
  ): HTMLElement {
    const { kicker, title, back = "today", sub } = opts;
    const head = el("header", "pkb-page__head pks-head");
    const x = el("button", "pkb-x", "×");
    x.type = "button";
    const g0 = deps.game;
    const useStack = back === "today" && Boolean(g0?.goBack);
    x.setAttribute("aria-label", useStack && g0?.backLabel ? g0.backLabel() : "返回");
    x.addEventListener("click", () => {
      if (useStack && g0?.goBack) {
        g0.goBack();
      } else {
        deps.desk?.go(back);
      }
    });
    const t = el("div");
    t.append(el("small", "pkb-kicker", kicker), el("h2", "", title));
    if (sub) {
      t.append(el("p", "pks-sub", sub));
    }
    const hud = el("div", "pkb-page__hud");
    head.append(x, t, hud);
    host.append(head);
    try {
      deps.game?.hud(hud, { compact: true });
    } catch {
      // HUD is optional
    }
    return head;
  }

  function preview(entry: ShopPreviewEntry): HTMLDivElement {
    const box = el("div", "pks-pv");
    box.dataset.kind = entry.kind;
    const g = deps.game;

    if (entry.kind === "form" && entry.itemId) {
      const img = el("img");
      img.alt = "";
      img.decoding = "async";
      const scene = deps.formStage?.has(entry.itemId) ? g?.art(`form/${entry.itemId}/ult`) : null;
      img.src = scene || g?.portrait(entry.itemId) || "";
      if (scene) {
        box.classList.add("is-scene");
      }
      box.append(img);
      return box;
    }

    const lo = deps.loadout;
    const st = entry.itemId ? lo?.styleOf(entry.itemId) : null;
    if (lo && st && entry.itemId) {
      box.classList.add("is-fx");
      if (st.pal) {
        box.style.setProperty("--pv-a", st.pal[0]);
      }
      const em = lo.emblem(entry.itemId);
      box.append(em);
      if (lo.canDemo(entry.itemId)) {
        const tryBtn = el("button", "pkl-try");
        tryBtn.type = "button";
        tryBtn.innerHTML =
          '<svg viewBox="0 0 12 12" aria-hidden="true"><path d="M3 1.500v9l7.500-4.500z"/></svg>';
        tryBtn.append(el("span", "", "试一下"));
        tryBtn.setAttribute("aria-label", `试一下 ${entry.name || itemName(entry.itemId)}`);
        const demoItemId = entry.itemId;
        tryBtn.addEventListener("click", (e) => {
          e.stopPropagation();
          void lo.demo(demoItemId, em);
        });
        box.append(tryBtn);
      }
      return box;
    }

    const svgOf = (markup: string): Node => {
      const t = doc().createElement("template");
      t.innerHTML = markup;
      return t.content.firstChild ?? doc().createElement("span");
    };

    const name =
      entry.name || (entry.kind === "shards" ? "通用碎片" : itemName(entry.itemId || ""));
    const [en] = entry.kind === "shards" ? ["SHARDS"] : SHOP_ITEM_KIND[entry.kind] || ["ITEM"];
    const card = el("div", "pks-pv__card");

    if (entry.kind === "shards") {
      card.append(
        el("small", "", en),
        svgOf(
          '<svg class="pks-gem" viewBox="0 0 64 64" aria-hidden="true"><defs><linearGradient id="pks-gem-g" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#fff"/><stop offset=".5" stop-color="#BFD4FF"/><stop offset="1" stop-color="#8E6BD8"/></linearGradient></defs><path d="M32 4l20 18-20 38L12 22z" fill="url(#pks-gem-g)" stroke="#fff" stroke-width="1.500" stroke-linejoin="round"/><path d="M12 22h40M32 4l-8 18 8 38 8-38z" fill="none" stroke="#fff" stroke-opacity=".7" stroke-width="1.200" stroke-linejoin="round"/><path class="glint" d="M20 20l8-10" stroke="#fff" stroke-width="2.400" stroke-linecap="round"/></svg>',
        ),
        el("span", "pks-pv__name", name),
      );
    } else if (entry.kind === "stickers") {
      const packKey = String(entry.itemId || "").split(":")[1] || "";
      const src = g?.art?.(`sticker/${STICKER_ART_MAP[packKey] || "cheer"}`);
      if (src) {
        const im = el("img", "pks-pv__sticker");
        im.alt = "";
        im.decoding = "async";
        im.loading = "lazy";
        im.src = src;
        card.append(el("small", "", en), im, el("span", "pks-pv__name", name));
      } else {
        card.append(
          el("small", "", en),
          el("b", "pks-pv__glyph", [...name][0] || "贴"),
          el("span", "pks-pv__name", name),
        );
      }
    } else if (entry.kind === "title") {
      const short = [...name].slice(0, 5).join("");
      const leaves = [0, 1, 2, 3]
        .map(
          (i) =>
            `<path d="M${25 + i * 3} ${22 + i * 10}c-8-1-11-6-12-12 7 0 11 4 12 12z" fill="currentColor" fill-opacity=".25"/><path d="M${95 - i * 3} ${22 + i * 10}c8-1 11-6 12-12-7 0-11 4-12 12z" fill="currentColor" fill-opacity=".25"/>`,
        )
        .join("");
      card.append(
        el("small", "", en),
        svgOf(
          `<svg class="pks-ribbon" viewBox="0 0 120 84" aria-hidden="true"><g class="laurel" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M36 58C22 48 18 30 26 14"/><path d="M84 58c14-10 18-28 10-44"/>${leaves}</g><path class="star" d="M60 8l4.200 8.500 9.400 1.400-6.800 6.600 1.600 9.300L60 29.400l-8.400 4.400 1.600-9.300-6.800-6.600 9.400-1.400z" fill="currentColor"/><path class="tail" d="M10 50l12 4v22l-12-6 5-8zM110 50l-12 4v22l12-6-5-8z" fill="currentColor" fill-opacity=".55"/><path class="band" d="M18 46h84v24H18z" fill="currentColor"/><text x="60" y="63.500" text-anchor="middle" font-size="${short.length > 4 ? 12.5 : 14.5}" font-weight="900" fill="#fff" letter-spacing="1.500">${short.replace(/[<&>]/g, "")}</text></svg>`,
        ),
      );
    } else {
      card.append(
        el("small", "", en),
        el("b", "pks-pv__glyph", [...name][0] || "藏"),
        el("span", "pks-pv__name", name),
      );
    }
    box.append(card);
    return box;
  }

  async function mountShop(host: HTMLElement): Promise<void> {
    host.classList.add("pks-page", "pks-shop");
    pageHead(host, { kicker: "SHOP", title: "商店" });
    const g = deps.game;
    const body = el("div", "pks-shelves");
    host.append(body);
    body.append(el("p", "pkb-empty", "正在摆货…"));
    if (!g) {
      body.replaceChildren(el("p", "pkb-empty", "商店暂时打不开"));
      return;
    }

    let cat: ShopCatalogResponse;
    let s: StudyGameState;
    try {
      const [c, st] = await Promise.all([
        g.call<ShopCatalogResponse>("shop.catalog"),
        g.refresh(),
        g.forms(),
        g.manifest(),
      ]);
      cat = c;
      s = st;
    } catch (e) {
      body.replaceChildren(el("p", "pkb-empty", errorMessage(e, "商店暂时打不开")));
      return;
    }
    if (!host.isConnected) {
      return;
    }
    for (const list of Object.values(cat.shelves || {})) {
      learnNames(list);
    }

    function skuCard(it: ShopSkuItem): HTMLElement {
      const c = el("article", "pks-sku");
      c.dataset.kind = it.kind;
      c.toggleAttribute("data-owned", Boolean(it.owned));
      const form = it.kind === "form" ? g!.formOf(it.itemId) : null;
      if (form) {
        c.dataset.rarity = form.rarity;
        c.style.setProperty("--tone", SHOP_RARITY[form.rarity]?.tone || "#B9AEA4");
        c.style.setProperty("--fa", form.palette?.[0] || "#F7A8C8");
      }
      c.append(preview(it));
      const info = el("div", "pks-sku__info");
      const slotKey = String(it.itemId || "").split(":")[0];
      const tagText = form
        ? `${SHOP_RARITY[form.rarity]?.label || form.rarity} · ${SHOP_ITEM_KIND.form[1]}`
        : (SHOP_ITEM_KIND[slotKey] || SHOP_ITEM_KIND[it.kind] || ["", ""])[1];
      info.append(el("small", "pkg-kicker", tagText), el("b", "pks-sku__name", it.name));
      if (it.desc) {
        info.append(el("span", "pks-sku__desc", it.desc));
      }
      const feel = it.itemId ? deps.loadout?.tagOf(it.itemId) : "";
      if (feel && !it.desc) {
        info.append(el("span", "pkl-tag", feel));
      }
      const foot = el("div", "pks-sku__foot");
      if (it.owned) {
        foot.append(el("span", "pks-owned", "已拥有"));
      } else {
        const pr = price(it.price);
        if (it.discount) {
          c.append(el("em", "pks-off", `${Math.round(it.discount * 10)} 折`));
        }
        foot.append(pr);

        const wish = el("button", "pks-pin");
        wish.type = "button";
        const pinned = s.wishlist?.sku === it.sku;
        wish.setAttribute("aria-pressed", String(pinned));
        wish.title = pinned ? "从心愿单取下" : "钉到心愿单";
        wish.append(el("span", "", pinned ? "已钉" : "钉住"));
        wish.addEventListener("click", () => {
          void (async () => {
            try {
              await g!.call("wishlist.set", { sku: pinned ? null : it.sku });
              s = await g!.refresh();
              paint();
            } catch (e) {
              g!.toast(errorMessage(e, "心愿单设置失败"));
            }
          })();
        });

        const buy = el("button", "pkg-btn pks-buy", "购买");
        buy.type = "button";
        let armed = false;
        buy.addEventListener("click", () => {
          if (!armed) {
            armed = true;
            buy.textContent = "确认购买";
            buy.classList.add("is-armed");
            schedule(() => {
              if (armed && buy.isConnected) {
                armed = false;
                buy.textContent = "购买";
                buy.classList.remove("is-armed");
              }
            }, 3200);
            return;
          }
          buy.disabled = true;
          buy.textContent = "…";
          void (async () => {
            try {
              const r = await g!.call<ShopBuyResponse>("shop.buy", { sku: it.sku });
              await g!.play(r.awards || [], { from: c });
              [cat, s] = await Promise.all([
                g!.call<ShopCatalogResponse>("shop.catalog"),
                g!.refresh(),
              ]);
              paint();
            } catch (e) {
              buy.disabled = false;
              armed = false;
              buy.textContent = "购买";
              buy.classList.remove("is-armed");
              const msg = errorMessage(e, "没买成");
              g!.toast(msg);
              const why = c.querySelector(".pks-why") || el("p", "pks-why");
              why.textContent = g!.plain?.(msg) ?? msg;
              c.append(why);
            }
          })();
        });
        foot.append(wish, buy);
      }
      c.append(info, foot);
      return c;
    }

    function paint() {
      body.replaceChildren();
      const refreshMs = new Date(cat.refreshAt).getTime();
      const hours = Math.max(0, Math.ceil((refreshMs - now()) / 3600000));
      const shelves: ReadonlyArray<readonly [string, string, string, string]> = [
        ["daily", "每日货架", "DAILY", `北京 00:00 刷新 · 还有 ${hours} 小时`],
        [
          "limited",
          s.season?.name ? `${s.season.name} · 节气限定` : "节气限定",
          "SEASONAL",
          s.quiet
            ? "考前一周不上限定"
            : s.season?.until
              ? `上架到 ${s.season.until.slice(5).replace("-", " 月 ")} 日`
              : "",
        ],
        [
          "permanent",
          "常驻货架",
          "PERMANENT",
          "形态 · 命中特效 · 粒子主题 · 大招过场 · 结算动画（悬停可以试）",
        ],
        ["seal", "金印专柜", "SEAL COUNTER", "传说形态 · 过季复刻（万能碎片）"],
      ];
      for (const [key, title, en, note] of shelves) {
        const list = cat.shelves?.[key] || [];
        if (!list.length) {
          continue;
        }
        const sec = el("section", "pks-shelf");
        sec.dataset.shelf = key;
        const h = el("header", "pkg-sec");
        h.append(
          el("h3", "", title),
          el("span", "pkg-sec__meta", note),
          el("small", "pkg-kicker", en),
        );
        sec.append(h);
        const grid = el("div", "pks-grid");
        for (const it of list) {
          grid.append(skuCard(it));
        }
        sec.append(grid);
        body.append(sec);
      }
    }

    paint();
  }

  async function mountWardrobe(
    host: HTMLElement,
    ctx: StudyDeskViewContext = {},
  ): Promise<StudyViewRuntime | void> {
    host.classList.add("pks-page", "pks-wardrobe");
    pageHead(host, { kicker: "FORMS", title: "衣橱" });
    const g = deps.game;
    const wrap = el("div", "pks-wr");
    host.append(wrap);
    wrap.append(el("p", "pkb-empty", "正在打开衣橱…"));
    if (!g) {
      wrap.replaceChildren(el("p", "pkb-empty", "衣橱暂时打不开"));
      return;
    }

    let forms: StudyGameForm[];
    let s: StudyGameState;
    try {
      const [fs, st] = await Promise.all([g.forms(true), g.refresh(), g.manifest()]);
      forms = fs;
      s = st;
    } catch (e) {
      wrap.replaceChildren(el("p", "pkb-empty", errorMessage(e, "衣橱加载失败")));
      return;
    }
    if (!host.isConnected) {
      return;
    }

    const local = ctx.local?.() || {};
    let pick =
      (typeof local.wardrobePick === "string" && local.wardrobePick) ||
      s.form?.equipped ||
      forms[0]?.id ||
      "daily";
    let activeFormStage: StudyFormStageLive | null = null;

    function paintDetail(box: HTMLElement, f: StudyGameForm | undefined) {
      if (!f) {
        return;
      }
      if (f.palette?.[0]) {
        box.style.setProperty("--fa", f.palette[0]);
      }
      if (f.palette?.[1]) {
        box.style.setProperty("--fb", f.palette[1]);
      }
      if (f.palette?.[2]) {
        box.style.setProperty("--fc", f.palette[2]);
      }
      box.dataset.owned = String(Boolean(f.owned));

      const art = el("div", "pks-wr__art");
      const img = el("img");
      img.alt = f.name;
      img.decoding = "async";
      img.src = g!.portrait(f.id);

      activeFormStage?.destroy?.();
      activeFormStage = null;
      const fs = deps.formStage;
      let live: StudyFormStageLive | null = null;
      if (fs?.has(f.id)) {
        art.classList.add("is-live");
        live = fs.mount(art, f.id, {
          focus: 0.5,
          still: deps.fx?.settings?.().biqi === false,
        });
        activeFormStage = live;
        if (f.form) {
          art.append(el("p", "pks-wr__form", f.form));
        }
      } else {
        art.append(img);
        if (f.owned) {
          g!.ambient?.(art, f);
        }
      }
      if (!f.owned && !live) {
        art.append(el("span", "pks-wr__q", "？"));
      }

      const info = el("div", "pks-wr__info");
      info.append(
        el(
          "small",
          "pkg-kicker",
          `${SHOP_RARITY[f.rarity]?.label || f.rarity} · ${f.series === "mode" ? "MODE" : f.season ? "SEASONAL" : "FORM"}`,
        ),
        el("h3", "pks-wr__name", f.owned || live ? f.name : "还没遇见"),
      );
      const bonusEl = el("p", "pks-wr__bonus");
      bonusEl.append(
        g!.bonusText ? g!.bonusText(f.bonus?.text) : doc().createTextNode(f.bonus?.text || ""),
      );
      info.append(bonusEl);

      if (f.skill) {
        const sk = el("p", "pks-wr__skill");
        if (deps.stage) {
          sk.append(deps.stage.icon(SKILL_ICON_MAP[f.skill.kind] || "spark"));
        }
        sk.append(el("b", "", `战斗技能 · ${f.skill.name}`), el("span", "", f.skill.text));
        info.append(sk);
      }

      const pal = el("div", "pks-wr__pal");
      for (const c of f.palette || []) {
        const d = el("i");
        d.style.background = c;
        pal.append(d);
      }
      info.append(pal);

      if (f.owned) {
        const lv = f.level || { lv: 1, xp: 0, next: 100 };
        const aff = el("div", "pks-meter");
        const bar = el("i", "pks-meter__bar");
        bar.style.setProperty("--p", `${lv.next ? Math.min(100, (lv.xp / lv.next) * 100) : 100}%`);
        aff.append(
          el("span", "", `亲密度 Lv.${lv.lv}`),
          el(
            "em",
            "pkg-num",
            lv.next ? `${formatShopNumber(lv.xp)} / ${formatShopNumber(lv.next)}` : "MAX",
          ),
          bar,
        );
        info.append(aff);

        const aw = f.awaken || {};
        const awBox = el("div", "pks-awaken");
        awBox.toggleAttribute("data-done", Boolean(f.awakened));
        awBox.append(
          el("small", "pkg-kicker", "AWAKENING"),
          el("b", "", f.awakened ? "已觉醒" : aw.text || "觉醒挑战"),
        );
        if (!f.awakened) {
          const steps = el("ul", "pks-awaken__steps");
          const addStep = (ok: boolean, text: string) => {
            const li = el("li", "", text);
            li.dataset.ok = String(ok);
            steps.append(li);
          };
          addStep(lv.lv >= 10, `亲密度 Lv.10（现在 Lv.${lv.lv}）`);
          addStep(
            (aw.progress || 0) >= (aw.count || 1),
            `${aw.text || "挑战"}（${aw.progress || 0} / ${aw.count || 1}）`,
          );
          const shards = (s.wallet?.shards?.[f.id] || 0) + (s.wallet?.shards?.any || 0);
          const reqShards = aw.shards || 20;
          addStep(shards >= reqShards, `${reqShards} 碎片（有 ${shards}）`);
          awBox.append(steps);

          const go = el("button", "pkg-btn", "觉醒");
          go.type = "button";
          go.disabled = !aw.ready || shards < reqShards;
          go.addEventListener("click", () => {
            go.disabled = true;
            void (async () => {
              try {
                const r = await g!.call<ShopBuyResponse>("forms.awaken", { formId: f.id });
                await g!.play(r.awards || []);
                forms = await g!.forms(true);
                s = await g!.refresh();
                paint();
              } catch (e) {
                go.disabled = false;
                g!.toast(errorMessage(e, "觉醒失败"));
              }
            })();
          });
          awBox.append(go);
        }
        info.append(awBox);

        const act = el("div", "pks-wr__act");
        const eq = el("button", "pkg-btn", f.equipped ? "装备中" : "装备这个形态");
        eq.type = "button";
        eq.disabled = Boolean(f.equipped);
        eq.addEventListener("click", () => {
          eq.disabled = true;
          const prev = s.form?.equipped;
          void (async () => {
            try {
              await g!.call("forms.equip", { formId: f.id });
              try {
                deps.fx?.sfx?.("sparkle", { form: g!.fxForm(f) });
              } catch {
                // Ignore sfx error
              }
              if (live && prev && prev !== f.id) {
                await live.play?.(prev);
              } else if (!live) {
                try {
                  deps.fx?.burst?.(f.particle || "sparkle", img, {
                    palette: f.palette,
                    scale: 0.9,
                  });
                } catch {
                  // Ignore fx error
                }
              }
              forms = await g!.forms(true);
              s = await g!.refresh();
              paint();
            } catch (e) {
              eq.disabled = false;
              g!.toast(errorMessage(e, "装备失败"));
            }
          })();
        });

        const demo = el("button", "pkb-link", "看一眼大招");
        demo.type = "button";
        demo.addEventListener("click", () => {
          const emojiMap: Record<string, string> = {
            "⭐": " 星星 ",
            "🟡": " 金印 ",
            "💎": " 碎片 ",
          };
          const cleanSub = String(f.bonus?.text || "")
            .replace(/\s*(⭐|🟡|💎)\s*/gu, (m) => emojiMap[m.trim()] || " ")
            .replace(/\s+/g, " ")
            .trim();
          void deps.fx?.cinematic?.(f.ult || "burst", {
            text: f.name,
            sub: cleanSub,
            kicker: f.name,
            art: g!.ultArt(f.id) || g!.portrait(f.id),
            palette: f.palette,
            particle: f.particle,
            form: g!.fxForm(f),
          });
        });
        act.append(eq, demo);
        info.append(act);
      } else {
        const how = el("div", "pks-how");
        how.append(
          el("small", "pkg-kicker", "HOW TO GET"),
          el("p", "", f.howToGet || "商店 / 扭蛋"),
        );
        const isGacha = /扭蛋/.test(f.howToGet || "");
        const go = el("button", "pkb-link", isGacha ? "去扭蛋" : "去商店");
        go.type = "button";
        go.addEventListener("click", () => g!.open(isGacha ? "gacha" : "shop"));
        how.append(go);
        info.append(how);
      }

      // Cosmetic loadout items
      const ownedItems = s.items?.owned || [];
      if (ownedItems.length) {
        const eqBox = el("div", "pks-items");
        eqBox.append(el("small", "pkg-kicker", "LOADOUT"));
        const groups: Record<string, string[]> = {};
        for (const id of ownedItems) {
          const slot = id.split(":")[0];
          if (!groups[slot]) {
            groups[slot] = [];
          }
          groups[slot].push(id);
        }
        const lo = deps.loadout;
        for (const [slot, ids] of Object.entries(groups)) {
          if (slot === "stickers") {
            continue;
          }
          const slotLabel = (SHOP_ITEM_KIND[slot] || ["", slot])[1];
          if (lo && lo.tables[slot]) {
            const row = el("div", "pkl-slot");
            row.append(el("span", "", slotLabel));
            const list = el("div", "pkl-slot__list");
            list.setAttribute("role", "group");
            list.setAttribute("aria-label", slotLabel);
            const nowText = el("p", "pkl-slot__now");
            const paintRow = () => {
              const on = s.items?.equipped?.[slot] || "";
              for (const btnNode of list.querySelectorAll<HTMLButtonElement>(".pkl-pick")) {
                btnNode.setAttribute("aria-pressed", String((btnNode.dataset.id || "") === on));
              }
              nowText.textContent = on
                ? `${itemName(on)} · ${lo.tagOf(on)}`
                : "跟随形态：用现在这个形态自带的";
            };
            const pickBtn = (id: string) => {
              const b = el("button", `pkl-pick${id ? "" : " is-auto"}`);
              b.type = "button";
              b.dataset.id = id;
              b.title = id ? itemName(id) : "跟随形态";
              b.setAttribute("aria-label", b.title);
              if (id) {
                b.append(lo.emblem(id, { size: "sm" }));
              } else {
                b.textContent = "跟随";
              }
              b.addEventListener("click", () => {
                void (async () => {
                  try {
                    await g!.call("items.equip", { slot, itemId: id || null });
                    s = await g!.refresh();
                    paintRow();
                    if (id) {
                      await lo.demo(id, b);
                    }
                  } catch (e) {
                    g!.toast(errorMessage(e, "装备失败"));
                  }
                })();
              });
              return b;
            };
            list.append(pickBtn(""));
            for (const id of ids) {
              list.append(pickBtn(id));
            }
            row.append(list, nowText);
            eqBox.append(row);
            paintRow();
            continue;
          }

          const row = el("div", "pks-items__row");
          row.append(el("span", "", slotLabel));
          const sel = el("select");
          sel.setAttribute("aria-label", slotLabel);
          sel.append(new Option("跟随形态", ""));
          for (const id of ids) {
            sel.append(new Option(itemName(id), id, false, s.items?.equipped?.[slot] === id));
          }
          sel.addEventListener("change", () => {
            void (async () => {
              try {
                await g!.call("items.equip", { slot, itemId: sel.value || null });
                s = await g!.refresh();
              } catch (e) {
                g!.toast(errorMessage(e, "装备失败"));
              }
            })();
          });
          row.append(sel);
          eqBox.append(row);
        }
        info.append(eqBox);
      }
      box.append(art, info);
    }

    function paint() {
      wrap.replaceChildren();
      const detail = el("section", "pks-wr__detail");
      const grid = el("section", "pks-wr__grid");
      const shown = forms.filter((f) => !f.retired || f.owned);
      const ownedCount = shown.filter((f) => f.owned).length;
      const gh = el("header", "pkg-sec");
      gh.append(
        el("h3", "", "全部形态"),
        el("span", "pkg-sec__meta", `${ownedCount} / ${shown.length}`),
        el("small", "pkg-kicker", "COLLECTION"),
      );
      grid.append(gh);

      const tile = (f: StudyGameForm) => {
        const b = el("button", "pks-tile");
        b.type = "button";
        b.dataset.rarity = f.rarity;
        b.dataset.form = f.id;
        b.toggleAttribute("data-owned", Boolean(f.owned));
        b.toggleAttribute("data-equipped", Boolean(f.equipped));
        b.setAttribute("aria-pressed", String(f.id === pick));
        b.style.setProperty("--tone", SHOP_RARITY[f.rarity]?.tone || "#B9AEA4");
        b.style.setProperty("--fa", f.palette?.[0] || "#F7A8C8");
        const real = g!.cache.manifest?.[`form/${f.id}/portrait`] || g!.avatarArt?.(f.id);
        if (f.owned || real) {
          const im = el("img");
          im.alt = "";
          im.decoding = "async";
          im.src = g!.iconArt(f.id);
          if (g!.avatarArt?.(f.id)) {
            im.classList.add("is-avatar");
          }
          b.append(im);
        } else {
          b.append(el("span", "pks-tile__q", "？"));
        }
        b.append(
          el("small", "pks-tile__r", SHOP_RARITY[f.rarity]?.label || f.rarity),
          el(
            "span",
            "pks-tile__n",
            f.owned || deps.formStage?.has(f.id) || !f.retired ? f.name : "？？？",
          ),
        );
        if (f.equipped) {
          b.append(el("em", "pks-tile__on", "装备中"));
        }
        b.setAttribute("aria-label", f.owned ? f.name : `${f.name}，未获得：${f.howToGet || ""}`);
        b.addEventListener("click", () => {
          pick = f.id;
          local.wardrobePick = f.id;
          paint();
        });
        return b;
      };

      const cols = el("div", "pks-wr__cols");
      const colSpecs: ReadonlyArray<readonly [string, string, string]> = [
        ["transform", "变身", "TRANSFORM"],
        ["outfit", "时装", "OUTFIT"],
      ];
      for (const [look, zh, en] of colSpecs) {
        const mine = forms.filter((f) =>
          f.retired ? look === "outfit" && Boolean(f.owned) : (f.look || "transform") === look,
        );
        if (!mine.length) {
          continue;
        }
        const col = el("div", "pks-wr__col");
        col.dataset.look = look;
        const ch = el("header", "pks-wr__colhead");
        ch.append(
          el("small", "pkg-kicker", en),
          el("b", "", zh),
          el("span", "pkg-num", `${mine.filter((f) => f.owned).length} / ${mine.length}`),
        );
        const list = el("div", "pks-wr__list");
        for (const f of mine) {
          list.append(tile(f));
        }
        col.append(ch, list);
        cols.append(col);
      }
      grid.append(cols);

      const sets = el("div", "pks-sets");
      for (const [, setTitle, ids] of WARDROBE_SETS) {
        const have = ids.filter((id) => forms.find((f) => f.id === id)?.owned).length;
        const row = el("div", "pks-set");
        const bar = el("i", "pks-set__bar");
        bar.style.setProperty("--p", `${(have / ids.length) * 100}%`);
        row.append(el("b", "", setTitle), el("span", "pkg-num", `${have} / ${ids.length}`), bar);
        sets.append(row);
      }
      grid.append(sets);
      wrap.append(detail, grid);
      paintDetail(detail, forms.find((f) => f.id === pick) || forms[0]);
    }

    paint();
    return {
      unmount() {
        activeFormStage?.destroy?.();
        activeFormStage = null;
      },
    };
  }

  async function mountCodex(host: HTMLElement, ctx: StudyDeskViewContext = {}): Promise<void> {
    host.classList.add("pks-page", "pks-codex");
    pageHead(host, { kicker: "CODEX", title: "图鉴" });
    const g = deps.game;
    const local = ctx.local?.() || {};
    let tab = typeof local.codexTab === "string" ? local.codexTab : "monsters";
    let revision = 0;
    const tabs = el("div", "pkg-seg");
    const body = el("div", "pks-codex__body");
    host.append(tabs, body);

    function paint(summary: string, grid: HTMLElement): void {
      body.replaceChildren(el("p", "pks-codex__lede", summary), grid);
    }

    async function load() {
      const ticket = ++revision;
      body.replaceChildren(el("p", "pkb-empty", "翻开图鉴…"));
      const live = () => ticket === revision && host.isConnected;
      if (!g) {
        body.replaceChildren(el("p", "pkb-empty", "图鉴暂时打不开"));
        return;
      }
      if (tab === "monsters") {
        let caught: StudyMonsterRecord[] = [];
        let active: StudyMonsterRecord[] = [];
        try {
          [caught, active] = await Promise.all([
            g
              .call<{ monsters?: StudyMonsterRecord[] }>("monsters.list", { filter: "captured" })
              .then((r) => r.monsters || []),
            g
              .call<{ monsters?: StudyMonsterRecord[] }>("monsters.list", { filter: "active" })
              .then((r) => r.monsters || []),
          ]);
        } catch {
          // Empty codex fallback
        }
        if (!live()) {
          return;
        }
        const seen = new Set([...caught, ...active].map((m) => m.species));
        const got = new Set(caught.map((m) => m.species));
        const grid = el("div", "pks-dex");
        for (const [sp, name, region] of CODEX_SPECIES) {
          const c = el("article", "pks-dex__card");
          c.dataset.state = got.has(sp) ? "caught" : seen.has(sp) ? "seen" : "unknown";
          const pic = el("div", "pks-dex__art");
          const src = g.art(`monster/${sp}`);
          if (src) {
            const im = el("img");
            im.alt = "";
            im.decoding = "async";
            im.src = src;
            pic.append(im);
          }
          const n = caught.filter((m) => m.species === sp).length;
          c.append(
            pic,
            el("small", "pkg-kicker", region.toUpperCase()),
            el("b", "", seen.has(sp) ? name : "？？？"),
            el("em", "", got.has(sp) ? `收服 ${n}` : seen.has(sp) ? "遇见过" : "没遇见"),
          );
          grid.append(c);
        }
        paint(
          `收服 ${caught.length} 只 · 见过 ${seen.size} / ${CODEX_SPECIES.length} 种。每收服 10 只得 1 金印。`,
          grid,
        );
      } else if (tab === "forms") {
        const forms = await g.forms(true).catch(() => [] as StudyGameForm[]);
        if (!live()) {
          return;
        }
        const grid = el("div", "pks-dex is-forms");
        for (const f of forms) {
          const c = el("article", "pks-dex__card");
          c.dataset.state = f.awakened ? "caught" : f.owned ? "seen" : "unknown";
          c.style.setProperty("--tone", SHOP_RARITY[f.rarity]?.tone || "#B9AEA4");
          const pic = el("div", "pks-dex__art");
          const im = el("img");
          im.alt = "";
          im.decoding = "async";
          im.src = g.iconArt(f.id);
          if (g.avatarArt?.(f.id)) {
            im.classList.add("is-avatar");
          }
          pic.append(im);
          c.append(
            pic,
            el("small", "pkg-kicker", SHOP_RARITY[f.rarity]?.label || f.rarity),
            el("b", "", f.owned ? f.name : "？？？"),
            el(
              "em",
              "",
              f.awakened ? "已觉醒" : f.owned ? `Lv.${f.level?.lv || 1}` : f.howToGet || "",
            ),
          );
          grid.append(c);
        }
        paint(
          `${forms.filter((f) => f.owned).length} / ${forms.length} 个形态 · ${forms.filter((f) => f.awakened).length} 个觉醒`,
          grid,
        );
      } else {
        const s = await g.refresh().catch(() => null);
        if (!live()) {
          return;
        }
        const owned = new Set(s?.items?.owned || []);
        const cat = await g.call<ShopCatalogResponse>("shop.catalog").catch(() => null);
        if (!live()) {
          return;
        }
        for (const list of Object.values(cat?.shelves || {})) {
          learnNames(list);
        }
        const grid = el("div", "pks-dex is-items");
        const ids = [...owned];
        if (!ids.length) {
          grid.append(el("p", "pkb-empty", "还没有收藏品。商店每日货架和扭蛋会掉。"));
        }
        for (const id of ids) {
          const slot = id.split(":")[0];
          const c = el("article", "pks-dex__card");
          c.dataset.state = "caught";
          c.append(
            preview({ kind: slot, itemId: id }),
            el("small", "pkg-kicker", (SHOP_ITEM_KIND[slot] || ["ITEM"])[0]),
            el("b", "", itemName(id)),
            el("em", "", s?.items?.equipped?.[slot] === id ? "装备中" : ""),
          );
          grid.append(c);
        }
        paint(
          `收藏品 ${owned.size} 件（命中特效、粒子主题、大招过场、结算动画、书封、贴纸、称号）。`,
          grid,
        );
      }
    }

    const tabSpecs: ReadonlyArray<readonly [string, string]> = [
      ["monsters", "错题怪"],
      ["forms", "形态"],
      ["items", "收藏品"],
    ];
    for (const [id, label] of tabSpecs) {
      const b = el("button", "", label);
      b.type = "button";
      b.setAttribute("aria-selected", String(id === tab));
      b.addEventListener("click", () => {
        tab = id;
        local.codexTab = id;
        for (const x of tabs.querySelectorAll("button")) {
          x.setAttribute("aria-selected", String(x === b));
        }
        void load();
      });
      tabs.append(b);
    }

    if (g) {
      await Promise.all([
        g.manifest().catch(() => null),
        g.forms().catch(() => []),
        g.state().catch(() => null),
      ]);
    }
    if (!revision && host.isConnected) {
      await load();
    }
  }

  function registerGachaScene(): boolean {
    const engine = deps.fx;
    if (!engine?.registerScene || gachaSceneRegistered) {
      return false;
    }
    gachaSceneRegistered = true;
    engine.registerScene("gacha", async ({ THREE, addons, host, opts, settings }) => {
      const scene = new THREE.Scene();
      const camera = new THREE.PerspectiveCamera(30, 1, 0.1, 60);
      camera.position.set(0, 2.25, 8.2);
      camera.lookAt(0, 1.65, 0);
      const palette = (opts.palette as readonly string[] | undefined) || [
        "#F7A8C8",
        "#DB1F74",
        "#FFE36E",
      ];

      const bgc = doc().createElement("canvas");
      bgc.width = 16;
      bgc.height = 256;
      const bx = bgc.getContext("2d");
      if (bx) {
        const grad = bx.createLinearGradient(0, 0, 0, 256);
        grad.addColorStop(0, "#1A1220");
        grad.addColorStop(0.55, "#2A1A2C");
        grad.addColorStop(1, "#120C16");
        bx.fillStyle = grad;
        bx.fillRect(0, 0, 16, 256);
      }
      const bgTex = new THREE.CanvasTexture(bgc);
      bgTex.colorSpace = THREE.SRGBColorSpace;
      scene.background = bgTex;

      const envScene = new THREE.Scene();
      envScene.background = new THREE.Color("#0d0a10");
      const addLightBox = (
        w: number,
        h: number,
        x: number,
        y: number,
        z: number,
        ry: number,
        c: StudyThreeColorLike,
      ) => {
        const m = new THREE.Mesh(
          new THREE.PlaneGeometry(w, h),
          new THREE.MeshBasicMaterial({ color: c, side: THREE.DoubleSide }),
        );
        m.position.set(x, y, z);
        m.rotation.y = ry;
        m.lookAt(0, 0, 0);
        envScene.add(m);
      };
      addLightBox(6, 3, -6, 5, 4, 0, new THREE.Color(3.2, 3, 2.8));
      addLightBox(3, 6, 7, 2, -2, 0, new THREE.Color(0.8, 0.9, 1.4));
      addLightBox(10, 1.2, 0, 8, -3, 0, new THREE.Color(1.4, 1.3, 1.25));
      const pmrem = new THREE.PMREMGenerator(deps.fx?.renderer?.());
      const envRT = pmrem.fromScene(envScene, 0.035);
      scene.environment = envRT.texture;
      pmrem.dispose();

      const key = new THREE.SpotLight("#fff1e2", 160, 30, 0.55, 0.75, 1.6);
      key.position.set(-3.6, 7.2, 5.4);
      key.target.position.set(0, 1.2, 0);
      key.castShadow = true;
      key.shadow.mapSize.set(1024, 1024);
      key.shadow.bias = -0.0004;
      key.shadow.radius = 6;
      scene.add(key, key.target);

      const rim = new THREE.DirectionalLight("#9fb4ff", 1.6);
      rim.position.set(4, 3.5, -4);
      scene.add(rim);
      scene.add(new THREE.HemisphereLight("#3b2a3f", "#0a070c", 0.6));
      const glowLight = new THREE.PointLight("#ffffff", 0, 6, 1.6);
      glowLight.position.set(0, 0.6, 1.6);
      scene.add(glowLight);

      const floor = new THREE.Mesh(
        new THREE.PlaneGeometry(30, 30),
        new THREE.ShadowMaterial({ opacity: 0.45 }),
      );
      floor.rotation.x = -Math.PI / 2;
      floor.receiveShadow = true;
      scene.add(floor);

      const pool = new THREE.Mesh(
        new THREE.CircleGeometry(2.6, 64),
        new THREE.MeshBasicMaterial({
          color: "#3a2638",
          transparent: true,
          opacity: 0.55,
          depthWrite: false,
        }),
      );
      pool.rotation.x = -Math.PI / 2;
      pool.position.y = 0.002;
      scene.add(pool);

      const deep = new THREE.Color(palette[1]).lerp(new THREE.Color("#1a0b14"), 0.35);
      const lacquer = new THREE.MeshPhysicalMaterial({
        color: deep,
        roughness: 0.32,
        metalness: 0.05,
        clearcoat: 1,
        clearcoatRoughness: 0.12,
        envMapIntensity: 1.1,
      });
      const gold = new THREE.MeshStandardMaterial({
        color: "#d8b06a",
        metalness: 1,
        roughness: 0.28,
        envMapIntensity: 1.3,
      });
      const dark = new THREE.MeshStandardMaterial({
        color: "#140d12",
        roughness: 0.6,
        metalness: 0.2,
      });

      const RoundedBox = addons?.RoundedBoxGeometry;
      const bodyGeo = RoundedBox
        ? new RoundedBox(1.9, 1.7, 1.55, 5, 0.16)
        : new THREE.BoxGeometry(1.9, 1.7, 1.55);
      const machine = new THREE.Group();
      scene.add(machine);

      const bodyMesh = new THREE.Mesh(bodyGeo, lacquer);
      bodyMesh.position.y = 0.85;
      bodyMesh.castShadow = true;
      bodyMesh.receiveShadow = true;
      machine.add(bodyMesh);

      const plinth = new THREE.Mesh(
        RoundedBox
          ? new RoundedBox(2.1, 0.18, 1.75, 4, 0.06)
          : new THREE.BoxGeometry(2.1, 0.18, 1.75),
        dark,
      );
      plinth.position.y = 0.09;
      plinth.castShadow = true;
      plinth.receiveShadow = true;
      machine.add(plinth);

      const band = new THREE.Mesh(
        RoundedBox
          ? new RoundedBox(1.96, 0.06, 1.61, 3, 0.03)
          : new THREE.BoxGeometry(1.96, 0.06, 1.61),
        gold,
      );
      band.position.y = 1.62;
      machine.add(band);

      const plateC = doc().createElement("canvas");
      plateC.width = 512;
      plateC.height = 160;
      const px = plateC.getContext("2d");
      if (px) {
        px.fillStyle = "#1b1117";
        px.fillRect(0, 0, 512, 160);
        px.strokeStyle = "rgba(216,176,106,.75)";
        px.lineWidth = 2;
        px.strokeRect(10, 10, 492, 140);
        px.strokeStyle = "rgba(216,176,106,.3)";
        px.strokeRect(18, 18, 476, 124);
        px.fillStyle = "#f2e3c4";
        px.font = '900 56px "Songti SC","STSong","Noto Serif SC",serif';
        px.textAlign = "center";
        px.fillText(String(opts.title || "星星扭蛋"), 256, 92);
        px.fillStyle = "rgba(216,176,106,.85)";
        px.font = '600 18px "Avenir Next Condensed","DIN Condensed",sans-serif';
        px.fillText(
          String(opts.kicker || "STAR GACHA")
            .split("")
            .join(String.fromCharCode(8202)),
          256,
          128,
        );
      }
      const plateTex = new THREE.CanvasTexture(plateC);
      plateTex.colorSpace = THREE.SRGBColorSpace;
      plateTex.anisotropy = 4;
      const plate = new THREE.Mesh(
        new THREE.PlaneGeometry(1.25, 0.39),
        new THREE.MeshStandardMaterial({ map: plateTex, roughness: 0.45, metalness: 0.1 }),
      );
      plate.position.set(0, 1.28, 0.777);
      machine.add(plate);

      const knob = new THREE.Group();
      knob.position.set(-0.42, 0.62, 0.79);
      machine.add(knob);
      const knobDisk = new THREE.Mesh(new THREE.CylinderGeometry(0.27, 0.27, 0.1, 48), gold);
      knobDisk.rotation.x = Math.PI / 2;
      knobDisk.castShadow = true;
      knob.add(knobDisk);
      const knobBar = new THREE.Mesh(
        RoundedBox
          ? new RoundedBox(0.46, 0.1, 0.1, 2, 0.04)
          : new THREE.BoxGeometry(0.46, 0.1, 0.1),
        gold,
      );
      knobBar.position.z = 0.08;
      knob.add(knobBar);

      const chute = new THREE.Mesh(
        RoundedBox
          ? new RoundedBox(0.52, 0.42, 0.2, 3, 0.08)
          : new THREE.BoxGeometry(0.52, 0.42, 0.2),
        dark,
      );
      chute.position.set(0.42, 0.5, 0.72);
      machine.add(chute);
      const lip = new THREE.Mesh(new THREE.BoxGeometry(0.58, 0.04, 0.22), gold);
      lip.position.set(0.42, 0.29, 0.82);
      machine.add(lip);

      const collar = new THREE.Mesh(new THREE.CylinderGeometry(0.72, 0.78, 0.16, 64), gold);
      collar.position.y = 1.78;
      collar.castShadow = true;
      machine.add(collar);
      const glass = new THREE.MeshPhysicalMaterial({
        color: "#ffffff",
        roughness: 0.04,
        metalness: 0,
        transparent: true,
        opacity: 0.16,
        clearcoat: 1,
        clearcoatRoughness: 0.03,
        envMapIntensity: 2.2,
        depthWrite: false,
      });
      const dome = new THREE.Mesh(
        new THREE.SphereGeometry(0.98, 64, 48, 0, Math.PI * 2, 0, Math.PI * 0.8),
        glass,
      );
      dome.position.y = 2.62;
      dome.renderOrder = 2;
      machine.add(dome);
      const cap = new THREE.Mesh(new THREE.CylinderGeometry(0.16, 0.2, 0.12, 32), gold);
      cap.position.y = 3.62;
      machine.add(cap);

      const half = new THREE.SphereGeometry(0.17, 24, 12, 0, Math.PI * 2, 0, Math.PI / 2);
      const tones = ["#B4417F", "#5E7FC8", "#D49A2F", "#4E9A8E", "#8E6BD8", "#D8CFC5", palette[1]];
      const count = 30;
      const tops = new THREE.InstancedMesh(
        half,
        new THREE.MeshPhysicalMaterial({
          roughness: 0.25,
          clearcoat: 0.8,
          clearcoatRoughness: 0.2,
        }),
        count,
      );
      const bottoms = new THREE.InstancedMesh(
        half,
        new THREE.MeshPhysicalMaterial({ color: "#f3ece4", roughness: 0.3, clearcoat: 0.6 }),
        count,
      );
      tops.castShadow = true;
      bottoms.castShadow = true;
      machine.add(tops, bottoms);

      const rest: Array<{
        p: StudyThreeVector3Like;
        q: StudyThreeEulerLike;
        c: StudyThreeColorLike;
      }> = [];
      let seed = 7;
      const rng = () => {
        seed = (seed * 16807) % 2147483647;
        return seed / 2147483647;
      };
      for (let i = 0; i < count; i++) {
        const layer = Math.floor(i / 10);
        const angle = ((i % 10) / 10) * Math.PI * 2 + layer * 0.4;
        const radius = (0.62 - layer * 0.14) * (0.6 + rng() * 0.4);
        const entry = {
          p: new THREE.Vector3(
            Math.cos(angle) * radius,
            2 + layer * 0.27 + rng() * 0.06,
            Math.sin(angle) * radius,
          ),
          q: new THREE.Euler(rng() * 6, rng() * 6, rng() * 6),
          c: new THREE.Color(tones[i % tones.length]),
        };
        rest.push(entry);
        tops.setColorAt(i, entry.c);
      }
      const tmpM = new THREE.Matrix4();
      const tmpQ = new THREE.Quaternion();
      const flip = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(1, 0, 0), Math.PI);
      const one = new THREE.Vector3(1, 1, 1);

      function layoutPile(j = 0, t = 0) {
        for (let i = 0; i < count; i++) {
          const r = rest[i];
          const p = r.p.clone();
          if (j) {
            p.x += Math.sin(t * 31 + i) * 0.03 * j;
            p.y += Math.abs(Math.sin(t * 23 + i * 1.7)) * 0.05 * j;
          }
          tmpQ.setFromEuler(new THREE.Euler(r.q.x + j * Math.sin(t * 9 + i) * 0.6, r.q.y, r.q.z));
          tmpM.compose(p, tmpQ, one);
          tops.setMatrixAt(i, tmpM);
          tmpM.compose(p, tmpQ.clone().multiply(flip), one);
          bottoms.setMatrixAt(i, tmpM);
        }
        tops.instanceMatrix.needsUpdate = true;
        bottoms.instanceMatrix.needsUpdate = true;
      }
      layoutPile();
      tops.instanceColor.needsUpdate = true;

      const haloC = doc().createElement("canvas");
      haloC.width = 128;
      haloC.height = 128;
      const hx = haloC.getContext("2d");
      if (hx) {
        const hg = hx.createRadialGradient(64, 64, 0, 64, 64, 64);
        hg.addColorStop(0, "rgba(255,255,255,1)");
        hg.addColorStop(0.25, "rgba(255,255,255,.45)");
        hg.addColorStop(1, "rgba(255,255,255,0)");
        hx.fillStyle = hg;
        hx.fillRect(0, 0, 128, 128);
      }
      const haloTex = new THREE.CanvasTexture(haloC);
      const bloom = Math.max(0.25, settings.bloom ?? 1);

      interface TweenTask {
        t0: number;
        dur: number;
        fn: (k: number) => void;
        res: () => void;
      }
      const tasks: TweenTask[] = [];
      let jiggle = 0;
      let knobSpin = 0;
      let time = 0;
      const caps = new THREE.Group();
      scene.add(caps);

      const ease = {
        io: (k: number) => (k < 0.5 ? 4 * k * k * k : 1 - (-2 * k + 2) ** 3 / 2),
        out: (k: number) => 1 - (1 - k) ** 4,
      };

      function tween(dur: number, fn: (k: number) => void, delay = 0): Promise<void> {
        return new Promise((res) => {
          tasks.push({ t0: time + delay, dur, fn, res });
          deps.fx?.kick?.();
        });
      }

      interface CapsuleUserData {
        top: StudyThreeObject3DLike;
        halo: StudyThreeObject3DLike & { material: { opacity: number } };
        rarity: string;
        glow: number;
      }

      function makeCapsule(rarity: string) {
        const [c1, c2, glow] = GACHA_CAPSULE_TONES[rarity] || GACHA_CAPSULE_TONES.N;
        const grp = new THREE.Group();
        const topM = new THREE.MeshPhysicalMaterial({
          color: c1,
          roughness: 0.22,
          clearcoat: 1,
          clearcoatRoughness: 0.12,
          emissive: new THREE.Color(c1),
          emissiveIntensity: glow * 0.35,
        });
        const topMesh = new THREE.Mesh(half, topM);
        const botMesh = new THREE.Mesh(
          half,
          new THREE.MeshPhysicalMaterial({ color: c2, roughness: 0.3, clearcoat: 0.7 }),
        );
        botMesh.rotation.x = Math.PI;
        topMesh.castShadow = true;
        botMesh.castShadow = true;
        const seam = new THREE.Mesh(new THREE.TorusGeometry(0.17, 0.008, 8, 48), gold);
        seam.rotation.x = Math.PI / 2;
        const halo = new THREE.Sprite(
          new THREE.SpriteMaterial({
            map: haloTex,
            color: new THREE.Color(c1).lerp(new THREE.Color("#ffffff"), 0.3),
            transparent: true,
            blending: THREE.AdditiveBlending,
            depthWrite: false,
            opacity: 0,
          }),
        );
        halo.scale.setScalar(0.01);
        grp.add(topMesh, botMesh, seam, halo);
        grp.userData = { top: topMesh, halo, rarity, glow };
        grp.scale.setScalar(1.25);
        caps.add(grp);
        return grp;
      }

      async function dropOne(rarity: string, slot: number, total: number) {
        const grp = makeCapsule(rarity);
        const start = new THREE.Vector3(0.42, 0.5, 0.82);
        const cols = total > 1 ? 5 : 1;
        const row = Math.floor(slot / cols);
        const col = slot % cols;
        const end =
          total > 1
            ? new THREE.Vector3((col - 2) * 0.5, 0.22, 1.55 + row * 0.5)
            : new THREE.Vector3(0, 0.22, 1.7);
        grp.position.copy(start);
        await tween(0.62, (k) => {
          const x = start.x + (end.x - start.x) * ease.out(k);
          const z = start.z + (end.z - start.z) * ease.out(k);
          const fall =
            k < 0.45
              ? 1 - (k / 0.45) ** 2
              : k < 0.75
                ? 0.14 * Math.sin(((k - 0.45) / 0.3) * Math.PI)
                : 0.04 * Math.sin(((k - 0.75) / 0.25) * Math.PI);
          grp.position.set(x, end.y + Math.max(0, fall) * (start.y - end.y + 0.1), z);
          grp.rotation.x = -k * 7;
          grp.rotation.z = k * 2;
        });
        try {
          deps.fx?.sfx?.("coin");
        } catch {
          // Ignore sfx error
        }
        return grp;
      }

      async function glowUp(grp: StudyThreeObject3DLike, i = 0) {
        const data = grp.userData as unknown as CapsuleUserData;
        if (!data.glow) {
          return;
        }
        const tone = GACHA_CAPSULE_TONES[data.rarity] || GACHA_CAPSULE_TONES.N;
        const c = new THREE.Color(tone[0]);
        await tween(
          0.5,
          (k) => {
            data.halo.material.opacity = k * (0.5 + data.glow * 0.5) * bloom;
            data.halo.scale.setScalar(0.6 + k * (0.6 + data.glow * 1.4));
            if (data.rarity === "SSR" || data.rarity === "SR") {
              glowLight.color.copy(c);
              glowLight.intensity = Math.max(glowLight.intensity, k * data.glow * 9);
              glowLight.position.copy(grp.position).add(new THREE.Vector3(0, 0.5, 0.4));
            }
          },
          i * 0.05,
        );
      }

      async function openOne(grp: StudyThreeObject3DLike) {
        const data = grp.userData as unknown as CapsuleUserData;
        const y0 = data.top.position.y;
        await tween(0.42, (k) => {
          const e = ease.out(k);
          data.top.position.y = y0 + e * 0.42;
          data.top.rotation.x = -e * 1.1;
          data.top.position.z = -e * 0.1;
          data.halo.material.opacity =
            Math.min(1, data.halo.material.opacity + k * 0.3) * (1 - k * 0.6);
          data.halo.scale.setScalar(data.halo.scale.x + k * 0.05 * (1 + data.glow));
        });
      }

      const inst: GachaSceneInstance = {
        opaque: false,
        animating: () => tasks.length > 0,
        resize(w: number, h: number) {
          camera.aspect = w / h;
          camera.fov = w / h < 1.1 ? 40 : 30;
          camera.updateProjectionMatrix();
        },
        update(dt: number) {
          time += dt;
          for (let i = tasks.length - 1; i >= 0; i--) {
            const t = tasks[i];
            if (time < t.t0) {
              continue;
            }
            const k = Math.min(1, (time - t.t0) / t.dur);
            t.fn(k);
            if (k >= 1) {
              tasks.splice(i, 1);
              t.res();
            }
          }
          if (jiggle > 0) {
            layoutPile(jiggle, time);
          }
          knob.rotation.z = -knobSpin;
        },
        render(r: StudyThreeRendererLike) {
          const prev = {
            tm: r.toneMapping,
            cs: r.outputColorSpace,
            sh: r.shadowMap.enabled,
            exp: r.toneMappingExposure,
          };
          r.toneMapping = THREE.ACESFilmicToneMapping;
          r.toneMappingExposure = 1.05;
          r.outputColorSpace = THREE.SRGBColorSpace;
          r.shadowMap.enabled = true;
          r.shadowMap.type = THREE.PCFSoftShadowMap;
          r.render(scene, camera);
          r.toneMapping = prev.tm;
          r.outputColorSpace = prev.cs;
          r.shadowMap.enabled = prev.sh;
          r.toneMappingExposure = prev.exp;
        },
        async pull(results: GachaResultItem[]) {
          for (const child of caps.children.slice()) {
            caps.remove(child);
          }
          glowLight.intensity = 0;
          try {
            deps.fx?.sfx?.("whoosh");
          } catch {
            // Ignore sfx error
          }
          await tween(0.95, (k) => {
            knobSpin = ease.io(k) * Math.PI * 2;
            jiggle = Math.sin(k * Math.PI);
          });
          jiggle = 0;
          layoutPile();
          const total = results.length;
          const made: Array<Promise<StudyThreeObject3DLike>> = [];
          for (let i = 0; i < total; i++) {
            made.push(dropOne(results[i].rarity, i, total));
            await tween(total > 1 ? 0.16 : 0.01, () => {});
          }
          const caps2 = await Promise.all(made);
          await Promise.all(caps2.map((grp, i) => glowUp(grp, i)));
          await tween(0.35, () => {});
          return {
            open: async () => {
              await Promise.all(
                caps2.map((grp, i) => tween(0.01, () => {}, i * 0.06).then(() => openOne(grp))),
              );
            },
          };
        },
        dispose() {
          envRT.dispose();
          bgTex.dispose?.();
          plateTex.dispose?.();
          haloTex.dispose?.();
          scene.traverse((o) => {
            o.geometry?.dispose?.();
            const m = o.material;
            const list = Array.isArray(m) ? m : m ? [m] : [];
            for (const x of list) {
              x.dispose?.();
            }
          });
        },
      };
      inst.resize(host.clientWidth || 800, host.clientHeight || 600);
      return inst;
    });
    return true;
  }

  async function mountGacha(
    host: HTMLElement,
    ctx: StudyDeskViewContext = {},
  ): Promise<StudyViewRuntime | void> {
    host.classList.add("pks-page", "pks-gacha");
    pageHead(host, { kicker: "GACHA", title: "扭蛋" });
    const g = deps.game;
    const local = ctx.local?.() || {};
    const wrap = el("div", "pks-ga");
    host.append(wrap);
    const stage = el("div", "pks-ga__stage");
    const alcove = el("div", "pks-ga__alcove");
    stage.append(alcove);
    const panel = el("aside", "pks-ga__panel");
    wrap.append(stage, panel);
    if (!g) {
      panel.append(el("p", "pkb-empty", "扭蛋机暂时打不开"));
      return;
    }

    let banners: GachaBanner[] = [];
    let s: StudyGameState;
    let handle: StudyGameSceneHandle<GachaSceneInstance> | null = null;
    let busy = false;
    let bannerId = typeof local.gachaBanner === "string" ? local.gachaBanner : "star";

    try {
      const [bs, st] = await Promise.all([
        g.call<GachaBanner[]>("gacha.banners"),
        g.refresh(),
        g.forms(),
        g.manifest(),
      ]);
      banners = bs;
      s = st;
    } catch (e) {
      panel.append(el("p", "pkb-empty", errorMessage(e, "扭蛋池加载失败")));
      return;
    }
    for (const b of banners) {
      for (const list of Object.values(b.pools || {})) {
        learnNames(list);
      }
    }
    void g
      .call<ShopCatalogResponse>("shop.catalog")
      .then((c) => {
        for (const list of Object.values(c?.shelves || {})) {
          learnNames(list);
        }
      })
      .catch(() => {});

    if (!host.isConnected) {
      return;
    }

    function flatMachine(box: HTMLElement, b?: GachaBanner) {
      box.querySelector(".pks-ga__flat")?.remove();
      const f = el("div", "pks-ga__flat");
      const capsules: ReadonlyArray<readonly [number, number, string]> = [
        [96, 120, "#B4417F"],
        [130, 128, "#5E7FC8"],
        [112, 140, "#D49A2F"],
        [146, 108, "#4E9A8E"],
        [84, 104, "#8E6BD8"],
        [120, 104, "#D8CFC5"],
      ];
      const capMarkup = capsules
        .map(
          ([x, y, c]) =>
            `<circle cx="${x}" cy="${y}" r="13" fill="${c}"/><path d="M${x - 13} ${y}a13 13 0 0 0 26 0z" fill="#f3ece4"/>`,
        )
        .join("");
      f.innerHTML = `<svg viewBox="0 0 240 320" aria-hidden="true"><defs><radialGradient id="pks-dome" cx="40%" cy="35%"><stop offset="0" stop-color="#fff" stop-opacity=".5"/><stop offset="1" stop-color="#fff" stop-opacity=".06"/></radialGradient></defs><ellipse cx="120" cy="306" rx="96" ry="10" fill="#000" opacity=".35"/><rect x="34" y="170" width="172" height="130" rx="16" fill="#5a1838"/><rect x="34" y="170" width="172" height="130" rx="16" fill="none" stroke="#d8b06a" stroke-opacity=".6"/><rect x="64" y="190" width="112" height="34" rx="3" fill="#1b1117" stroke="#d8b06a" stroke-opacity=".7"/><text x="120" y="213" text-anchor="middle" font-family="Songti SC,serif" font-weight="900" font-size="16" fill="#f2e3c4">${b?.name || "扭蛋"}</text><circle cx="88" cy="256" r="18" fill="#d8b06a"/><rect x="74" y="252" width="28" height="8" rx="3" fill="#b88d48"/><rect x="134" y="242" width="40" height="32" rx="6" fill="#140d12"/><rect x="60" y="160" width="120" height="14" rx="5" fill="#d8b06a"/><circle cx="120" cy="96" r="72" fill="url(#pks-dome)" stroke="#fff" stroke-opacity=".35"/>${capMarkup}</svg>`;
      box.append(f);
    }

    async function openMachine() {
      registerGachaScene();
      const b = banners.find((x) => x.id === bannerId) || banners[0];
      const form = g!.equippedForm();
      alcove.dataset.mode = "loading";
      try {
        handle?.close?.();
        handle = deps.fx?.scene
          ? await deps.fx.scene<GachaSceneInstance>("gacha", {
              host: alcove,
              palette: bannerId === "seal" ? ["#E2C07A", "#5a3a12", "#FFF4DC"] : form?.palette,
              title: b?.name || "扭蛋",
              kicker: bannerId === "seal" ? "SEAL GACHA" : "STAR GACHA",
            })
          : null;
      } catch {
        handle = null;
      }
      alcove.dataset.mode = handle ? "3d" : "flat";
      if (!handle) {
        flatMachine(alcove, b);
      }
    }

    let dismissResults: (() => void) | undefined;
    function showResults(results: GachaResultItem[]): Promise<void> {
      return new Promise((resolve) => {
        const sheet = el("div", "pks-results");
        sheet.setAttribute("role", "dialog");
        sheet.setAttribute("aria-label", "扭蛋结果");
        const grid = el("div", `pks-results__grid${results.length > 1 ? " is-ten" : ""}`);
        if (results.length > 1) {
          grid.tabIndex = 0;
          grid.setAttribute("role", "group");
          grid.setAttribute("aria-label", "扭蛋奖励明细");
        }
        results.forEach((x, i) => {
          const card = el("article", "pks-card");
          card.dataset.rarity = x.rarity;
          card.style.setProperty("--tone", SHOP_RARITY[x.rarity]?.tone || "#B9AEA4");
          card.style.setProperty("--i", String(i));
          const f = x.kind === "form" ? g!.formOf(x.itemId) : null;
          const face = el("div", "pks-card__face");
          const displayName = f?.name || x.name || itemName(x.itemId);
          face.append(
            preview({
              kind:
                x.kind === "form"
                  ? "form"
                  : x.kind === "shards"
                    ? "shards"
                    : (x.itemId || "").split(":")[0],
              itemId: x.itemId,
              name: displayName,
            }),
            el("small", "pks-card__r", SHOP_RARITY[x.rarity]?.label || x.rarity),
            el("b", "pks-card__n", displayName),
            el(
              "em",
              "pks-card__d",
              x.kind === "shards"
                ? `碎片 +${x.shards ?? 0}`
                : x.dup
                  ? `重复 · 碎片 +${x.shards ?? 0}`
                  : x.kind === "form"
                    ? "新形态"
                    : "NEW",
            ),
          );
          card.append(face);
          grid.append(card);
        });

        const close = el("button", "pkg-btn pks-results__ok", "收下");
        close.type = "button";
        let closed = false;
        const done = () => {
          if (closed) {
            return;
          }
          closed = true;
          sheet.classList.add("is-out");
          schedule(() => {
            dismissResults = undefined;
            sheet.remove();
            resolve();
          }, 260);
        };
        dismissResults = done;
        close.addEventListener("click", done);
        sheet.addEventListener("keydown", (e) => {
          if (e.key === "Escape") {
            e.preventDefault();
            done();
          }
        });
        sheet.append(
          el("small", "pkg-kicker", results.length > 1 ? "RESULTS · ×10" : "RESULT"),
          grid,
          close,
        );
        wrap.append(sheet);
        schedule(() => close.focus(), 60);
      });
    }

    async function pull(n: number) {
      if (busy) {
        return;
      }
      busy = true;
      panel.classList.add("is-busy");
      let r: GachaPullResponse;
      try {
        r = await g!.call<GachaPullResponse>("gacha.pull", { banner: bannerId, count: n });
      } catch (e) {
        busy = false;
        panel.classList.remove("is-busy");
        const msg = errorMessage(e, "没扭成");
        g!.toast(msg);
        const why = panel.querySelector(".pks-why") || el("p", "pks-why");
        why.textContent = g!.plain?.(msg) ?? msg;
        panel.append(why);
        return;
      }
      learnNames(r.results);
      const { shown, other } = splitGachaAwards(r.awards);
      try {
        if (handle?.instance?.pull) {
          const seq = await handle.instance.pull(r.results);
          await seq.open();
        }
        const best = getHighestRarityResult(r.results);
        if (best) {
          try {
            deps.fx?.sfx?.("open", { rarity: best.rarity });
          } catch {
            // Ignore sfx error
          }
        }
        const ssr = r.results.find((x) => x.rarity === "SSR" && x.kind === "form" && !x.dup);
        if (ssr) {
          const f = g!.formOf(ssr.itemId);
          await deps.fx?.cinematic?.(f?.ult || "curtain", {
            text: f?.name || "传说",
            sub: "SSR · 新形态",
            kicker: "SSR",
            art: g!.ultArt(ssr.itemId) || g!.portrait(ssr.itemId),
            palette: f?.palette,
            particle: f?.particle,
            form: g!.fxForm(f),
          });
        }
        await showResults(r.results);
      } catch {
        await showResults(r.results);
      }
      const shownIds = shown.map((a) => a.id).filter((id): id is string => Boolean(id));
      g!.markSeen(shownIds);
      await g!.call("awards.ack", { ids: shownIds }).catch(() => {});
      if (other.length) {
        await g!.play(other);
      }
      [banners, s] = await Promise.all([g!.call<GachaBanner[]>("gacha.banners"), g!.refresh()]);
      busy = false;
      panel.classList.remove("is-busy");
      paintPanel();
      if (wrap.isConnected && doc().activeElement === doc().body) {
        panel
          .querySelector<HTMLButtonElement>(n === 10 ? ".pks-pull.is-ten" : ".pks-pull")
          ?.focus();
      }
    }

    function paintPanel() {
      panel.replaceChildren();
      const b = banners.find((x) => x.id === bannerId) || banners[0];
      if (!b) {
        return;
      }
      panel.append(
        el("small", "pkg-kicker", b.id === "seal" ? "SEAL GACHA" : "STAR GACHA"),
        el("h3", "pks-ga__name", b.name),
      );
      const rates = el("div", "pks-rates");
      rates.append(el("small", "pkg-kicker", "RATES"));
      for (const [r, p] of Object.entries(b.rates || {})) {
        const row = el("div", "pks-rate");
        row.dataset.r = r;
        row.style.setProperty("--tone", SHOP_RARITY[r]?.tone || "#B9AEA4");
        row.append(
          el("b", "", SHOP_RARITY[r]?.label || r),
          el("span", "", formatGachaRateText(r, b)),
          el("em", "pkg-num", `${(p * 100).toFixed(p < 0.1 ? 1 : 0)}%`),
        );
        rates.append(row);
      }
      if (b.firstTenForm) {
        rates.append(el("p", "pks-note is-gift", "这个池子的第一次十连，必出 1 个 SR 形态。"));
      }
      if (b.effectiveSSR) {
        rates.append(
          el(
            "p",
            "pks-note",
            `含保底，SSR 综合约 ${(b.effectiveSSR * 100).toFixed(1)}%（平均 ${Math.round(1 / b.effectiveSSR)} 抽一个）。`,
          ),
        );
      }
      panel.append(rates);

      const pity = el("div", "pks-pity");
      pity.append(el("small", "pkg-kicker", "PITY"));
      const meter = (label: string, cur: number, max?: number) => {
        if (!max) {
          return;
        }
        const m = el("div", "pks-meter");
        const bar = el("i", "pks-meter__bar");
        bar.style.setProperty("--p", `${Math.min(100, (cur / max) * 100)}%`);
        m.append(el("span", "", label), el("em", "pkg-num", `${cur} / ${max}`), bar);
        pity.append(m);
      };
      meter(`${b.pity?.sr || 10} 抽内必出 SR 以上`, b.pity?.count?.sr || 0, b.pity?.sr);
      meter(`${b.pity?.ssr ?? 0} 抽内必出 SSR`, b.pity?.count?.ssr || 0, b.pity?.ssr);
      if (b.pity?.softStart) {
        pity.append(
          el(
            "p",
            "pks-note",
            `第 ${b.pity.softStart} 抽起每抽 SSR 概率再 +5%。保底计数各池分开，一直保存。重复的变成碎片（R 5 / SR 15 / SSR 40）。`,
          ),
        );
      } else {
        pity.append(el("p", "pks-note", "保底计数一直保存。重复的变成碎片。"));
      }
      panel.append(pity);

      const act = el("div", "pks-ga__act");
      const addPullBtn = (count: number, cost: ShopPriceSpec, extra?: string) => {
        const x = el("button", `pks-pull${count === 10 ? " is-ten" : ""}`);
        x.type = "button";
        x.append(el("b", "", count === 10 ? "十连" : "单抽"), price(cost));
        if (extra) {
          x.append(el("em", "pks-pull__tag", extra));
        }
        x.addEventListener("click", () => {
          void pull(count);
        });
        act.append(x);
      };
      addPullBtn(1, b.cost.single);
      if (b.cost.ten) {
        addPullBtn(10, b.cost.ten, b.cost.firstTen ? "首次十连半价" : "");
      }
      panel.append(act);
      panel.append(
        el(
          "p",
          "pks-note pks-ga__wallet",
          `持有 ${formatShopNumber(s.wallet?.stars)} 星 · ${formatShopNumber(s.wallet?.seals)} 金印`,
        ),
      );
    }

    const tabs = el("div", "pkg-seg pks-ga__tabs");
    stage.append(tabs);
    for (const b of banners) {
      const t = el("button", "", b.name);
      t.type = "button";
      t.setAttribute("aria-selected", String(b.id === bannerId));
      t.addEventListener("click", () => {
        if (busy || bannerId === b.id) {
          return;
        }
        bannerId = b.id;
        local.gachaBanner = b.id;
        for (const x of tabs.querySelectorAll("button")) {
          x.setAttribute("aria-selected", String(x === t));
        }
        void openMachine();
        paintPanel();
      });
      tabs.append(t);
    }

    paintPanel();
    await openMachine();
    return {
      keydown(event) {
        // The desk handles Escape in capture, before the sheet can see it.
        if (event.key === "Escape" && dismissResults) {
          event.preventDefault();
          dismissResults();
        }
      },
      unmount() {
        dismissResults = undefined;
        handle?.close?.();
      },
    };
  }

  function register(): boolean {
    const d = deps.desk;
    if (!d?.registerView) {
      return false;
    }
    d.registerView("gameshop", {
      title: "商店",
      wide: true,
      mount: (h) => mountShop(h),
    });
    d.registerView("gamegacha", {
      title: "扭蛋",
      wide: true,
      mount: (h, c) => mountGacha(h, c),
    });
    d.registerView("gamewardrobe", {
      title: "衣橱",
      wide: true,
      mount: (h, c) => mountWardrobe(h, c),
    });
    d.registerView("gamecodex", {
      title: "图鉴",
      wide: true,
      mount: (h, c) => mountCodex(h, c),
    });
    registerGachaScene();
    return true;
  }

  return {
    RARITY: SHOP_RARITY,
    preview,
    price,
    mountShop,
    mountWardrobe,
    mountCodex,
    mountGacha,
    registerGachaScene,
    register,
  };
}
