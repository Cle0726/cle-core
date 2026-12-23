/**
 * Native Study Desk chat-side integration controller
 * (migrated from `laolao-desk-chat.js`).
 *
 * Handles tonight summary strip, hover-to-collect receipts & stamps,
 * `learning_desk` inline cards/plans/receipts, `[[DESK_REF_V1 ...]]` bubble
 * reference chips, and origin citation reveal — strictly event-driven with
 * ZERO `MutationObserver` and ZERO `window.__*` globals.
 */
import type {
  DeskConversationController,
  DeskChatSlotElement,
  DeskInlineCardRef,
} from "./conversation.ts";
import type { StudyDeskHostBridge, StudyDeskKitApi } from "./types.ts";

export const DESK_CARD_KINDS: ReadonlySet<string> = new Set([
  "desk_card",
  "desk_receipt",
  "desk_plan",
]);

export const DESK_REF_MARKER = /\[\[DESK_REF_V1((?:\s+[a-z]+:[^\s\]]{1,200}){1,8})\s*\]\]/g;

export const DESK_COLLECT_TARGETS = [
  ["note", "笔记"],
  ["word", "生词本"],
  ["wrong", "错题"],
  ["plan", "明天计划"],
] as const;

export const DESK_TARGET_SHORT_LABELS: Readonly<Record<string, string>> = Object.freeze({
  note: "笔记",
  word: "生词",
  wrong: "错题",
  plan: "计划",
});

const CONNECTING_PATTERN =
  /invalid handshake|first request must be connect|gateway socket unavailable|正在连接/i;

export function extractDeskRefsFromText(text: unknown): string[] {
  const refs = new Set<string>();
  for (const match of String(text ?? "").matchAll(DESK_REF_MARKER)) {
    for (const part of match[1].trim().split(/\s+/)) {
      if (refs.size < 8) {
        refs.add(part);
      }
    }
  }
  return [...refs];
}

export function formatDeskHourMinute(hours: number): string {
  const h = Math.floor(hours) % 24;
  const m = Math.round((hours % 1) * 60);
  return `${h}:${String(m).padStart(2, "0")}`;
}

export interface DeskChatOrigin {
  sessionKey?: string;
  messageId?: string;
  quote?: string;
  at?: number;
}

export interface DeskChatSelection {
  text?: string;
  anchor?: Element | null;
  assistant?: Element | null;
}

export interface DeskChatControllerOptions {
  kit: () => StudyDeskKitApi | null | undefined;
  desk: () => StudyDeskHostBridge | null | undefined;
  conversation: () => DeskConversationController | null | undefined;
  openSplit?: () => void;
  navigateSession?: (sessionKey: string) => void;
  fallbackGatewayRequest?: (
    method: string,
    params?: Record<string, unknown>,
    timeoutMs?: number,
  ) => Promise<Record<string, unknown>>;
  document?: Document;
  window?: Window;
  now?: () => number;
}

export interface DeskChatController {
  bind: (slot: DeskChatSlotElement, supplied: unknown, session: string) => void;
  reveal: (origin?: DeskChatOrigin | null) => boolean;
  openDesk: (open?: { view?: string; params?: Record<string, unknown> }) => void;
  refsIn: (text: unknown) => string[];
  collectSelection: (
    selected: DeskChatSelection | null | undefined,
    target?: string,
  ) => Promise<Record<string, unknown> | undefined>;
  active: () => boolean;
  send: (text: string) => Promise<Record<string, unknown> | undefined>;
  open: () => HTMLElement | null;
  messageColumn: () => HTMLDivElement | null | undefined;
  lessonHost: () => Element | null | undefined;
  reload: () => void;
  schedule: () => void;
  stats: () => { receipts: number; strip: boolean; cards: number };
  destroy: () => void;
}

interface DeskResolvedCard {
  ok?: boolean;
  kind?: string;
  title?: string;
  subtitle?: string;
  status?: string;
  state?: string;
  open?: { view?: string; params?: Record<string, unknown> };
}

interface DeskReceiptData {
  receiptId: string;
  by?: string;
  action?: string;
  title?: string;
  target?: string;
  targetLabel?: string;
  undoable?: boolean;
  undone?: boolean;
  origin?: { messageId?: string; sessionKey?: string };
}

interface DeskPlanData {
  date?: string;
  adopted?: boolean;
  labels?: string[];
  text?: string;
}

interface DeskTodayData {
  session?: string;
  rhythmLateAfter?: number;
  rhythm?: { lateAfter?: number };
  almanac?: {
    hour?: number;
    season?: string;
    period?: { id?: string };
    protagonist?: { late?: boolean; tape?: string };
  };
  focus?: { title?: string; payload?: { size?: number } };
  progress?: { questions?: number; minutes?: number };
  goals?: { questions?: number; minutes?: number };
  quiet?: Array<{ kind?: string; count?: number }>;
}

