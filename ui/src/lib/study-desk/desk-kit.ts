/**
 * Native Study Desk shared UI primitives (migrated from `laolao-desk-kit.js`).
 *
 * Provides SVG star sprite injection, mastery star indicators, stamps, margin
 * notes, highlight spans, taped cards, stickers, segmented controls, reference
 * chips/cards, and undoable receipts without registering `window.__*` globals.
 */
import type { DeskRefCardData, DeskStarCounts, StudyDeskKitApi } from "./types.ts";

const SVG_NS = "http://www.w3.org/2000/svg";
const STAR_PATH =
  "M12 2.8l2.75 5.7 6.15.75-4.55 4.25 1.2 6.15L12 16.6l-5.55 3.05 1.2-6.15L3.1 9.25l6.15-.75z";

export const STATE_STAR: Readonly<Record<string, string>> = Object.freeze({
  none: "",
  learned: "half",
  weak: "half",
  lit: "full",
  mastered: "gold",
});

export const STATE_LABEL: Readonly<Record<string, string>> = Object.freeze({
  none: "没学",
  learned: "学过",
  weak: "待复测",
  lit: "做对过",
  mastered: "独立掌握",
});

export const KIND_LABEL: Readonly<Record<string, string>> = Object.freeze({
  point: "考点",
  attempt: "作答",
  wrong: "错题",
  note: "笔记",
  word: "生词",
  page: "书页",
  mat: "讲义",
  plan: "计划",
  lesson: "一节课",
  set: "一组题",
});

export function parseRef(ref: unknown): { kind: string; id: string } | null {
  const match = /^([a-z]+):(.+)$/.exec(String(ref ?? ""));
  return match ? { kind: match[1], id: match[2] } : null;
}

export interface DeskKitOptions {
  document?: Document;
  matchMedia?: (query: string) => MediaQueryList;
}