export function createDeskChatController(options: DeskChatControllerOptions): DeskChatController {
  const doc = options.document ?? document;
  const win = options.window ?? window;
  const now = options.now ?? (() => Date.now());

  const reduced = (): boolean =>
    Boolean(
      typeof win.matchMedia === "function" &&
      win.matchMedia("(prefers-reduced-motion: reduce)").matches,
    );

  const el = <K extends keyof HTMLElementTagNameMap>(
    tag: K,
    cls?: string,
    text?: string,
  ): HTMLElementTagNameMap[K] => {
    const node = doc.createElement(tag);
    if (cls) {
      node.className = cls;
    }
    if (text !== undefined) {
      node.textContent = text;
    }
    return node;
  };

  const sessionKey = (): string => options.conversation()?.sessionKey() ?? "";
  const inLearning = (): boolean => Boolean(options.conversation()?.active());

  const request = async <T = Record<string, unknown>>(
    method: string,
    params: Record<string, unknown> = {},
    timeoutMs = 20_000,
  ): Promise<T> => {
    const d = options.desk();
    if (d?.request) {
      return d.request<T>(method, { sessionKey: sessionKey(), ...params }, timeoutMs);
    }
    for (let attempt = 0; ; attempt++) {
      try {
        if (!options.fallbackGatewayRequest) {
          throw new Error("正在连接，请稍后再试");
        }
        return (await options.fallbackGatewayRequest(
          method,
          { sessionKey: sessionKey(), ...params },
          timeoutMs,
        )) as T;
      } catch (error) {
        const msg = error instanceof Error ? error.message : String(error);
        if (attempt >= 4 || !CONNECTING_PATTERN.test(msg)) {
          throw error;
        }
        await new Promise<void>((resolve) => {
          setTimeout(resolve, 400 * (attempt + 1));
        });
      }
    }
  };

  let toastNode: HTMLDivElement | null = null;
  let toastTimer: ReturnType<typeof setTimeout> | undefined;

  function toast(content: string | Node, config: { ms?: number } = {}): void {
    toastNode?.remove();
    if (toastTimer !== undefined) {
      clearTimeout(toastTimer);
    }
    const host = options.conversation()?.root() ?? doc.body;
    toastNode = el("div", "pk-ink pk-chat-toast");
    toastNode.append(typeof content === "string" ? el("span", "", content) : content);
    host.append(toastNode);
    toastTimer = setTimeout(() => {
      toastNode?.remove();
      toastNode = null;
    }, config.ms ?? 6000);
  }

  function receiptToast(receipt: DeskReceiptData): void {
    const k = options.kit();
    if (!k) {
      return;
    }
    const text = `收进${receipt.targetLabel || "手账"}：${receipt.title || ""}`;
    toast(
      k.receipt(text, {
        label: "收",
        onUndo: async () => {
          await request("pinkie.learning.ref.undo", { receiptId: receipt.receiptId });
          await loadReceipts();
        },
      }),
      { ms: 9000 },
    );
  }

  function openDesk(open: { view?: string; params?: Record<string, unknown> } = {}): void {
    const d = options.desk();
    if (!d) {
      return;
    }
    if (d.go(open.view || "today", open.params) === false) {
      return;
    }
    options.openSplit?.();
  }

  function reveal(origin?: DeskChatOrigin | null): boolean {
    const quote = origin?.quote ? `「${origin.quote.slice(0, 120)}」` : "";
    if (!origin?.messageId) {
      toast(quote ? `出处是这句话：${quote}` : "这一条没有记下出处");
      return false;
    }
    const locate = (): boolean => {
      const node = [...doc.querySelectorAll<HTMLElement>(".chat-bubble[data-message-id]")].find(
        (n) => n.dataset.messageId === String(origin.messageId),
      );
      if (!node) {
        return false;
      }
      node.scrollIntoView?.({ block: "center", behavior: reduced() ? "auto" : "smooth" });
      node.setAttribute("data-pk-sweep", "");
      setTimeout(() => node.removeAttribute("data-pk-sweep"), 1800);
      return true;
    };
    const find = (): void => {
      options.desk()?.go("chat");
      if (origin.sessionKey && origin.sessionKey !== sessionKey()) {
        options.navigateSession?.(origin.sessionKey);
      }
      let tries = 0;
      const attempt = (): void => {
        if (locate()) {
          return;
        }
        if (++tries < 12) {
          setTimeout(attempt, 250);
        } else {
          toast(`已打开出处对话；这条消息还在更早的记录里。${quote}`);
        }
      };
      setTimeout(attempt, 100);
    };
    if (origin.sessionKey === sessionKey() || !origin.sessionKey) {
      options.openSplit?.();
      if (locate()) {
        return true;
      }
    }
    const row = el("span");
    row.append(
      doc.createTextNode(
        `${origin.sessionKey !== sessionKey() ? "出处在另一段对话里：" : "这条消息还没加载出来："}${quote}`,
      ),
    );
    const k = options.kit();
    if (k) {
      row.append(k.button("在对话里找", find, { kind: "link" }));
    }
    toast(row, { ms: 12_000 });
    return false;
  }

  const cardCache = new Map<string, Promise<unknown>>();
  const slots = new WeakMap<Element, { box: HTMLDivElement; items: Map<string, HTMLElement> }>();

  function once<T>(key: string, loader: () => Promise<T>): Promise<T> {
    if (!cardCache.has(key)) {
      cardCache.set(
        key,
        loader().catch((error: unknown) => {
          cardCache.delete(key);
          throw error;
        }),
      );
    }
    return cardCache.get(key) as Promise<T>;
  }

  function renderDeskCard(ref: DeskInlineCardRef): HTMLDivElement {
    const k = options.kit()!;
    const parsed = k.parseRef(ref.id) ?? { kind: "" };
    const box = el("div", "pk-desk-item");
    const paint = (card: DeskResolvedCard): void => {
      box.replaceChildren(
        k.refCard(
          {
            kind: card.kind || parsed.kind,
            title: card.title || ref.title,
            subtitle: card.subtitle || card.status || "",
          },
          { onOpen: () => openDesk(card.open) },
        ),
      );
    };
    paint({ title: ref.title });
    once(`card:${ref.id}`, () =>
      request<{ cards?: DeskResolvedCard[] }>("pinkie.learning.ref.resolve", {
        refs: [ref.id],
      }).then((r) => r.cards?.[0]),
    )
      .then((card) => {
        if (!card?.ok) {
          box.dataset.gone = "";
          box.replaceChildren(
            el("small", "pk-desk-gone", `这个条目已经不在了：${ref.title || ref.id}`),
          );
          return;
        }
        paint(card);
        if (card.state) {
          box
            .querySelector(".pk-card small")
            ?.prepend(k.star(card.state, { label: k.STATE_LABEL[card.state] }), " ");
        }
      })
      .catch(() => {});
    return box;
  }

  function renderDeskReceipt(ref: DeskInlineCardRef): HTMLDivElement {
    const k = options.kit()!;
    const box = el("div", "pk-desk-item");
    const paint = (receipt: DeskReceiptData | undefined): void => {
      if (!receipt) {
        return;
      }
      const who = receipt.by === "biqi" ? "碧琪" : "你";
      const text =
        receipt.action === "regrade"
          ? `${who}更正了判分：${receipt.title ?? ""}`
          : `${who}收进了${receipt.targetLabel || "手账"}：${receipt.title ?? ""}`;
      const node = k.receipt(text, {
        label: receipt.action === "regrade" ? "改" : "收",
        onUndo: receipt.undoable
          ? async () => {
              await request("pinkie.learning.ref.undo", { receiptId: receipt.receiptId });
              cardCache.delete(`receipt:${ref.id}`);
              await loadReceipts();
            }
          : undefined,
      });
      if (receipt.undone) {
        node.dataset.undone = "";
      }
      box.replaceChildren(node);
    };
    box.append(k.receipt(ref.title || "收进手账", { label: "收" }));
    once(`receipt:${ref.id}`, () =>
      request<{ receipt?: DeskReceiptData }>("pinkie.learning.ref.receipts", { id: ref.id }).then(
        (r) => r.receipt,
      ),
    )
      .then(paint)
      .catch(() => {});
    return box;
  }

  function renderDeskPlan(ref: DeskInlineCardRef): HTMLDivElement {
    const k = options.kit()!;
    const box = el("div", "pk-desk-item pk-desk-plan");
    const paint = (plan: DeskPlanData | undefined): void => {
      if (!plan) {
        return;
      }
      box.replaceChildren();
      const head = el("div", "pk-plan-head");
      head.append(el("small", "", `碧琪提的计划 · ${plan.date || "明天"}`));
      if (plan.adopted) {
        head.append(k.stamp("已采纳", { size: "sm" }));
      }
      const list = el("ol", "pk-plan-list");
      for (const label of plan.labels ?? []) {
        list.append(el("li", "", label));
      }
      box.append(head, list);
      if (plan.text) {
        box.append(k.note(plan.text, { by: "" }));
      }
      if (!plan.adopted) {
        const adopt = k.button(
          "采纳，写进明天",
          () => {
            adopt.disabled = true;
            void request<{ receipt?: DeskReceiptData }>("pinkie.learning.ref.plan.adopt", {
              id: ref.id,
            })
              .then((result) => {
                cardCache.delete(`plan:${ref.id}`);
                paint({ ...plan, adopted: true });
                if (result.receipt) {
                  box.querySelector(".pk-stamp")?.classList.add("pk-anim");
                  receiptToast({ ...result.receipt, targetLabel: "明天计划" });
                }
              })
              .catch((error: unknown) => {
                adopt.disabled = false;
                toast(`没采纳上：${error instanceof Error ? error.message : String(error)}`);
              });
          },
          { kind: "go", size: "sm" },
        );
        box.append(adopt);
      }
    };
    box.append(el("small", "", "碧琪提的计划…"));
    once(`plan:${ref.id}`, () =>
      request<{ plan?: DeskPlanData }>("pinkie.learning.ref.plan.get", { id: ref.id }).then(
        (r) => r.plan,
      ),
    )
      .then(paint)
      .catch((error: unknown) => {
        box.replaceChildren(
          el("small", "pk-desk-gone", error instanceof Error ? error.message : String(error)),
        );
      });
    return box;
  }

  function bind(slot: DeskChatSlotElement, supplied: unknown, session: string): void {
    if (!inLearning() || !options.conversation()?.root()?.contains(slot)) {
      return;
    }
    if (!options.kit()) {
      return;
    }
    const refs = (Array.isArray(supplied) ? supplied : []).filter((ref): ref is DeskInlineCardRef =>
      Boolean(
        ref &&
        typeof ref === "object" &&
        (ref as DeskInlineCardRef).v === 1 &&
        DESK_CARD_KINDS.has((ref as DeskInlineCardRef).kind) &&
        typeof (ref as DeskInlineCardRef).id === "string" &&
        (ref as DeskInlineCardRef).id &&
        (ref as DeskInlineCardRef).sessionKey === session,
      ),
    );
    let entry = slots.get(slot);
    if (!refs.length) {
      if (entry) {
        entry.box.remove();
        slots.delete(slot);
      }
      return;
    }
    if (!entry) {
      entry = { box: el("div", "pk-ink pk-desk-cards"), items: new Map() };
      slots.set(slot, entry);
    }
    if (entry.box.parentNode !== slot) {
      slot.append(entry.box);
    }
    const keys = new Set(refs.map((ref) => `${ref.kind}:${ref.id}`));
    for (const [k, node] of entry.items) {
      if (!keys.has(k)) {
        node.remove();
        entry.items.delete(k);
      }
    }
    for (const ref of refs) {
      const k = `${ref.kind}:${ref.id}`;
      if (entry.items.has(k)) {
        continue;
      }
      const node =
        ref.kind === "desk_card"
          ? renderDeskCard(ref)
          : ref.kind === "desk_receipt"
            ? renderDeskReceipt(ref)
            : renderDeskPlan(ref);
      entry.items.set(k, node);
      entry.box.append(node);
    }
  }

  let receipts = new Map<string, Set<string>>();
  let receiptSession = "";

  async function loadReceipts(): Promise<void> {
    const k = sessionKey();
    if (!k.startsWith("agent:learning:")) {
      return;
    }
    try {
      const { receipts: list = [] } = await request<{ receipts?: DeskReceiptData[] }>(
        "pinkie.learning.ref.receipts",
        { sessionKey: k },
      );
      if (k !== sessionKey()) {
        return;
      }
      const next = new Map<string, Set<string>>();
      for (const r of list) {
        if (!r.undone && r.origin?.messageId && r.origin.sessionKey === k) {
          const labels = next.get(r.origin.messageId) ?? new Set<string>();
          labels.add((r.target && DESK_TARGET_SHORT_LABELS[r.target]) || "手账");
          next.set(r.origin.messageId, labels);
        }
      }
      receipts = next;
      receiptSession = k;
      schedule();
    } catch {
      // keep previous receipt stamps on transient failure
    }
  }

  function stampBubbles(): void {
    const k = options.kit();
    if (!k) {
      return;
    }
    const bubbles =
      options
        .conversation()
        ?.root()
        ?.querySelectorAll<HTMLElement>(".chat-group.assistant .chat-bubble[data-message-id]") ??
      [];
    for (const bubble of bubbles) {
      const labels =
        receiptSession === sessionKey() && bubble.dataset.messageId
          ? receipts.get(bubble.dataset.messageId)
          : undefined;
      let stamp = bubble.querySelector<HTMLElement>(":scope > .pk-collected");
      if (!labels) {
        stamp?.remove();
        continue;
      }
      const text = `已收 · ${[...labels].join("、")}`;
      if (stamp?.dataset.text === text) {
        continue;
      }
      stamp?.remove();
      stamp = el("span", "pk-ink pk-collected");
      stamp.dataset.text = text;
      stamp.append(k.stamp(text, { size: "sm" }));
      bubble.setAttribute("data-pk-collected", "");
      bubble.append(stamp);
    }
  }

  const hover: {
    button: HTMLButtonElement | null;
    menu: HTMLDivElement | null;
    bubble: HTMLElement | null;
  } = { button: null, menu: null, bubble: null };

  function collectable(target: EventTarget | null): HTMLElement | null {
    if (!(target instanceof Element)) {
      return null;
    }
    const bubble = target.closest<HTMLElement>(
      ".chat-group.assistant .chat-bubble[data-message-id]",
    );
    if (!bubble || !options.conversation()?.root()?.contains(bubble)) {
      return null;
    }
    if (
      bubble.classList.contains("streaming") ||
      bubble.classList.contains("chat-bubble--tool-shell") ||
      bubble.classList.contains("chat-reading-indicator")
    ) {
      return null;
    }
    return (bubble.dataset.messageText ?? "").trim() ? bubble : null;
  }

  const onOutsidePointerDown = (event: Event): void => {
    const t = event.target as Node | null;
    if (!hover.menu?.contains(t) && t !== hover.button) {
      closeMenu();
    }
  };

  function closeMenu(): void {
    hover.menu?.remove();
    hover.menu = null;
    doc.removeEventListener("pointerdown", onOutsidePointerDown, true);
  }

  function hideHover(): void {
    if (hover.button && !hover.menu) {
      hover.button.hidden = true;
    }
  }

  function selectionIn(bubble: HTMLElement): string {
    const s = win.getSelection?.();
    if (!s || s.isCollapsed || !s.rangeCount) {
      return "";
    }
    const range = s.getRangeAt(0);
    return bubble.contains(range.commonAncestorContainer) ? s.toString().trim() : "";
  }

  async function collectText(
    target: string,
    text: string,
    origin: DeskChatOrigin,
  ): Promise<Record<string, unknown>> {
    const k = sessionKey();
    const result = await request<{ duplicate?: boolean; receipt?: DeskReceiptData }>(
      "pinkie.learning.ref.collect",
      { target, text, origin },
    );
    if (result.duplicate) {
      toast(`生词本里已经有 ${result.receipt?.title || "这个词"} 了`);
      return result;
    }
    if (result.receipt) {
      receiptToast(result.receipt);
    }
    await loadReceipts();
    win.dispatchEvent(
      new CustomEvent("pinkie:desk-collected", {
        detail: { sessionKey: k, receipt: result.receipt },
      }),
    );
    return result;
  }

  async function collect(bubble: HTMLElement, target: string, text: string): Promise<void> {
    closeMenu();
    hideHover();
    try {
      await collectText(target, text, {
        sessionKey: sessionKey(),
        messageId: bubble.dataset.messageId,
        quote: text.replace(/\s+/g, " ").slice(0, 120),
        at: now(),
      });
      bubble.querySelector(":scope > .pk-collected .pk-stamp")?.classList.add("pk-anim");
    } catch (error) {
      toast(`没收进去：${error instanceof Error ? error.message : String(error)}`);
    }
  }

  function openMenu(bubble: HTMLElement | null): void {
    if (!bubble?.isConnected || !options.kit()) {
      return;
    }
    closeMenu();
    const picked = selectionIn(bubble);
    const text = picked || (bubble.dataset.messageText ?? "").trim();
    const menu = (hover.menu = el("div", "pk-ink pk-collect-menu"));
    menu.setAttribute("role", "menu");
    menu.append(el("small", "", picked ? `收选中的 ${[...picked].length} 个字` : "收这条消息"));
    for (const [target, label] of DESK_COLLECT_TARGETS) {
      const english = /[A-Za-z]/.test(picked);
      const item = el("button", "", `收进${label}`);
      item.type = "button";
      item.setAttribute("role", "menuitem");
      if (target === "word" && !english) {
        item.disabled = true;
        item.title = "先选中要记的英文单词";
        item.append(el("em", "", "先选中单词"));
      }
      item.addEventListener(
        "click",
        () => void collect(bubble, target, target === "word" ? picked : text),
      );
      menu.append(item);
    }
    const r = hover.button?.getBoundingClientRect() ?? bubble.getBoundingClientRect();
    menu.style.transform = `translate(${Math.round(r.left)}px, ${Math.round(r.bottom + 6)}px)`;
    doc.body.append(menu);
    doc.addEventListener("pointerdown", onOutsidePointerDown, true);
    menu.querySelector<HTMLButtonElement>("button:not(:disabled)")?.focus();
  }

  function placeHover(bubble: HTMLElement): void {
    if (!hover.button) {
      hover.button = el("button", "pk-ink pk-collect-btn", "收");
      hover.button.type = "button";
      hover.button.setAttribute("aria-label", "收进手账");
      hover.button.addEventListener("mousedown", (event) => event.preventDefault());
      hover.button.addEventListener("click", () => openMenu(hover.bubble));
      doc.body.append(hover.button);
    }
    hover.bubble = bubble;
    const r = bubble.getBoundingClientRect();
    const main = doc.querySelector(".chat-main")?.getBoundingClientRect();
    const left = Math.max((main?.left ?? 0) + 4, r.left - 34);
    hover.button.style.transform = `translate(${Math.round(left)}px, ${Math.round(r.top + 6)}px)`;
    hover.button.hidden = false;
  }

  async function collectSelection(
    selected: DeskChatSelection | null | undefined,
    target = "note",
  ): Promise<Record<string, unknown> | undefined> {
    if (!inLearning()) {
      return undefined;
    }
    const text = String(selected?.text ?? "").trim();
    if (!text) {
      return undefined;
    }
    const bubble =
      selected?.anchor?.closest<HTMLElement>(".chat-bubble[data-message-id]") ??
      selected?.assistant?.querySelector<HTMLElement>(".chat-bubble[data-message-id]");
    const origin: DeskChatOrigin = {
      sessionKey: sessionKey(),
      messageId: bubble?.dataset.messageId ?? "",
      quote: text.replace(/\s+/g, " ").slice(0, 120),
      at: now(),
    };
    try {
      return await collectText(target, text, origin);
    } catch (error) {
      toast(`没收进去：${error instanceof Error ? error.message : String(error)}`);
      throw error;
    }
  }

  function paintRefBubbles(): void {
    const k = options.kit();
    if (!k) {
      return;
    }
    const bubbles =
      options
        .conversation()
        ?.root()
        ?.querySelectorAll<HTMLElement>(
          '.chat-group.user .chat-bubble[data-message-text*="[[DESK_REF_V1"]',
        ) ?? [];
    for (const bubble of bubbles) {
      const refs = extractDeskRefsFromText(bubble.dataset.messageText);
      if (!refs.length) {
        continue;
      }
      const walker = doc.createTreeWalker(bubble, NodeFilter.SHOW_TEXT);
      for (let node = walker.nextNode(); node; node = walker.nextNode()) {
        if (node.nodeValue?.includes("[[DESK_REF_V1")) {
          node.nodeValue = node.nodeValue.replace(DESK_REF_MARKER, "").replace(/\s+$/, "");
        }
      }
      const sig = refs.join(" ");
      let row = bubble.querySelector<HTMLElement>(":scope > .pk-ref-row");
      if (row?.dataset.refs === sig) {
        continue;
      }
      row?.remove();
      row = el("div", "pk-ink pk-ref-row");
      row.dataset.refs = sig;
      bubble.prepend(row);
      once(`refs:${sig}`, () =>
        request<{ cards?: DeskResolvedCard[] }>("pinkie.learning.ref.resolve", { refs }),
      )
        .then(({ cards = [] }) => {
          row.replaceChildren(
            ...cards.map((card) =>
              card.ok
                ? k.refChip(card, { onOpen: () => openDesk(card.open) })
                : k.refChip({ kind: card.kind, title: "已不在" }),
            ),
          );
        })
        .catch(() => {});
    }
  }

  let strip: HTMLElement | null = null;
  let stripData: DeskTodayData | null = null;
  let stripAt = 0;
  let stripLoading: { key: string; job: Promise<void> } | null = null;

  function paintStrip(): void {
    const threadEl = options.conversation()?.thread();
    const k = options.kit();
    if (!inLearning() || !threadEl || !k) {
      strip?.remove();
      return;
    }
    if (!strip) {
      strip = el("section", "pk-ink pk-tonight");
      strip.setAttribute("aria-label", "今日学习");
      const mainBtn = el("button", "pk-tonight-main");
      mainBtn.type = "button";
      mainBtn.addEventListener("click", () => openDesk({ view: "today" }));
      const lesson = el("div", "pk-tonight-lesson");
      strip.append(mainBtn, lesson);
    }
    const d = stripData ?? {};
    const hero = d.almanac?.protagonist;
    const hour = d.almanac?.hour ?? 20;
    const night = hour >= 17 || hour < 5;
    const parts = [
      d.focus?.title || "今日练习",
      `题 ${d.progress?.questions ?? 0}/${d.goals?.questions ?? 20}`,
      `${d.progress?.minutes ?? 0}/${d.goals?.minutes ?? 30} 分钟`,
    ];
    const vocab = (d.quiet ?? []).find((item) => item.kind === "vocab");
    if (vocab?.count) {
      parts.push(`生词 ${vocab.count}`);
    }
    const lateAfter = d.almanac?.period?.id === "late" ? null : d.rhythmLateAfter;
    if (hero?.late) {
      parts.push("很晚了，早点睡");
    } else if (lateAfter && night) {
      parts.push(`${formatDeskHourMinute(lateAfter - 1)} 收工`);
    }
    const label = hero?.late ? "夜深了" : night ? "今晚" : "今天";
    strip.dataset.tape = hero?.tape || d.almanac?.season || "";
    const main = strip.querySelector<HTMLButtonElement>(".pk-tonight-main");
    if (main) {
      const row = el("span", "pk-tonight-progress");
      const total = d.focus?.payload?.size || d.goals?.questions || 6;
      const done = Math.min(total, d.progress?.questions || 0);
      const topicParts = (d.focus?.title || "今日练习").split("·");
      row.append(el("span", "pk-tonight-topic", topicParts[topicParts.length - 1].trim()));
      const stars = el("span", "pk-tonight-stars");
      for (let i = 0; i < Math.min(total, 6); i++) {
        stars.append(k.star(i < done ? "full" : ""));
      }
      row.append(stars, el("span", "pk-tonight-number", `${done}/${total}`));
      if (vocab?.count) {
        row.append(el("small", "", `生词 ${vocab.count}`));
      }
      const notes = (d.quiet ?? []).find((item) => item.kind === "notes");
      if (notes?.count) {
        row.append(el("small", "", `闪卡 ${notes.count}`));
      }
      main.replaceChildren(
        el(
          "b",
          "",
          label + (lateAfter && night ? ` · ${formatDeskHourMinute(lateAfter - 1)} 收工` : ""),
        ),
        row,
        el("i", "", "翻到今日 →"),
      );
      main.setAttribute("aria-label", `${label}：${parts.join("，")}。打开今日页`);
    }
    if (strip.nextElementSibling !== threadEl && threadEl.parentElement) {
      threadEl.parentElement.insertBefore(strip, threadEl);
      win.dispatchEvent(new Event("pinkie:desk-lesson-host"));
    }
    strip.classList.toggle("pk-tonight--lesson", Boolean(strip.querySelector(".lesson-bar")));
  }

  function loadStrip(config: { force?: boolean } = {}): Promise<void> | null {
    if (!inLearning()) {
      return null;
    }
    const k = sessionKey();
    if (stripLoading?.key === k) {
      return stripLoading.job;
    }
    if (!config.force && stripData && stripData.session === k && now() - stripAt < 60_000) {
      return null;
    }
    const job = request<DeskTodayData>("pinkie.learning.desk.today", { sessionKey: k })
      .then((today) => {
        if (stripLoading?.job !== job || k !== sessionKey()) {
          return;
        }
        stripData = { ...today, session: k, rhythmLateAfter: today.rhythm?.lateAfter };
        stripAt = now();
        paintStrip();
      })
      .catch(() => {})
      .finally(() => {
        if (stripLoading?.job === job) {
          stripLoading = null;
        }
      });
    stripLoading = { key: k, job };
    return job;
  }

  let frame: ReturnType<typeof setTimeout> | undefined;
  let lastSession = "";

  function run(): void {
    frame = undefined;
    if (!inLearning()) {
      strip?.remove();
      closeMenu();
      hideHover();
      lastSession = "";
      return;
    }
    const k = sessionKey();
    if (k !== lastSession) {
      lastSession = k;
      receipts = new Map();
      receiptSession = "";
      stripData = null;
      strip?.remove();
      closeMenu();
      hideHover();
      if (k.startsWith("agent:learning:")) {
        void loadReceipts();
        void loadStrip({ force: true });
      }
    }
    if (!k.startsWith("agent:learning:") || !options.kit()) {
      strip?.remove();
      return;
    }
    stampBubbles();
    paintRefBubbles();
    paintStrip();
    const slotEls =
      options
        .conversation()
        ?.root()
        ?.querySelectorAll<DeskChatSlotElement>("[data-pinkie-learning-slot]") ?? [];
    for (const slot of slotEls) {
      const cards = slot.pinkieLearningCards;
      if (
        (Array.isArray(cards) && cards.some((ref) => DESK_CARD_KINDS.has(ref?.kind))) ||
        slots.has(slot)
      ) {
        bind(slot, cards, slot.pinkieLearningSession || k);
      }
    }
  }

  function schedule(): void {
    if (frame === undefined) {
      frame = setTimeout(run, 16);
    }
  }

  const onPointerOver = (event: Event): void => {
    if (!inLearning()) {
      return;
    }
    const t = event.target as Node | null;
    if (t === hover.button || hover.menu?.contains(t)) {
      return;
    }
    const bubble = collectable(event.target);
    if (bubble) {
      placeHover(bubble);
    } else if (!(t instanceof Element && t.closest(".chat-group.assistant"))) {
      hideHover();
    }
  };
  const onScroll = (): void => {
    closeMenu();
    hideHover();
  };
  const onKeyDown = (event: KeyboardEvent): void => {
    if (event.key === "Escape" && hover.menu) {
      event.preventDefault();
      closeMenu();
    }
  };

  let stateTimer: ReturnType<typeof setTimeout> | undefined;
  let activityId: string | null = null;
  const onDeskChanged = (): void => {
    if (stateTimer !== undefined) {
      clearTimeout(stateTimer);
    }
    stateTimer = setTimeout(() => void loadStrip({ force: true }), 300);
  };
  const onLearningState = (event: Event): void => {
    const detail = (event as CustomEvent<{ current?: { id?: string } }>).detail;
    const next = detail?.current?.id ?? null;
    if (!next && !activityId) {
      return;
    }
    activityId = next;
    if (stateTimer !== undefined) {
      clearTimeout(stateTimer);
    }
    stateTimer = setTimeout(() => void loadStrip({ force: true }), 1500);
  };
  const onDeskView = (event: Event): void => {
    const detail = (event as CustomEvent<{ view?: string }>).detail;
    if (detail?.view === "chat") {
      void loadStrip();
    }
    schedule();
  };
  const onDeskCollected = (): void => {
    void loadStrip({ force: true });
  };
  const onVisibilityChange = (): void => {
    if (!doc.hidden) {
      void loadStrip();
    }
  };

  doc.addEventListener("pointerover", onPointerOver, { passive: true });
  doc.addEventListener("scroll", onScroll, { capture: true, passive: true });
  doc.addEventListener("keydown", onKeyDown);
  win.addEventListener("pinkie:desk-changed", onDeskChanged);
  win.addEventListener("pinkie:learning-state", onLearningState);
  win.addEventListener("pinkie:study-desk-view", onDeskView);
  win.addEventListener("pinkie:desk-conversation-ready", schedule);
  win.addEventListener("pinkie:desk-conversation-rendered", schedule);
  win.addEventListener("pinkie:desk-split-changed", schedule);
  win.addEventListener("pinkie:desk-collected", onDeskCollected);
  doc.addEventListener("visibilitychange", onVisibilityChange);

  schedule();
  win.dispatchEvent(new Event("pinkie:desk-chat-ready"));

  function destroy(): void {
    stripLoading = null;
    if (frame !== undefined) {
      clearTimeout(frame);
      frame = undefined;
    }
    if (stateTimer !== undefined) {
      clearTimeout(stateTimer);
      stateTimer = undefined;
    }
    if (toastTimer !== undefined) {
      clearTimeout(toastTimer);
      toastTimer = undefined;
    }
    closeMenu();
    hover.button?.remove();
    hover.button = null;
    hover.bubble = null;
    toastNode?.remove();
    toastNode = null;
    strip?.remove();
    strip = null;
    doc.removeEventListener("pointerover", onPointerOver);
    doc.removeEventListener("scroll", onScroll, { capture: true });
    doc.removeEventListener("keydown", onKeyDown);
    win.removeEventListener("pinkie:desk-changed", onDeskChanged);
    win.removeEventListener("pinkie:learning-state", onLearningState);
    win.removeEventListener("pinkie:study-desk-view", onDeskView);
    win.removeEventListener("pinkie:desk-conversation-ready", schedule);
    win.removeEventListener("pinkie:desk-conversation-rendered", schedule);
    win.removeEventListener("pinkie:desk-split-changed", schedule);
    win.removeEventListener("pinkie:desk-collected", onDeskCollected);
    doc.removeEventListener("visibilitychange", onVisibilityChange);
  }

  return {
    bind,
    reveal,
    openDesk,
    refsIn: extractDeskRefsFromText,
    collectSelection,
    active: inLearning,
    send: (text) => options.conversation()?.send(text) ?? Promise.resolve(undefined),
    open: () => options.conversation()?.open() ?? null,
    messageColumn: () => options.conversation()?.thread(),
    lessonHost: () => strip?.querySelector(".pk-tonight-lesson"),
    reload: () => {
      void loadReceipts();
      void loadStrip({ force: true });
    },
    schedule,
    stats: () => ({
      receipts: receipts.size,
      strip: Boolean(strip?.isConnected),
      cards: cardCache.size,
    }),
    destroy,
  };
}