export function createDeskKit(options: DeskKitOptions = {}): StudyDeskKitApi {
  const doc = options.document ?? document;
  const mm =
    options.matchMedia ??
    (typeof window !== "undefined" && typeof window.matchMedia === "function"
      ? window.matchMedia.bind(window)
      : undefined);
  const media = mm?.("(prefers-reduced-motion: reduce)");

  function ensureSprite(): void {
    if (doc.getElementById("pk-sprite")) {
      return;
    }
    const holder = doc.createElementNS(SVG_NS, "svg");
    holder.id = "pk-sprite";
    holder.setAttribute("aria-hidden", "true");
    holder.setAttribute("width", "0");
    holder.setAttribute("height", "0");
    holder.style.cssText = "position:absolute;width:0;height:0;overflow:hidden";
    holder.innerHTML =
      '<defs><linearGradient id="pk-half"><stop offset="50%" stop-color="#E5488F"/><stop offset="50%" stop-color="transparent"/></linearGradient>' +
      '<linearGradient id="pk-gold" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#F6E3A1"/><stop offset=".45" stop-color="#E2B95A"/><stop offset=".55" stop-color="#F8E7B0"/><stop offset="1" stop-color="#C39236"/></linearGradient>' +
      `<symbol id="pk-star" viewBox="0 0 24 24"><path fill="var(--sf)" d="${STAR_PATH}"/><path fill="none" stroke="var(--ss)" stroke-width="1.6" stroke-linejoin="round" d="${STAR_PATH}"/></symbol></defs>`;
    (doc.body ?? doc.documentElement)?.append(holder);
  }

  function el<K extends keyof HTMLElementTagNameMap>(
    tag: K,
    cls?: string,
    text?: string | number,
  ): HTMLElementTagNameMap[K] {
    const node = doc.createElement(tag);
    if (cls) {
      node.className = cls;
    }
    if (text !== undefined) {
      node.textContent = String(text);
    }
    return node;
  }

  function animate<T extends Element>(node: T, on: boolean): T {
    if (on && !media?.matches) {
      node.classList.add("pk-anim");
      node.addEventListener("animationend", () => node.classList.remove("pk-anim"), { once: true });
    }
    return node;
  }

  function star(state = "", config: { label?: string; animateIn?: boolean } = {}): SVGSVGElement {
    ensureSprite();
    const mapped = STATE_STAR[state] ?? state;
    const node = doc.createElementNS(SVG_NS, "svg");
    node.setAttribute("class", "pk-star");
    node.setAttribute("viewBox", "0 0 24 24");
    if (mapped) {
      node.dataset.s = mapped;
    }
    if (config.label) {
      node.setAttribute("role", "img");
      node.setAttribute("aria-label", config.label);
    } else {
      node.setAttribute("aria-hidden", "true");
    }
    const use = doc.createElementNS(SVG_NS, "use");
    use.setAttribute("href", "#pk-star");
    node.append(use);
    return animate(node, Boolean(config.animateIn));
  }

  function stars(
    spec: readonly string[] | DeskStarCounts,
    config: { label?: string } = {},
  ): HTMLSpanElement {
    const row = el("span", "pk-stars");
    const list: string[] = Array.isArray(spec)
      ? [...spec]
      : [
          ...Array<string>((spec as DeskStarCounts).gold ?? 0).fill("gold"),
          ...Array<string>((spec as DeskStarCounts).full ?? 0).fill("full"),
          ...Array<string>((spec as DeskStarCounts).half ?? 0).fill("half"),
        ];
    const total = Array.isArray(spec)
      ? list.length
      : Math.max((spec as DeskStarCounts).total ?? 0, list.length);
    for (let i = 0; i < total; i++) {
      row.append(star(list[i] ?? ""));
    }
    if (config.label) {
      row.setAttribute("role", "img");
      row.setAttribute("aria-label", config.label);
    }
    return row;
  }

  function stamp(
    text: string,
    config: { tone?: string; size?: string; animateIn?: boolean } = {},
  ): HTMLSpanElement {
    const tone = config.tone ?? "pink";
    const node = el("span", "pk-stamp", text);
    if (tone !== "pink") {
      node.dataset.tone = tone;
    }
    if (config.size) {
      node.dataset.size = config.size;
    }
    return animate(node, Boolean(config.animateIn));
  }

  function note(text: string, config: { by?: string } = {}): HTMLDivElement {
    const by = config.by === undefined ? "碧琪写在页边" : config.by;
    const node = el("div", "pk-note");
    if (by) {
      node.append(el("small", "", by));
    }
    const body = doc.createTextNode(text);
    if (/[^\s\p{Default_Ignorable_Code_Point}]/u.test(body.data)) {
      node.setAttribute("role", "note");
    }
    node.append(body);
    return node;
  }

  function highlight(text: string, config: { animateIn?: boolean } = {}): HTMLSpanElement {
    return animate(el("span", "pk-hl", text), Boolean(config.animateIn));
  }

  function taped<T extends HTMLElement>(
    node: T,
    config: { animateIn?: boolean; one?: boolean } = {},
  ): T {
    node.classList.add("pk-taped");
    if (config.one) {
      node.dataset.tape = "one";
    }
    return animate(node, Boolean(config.animateIn));
  }

  function sticker(
    src: string,
    config: {
      width?: number;
      alt?: string;
      src2x?: string;
      raw?: boolean;
      animateIn?: boolean;
    } = {},
  ): HTMLImageElement {
    const img = el("img", "pk-sticker");
    img.src = src;
    if (config.src2x) {
      img.srcset = `${src} 1x, ${config.src2x} 2x`;
    }
    img.width = config.width ?? 120;
    img.alt = config.alt ?? "";
    img.decoding = "async";
    img.loading = "lazy";
    if (!config.alt) {
      img.setAttribute("aria-hidden", "true");
    }
    if (config.raw) {
      img.dataset.raw = "";
    }
    return animate(img, Boolean(config.animateIn));
  }

  function button(
    label: string,
    action?: ((event: MouseEvent) => void) | null,
    config: { kind?: string; size?: string; withStar?: boolean } = {},
  ): HTMLButtonElement {
    const kind = config.kind ?? "ink";
    const node = el("button", kind === "link" ? "pk-link" : "pk-btn", label);
    node.type = "button";
    if (kind !== "link") {
      node.dataset.kind = kind;
    }
    if (config.size) {
      node.dataset.size = config.size;
    }
    if (config.withStar) {
      node.append(star("full"));
    }
    if (action) {
      node.addEventListener("click", action);
    }
    return node;
  }

  function segmented(
    items: readonly (readonly [string, string])[],
    value: string,
    onChange?: (id: string) => void,
    config: { label?: string } = {},
  ): HTMLDivElement {
    const group = el("div", "pk-seg");
    group.setAttribute("role", "group");
    if (config.label) {
      group.setAttribute("aria-label", config.label);
    }
    for (const [id, text] of items) {
      const btn = el("button", "", text);
      btn.type = "button";
      btn.setAttribute("aria-pressed", String(id === value));
      btn.addEventListener("click", () => {
        group.querySelectorAll("button").forEach((n) => {
          n.setAttribute("aria-pressed", String(n === btn));
        });
        onChange?.(id);
      });
      group.append(btn);
    }
    return group;
  }

  function refChip(card: DeskRefCardData, config: { onOpen?: () => void } = {}): HTMLElement {
    const node = el(config.onOpen ? "button" : "span", "pk-ref");
    if (config.onOpen && node instanceof HTMLButtonElement) {
      node.type = "button";
      node.addEventListener("click", config.onOpen);
    }
    const kindText = (card.kind && KIND_LABEL[card.kind]) || "条目";
    node.append(el("span", "pk-kind", kindText), el("b", "", card.title ?? "条目"));
    if (card.state) {
      node.append(star(card.state, { label: STATE_LABEL[card.state] }));
    }
    node.title = card.subtitle ?? card.title ?? "";
    return node;
  }

  function refCard(
    card: DeskRefCardData,
    config: { onOpen?: () => void; action?: string } = {},
  ): HTMLDivElement {
    const node = el("div", "pk-card");
    const text = el("div");
    const kindText = (card.kind && KIND_LABEL[card.kind]) || "条目";
    text.append(
      el("small", "", [kindText, card.subtitle].filter(Boolean).join(" · ")),
      el("b", "", card.title ?? ""),
    );
    node.append(text);
    if (config.onOpen) {
      node.append(button(config.action ?? "翻到这页 →", config.onOpen, { kind: "link" }));
    }
    return node;
  }

  function receipt(
    text: string,
    config: { onUndo?: () => Promise<void> | void; label?: string } = {},
  ): HTMLDivElement {
    const node = el("div", "pk-receipt");
    node.setAttribute("role", "status");
    node.append(stamp(config.label ?? "收", { size: "sm" }), el("span", "", text));
    if (config.onUndo) {
      const onUndo = config.onUndo;
      const undo = button(
        "撤销",
        () => {
          undo.disabled = true;
          Promise.resolve(onUndo())
            .then(() => {
              node.dataset.undone = "";
              undo.remove();
            })
            .catch((error: unknown) => {
              undo.disabled = false;
              undo.title = error instanceof Error && error.message ? error.message : "撤销失败";
            });
        },
        { kind: "link" },
      );
      node.append(undo);
    }
    return node;
  }

  return {
    el,
    star,
    stars,
    stamp,
    note,
    highlight,
    taped,
    sticker,
    button,
    segmented,
    refChip,
    refCard,
    receipt,
    parseRef,
    STATE_STAR,
    STATE_LABEL,
    KIND_LABEL,
    get reduced(): boolean {
      return Boolean(media?.matches);
    },
  };
}
