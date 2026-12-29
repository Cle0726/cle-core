import type { CrewApi } from "../../lib/crew/crew.ts";
import { watchTree } from "../../lib/dom-watch/dom-watch.ts";
import type { PinkieSessionListBridge } from "../../lib/session-list-boot.ts";
import { readCards, type Request, type Snapshot } from "./session-card-source.ts";
import {
  el,
  cardButton,
  actionsFor,
  effectiveState,
  renderSessionCard,
  type Card,
} from "./session-card-view.ts";
import { getSessionCacheValue, setSessionCacheValue } from "./session-cache.ts";
import {
  chooseAnchor,
  cardMeasure,
  forkEntryId,
  type ForkHistoryEntry,
  type CardMeasure,
} from "./session-cards.ts";

type Pane = HTMLElement & {
  active?: boolean;
  state?: { sessionKey?: string; chatMessages?: ForkHistoryEntry[] };
};
const START = "__pinkieStartSessionCards";
const SIDEBAR = "__laolaoSidebar";
const READONLY_COMPOSER = ".agent-chat__input, .agent-chat__composer-shell, .chat-composer";
const DECISION_NOT_CONFIRMED = "没有收到有效的卡片确认，请刷新后再试。";

function record(value: unknown): Record<string, unknown> | null {
  return value !== null && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

function decisionReceipt(card: Card, payload: unknown): Card {
  const envelope = record(payload);
  if (envelope?.ok === false) {
    throw new Error(
      typeof envelope.error === "string" && envelope.error
        ? envelope.error
        : DECISION_NOT_CONFIRMED,
    );
  }
  const next = card.kind === "manage" ? record(envelope?.card) : envelope;
  // A successful gateway response is not necessarily a successful card
  // decision. Only the same card in a known terminal state is a receipt.
  const states =
    card.kind === "manage"
      ? ["done", "failed", "dismissed", "expired"]
      : card.kind === "metre-role-draft"
        ? ["adopted", "rejected"]
        : ["started", "here", "dismissed", "expired"];
  if (
    !next ||
    next.ok === false ||
    next.id !== card.id ||
    next.kind !== card.kind ||
    typeof next.state !== "string" ||
    !states.includes(next.state)
  ) {
    throw new Error(DECISION_NOT_CONFIRMED);
  }
  return next as Card;
}

// Older gateways can acknowledge an action without returning the card. The
// acknowledgement alone is never a decision receipt: read the same session's
// authoritative list and run the normal strict validation on the unique match.
// Only the exact legacy shape is eligible; a malformed modern receipt must
// not silently bypass the identity/kind/state checks.
function bareAcknowledgement(payload: unknown): boolean {
  const envelope = record(payload);
  return (
    envelope !== null &&
    Object.hasOwn(envelope, "ok") &&
    envelope.ok === true &&
    Object.keys(envelope).length === 1
  );
}

async function readDecisionReceipt(request: Request, key: string, card: Card): Promise<Card> {
  const managed = card.kind === "manage";
  const envelope = record(
    await request<unknown>(managed ? "pinkie.session.manage.cards" : "pinkie.session.cards", {
      key,
    }),
  );
  if (
    !envelope ||
    (Object.hasOwn(envelope, "ok") && envelope.ok !== true) ||
    !Array.isArray(envelope.cards)
  ) {
    throw new Error(DECISION_NOT_CONFIRMED);
  }
  const matches = envelope.cards.filter((item) => record(item)?.id === card.id);
  if (matches.length !== 1) {
    throw new Error(DECISION_NOT_CONFIRMED);
  }
  return decisionReceipt(card, managed ? { card: matches[0] } : matches[0]);
}

type Host = {
  __laolaoSidebar?: {
    gwRequest: Request;
    navigateSession?: (key: string) => void;
    sessionMenu?: (
      button: EventTarget | null,
      key: string,
      title: string,
      archived: boolean,
      options: { isChild: boolean },
    ) => void;
    openChildSessionDialog?: (
      key: string,
      title: string,
      options: { fromMessage: boolean; forkAt: string; returnFocus?: HTMLElement },
    ) => void;
  };
  PinkieCrew?: CrewApi;
  PinkieSessionList?: Partial<PinkieSessionListBridge>;
  __pinkieStartSessionCards?: () => boolean;
};

function getCardHost(): Host {
  return window as unknown as Host;
}

// Current Product injections opt into this handshake. Older packages still
// own their renderer whenever their script is present; a standalone Core page
// must start without requiring an injection that is intentionally retired.
export function offerSessionCards(): (() => void) | undefined {
  if (typeof window === "undefined" || typeof document === "undefined" || getCardHost()[START]) {
    return undefined;
  }
  const host = getCardHost();
  let stop: (() => void) | undefined;
  const start = () => {
    stop ??= startSessionCards();
    return true;
  };
  host[START] = start;
  const standalone = () => {
    const executableLegacy = [
      ...document.querySelectorAll<HTMLScriptElement>('script[src*="laolao-session-cards.js"]'),
    ].some((script) =>
      /^(?:|module|(?:application|text)\/(?:java|ecma)script)$/i.test(script.type.trim()),
    );
    if (!executableLegacy) {
      start();
    }
  };
  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", standalone, { once: true });
  } else {
    standalone();
  }
  return () => {
    document.removeEventListener("DOMContentLoaded", standalone);
    if (host[START] === start) {
      delete host[START];
    }
    stop?.();
  };
}

export function startSessionCards() {
  const bridge = getCardHost();
  const request: Request = async (method, params, timeout) => {
    const sidebar = bridge[SIDEBAR];
    if (!sidebar?.gwRequest) {
      throw new Error("网关未连接");
    }
    return sidebar.gwRequest(method, params, timeout);
  };
  // Coming back to a session paints its cards and parent link at once, then refreshes them.
  const snapshots = new Map<string, Snapshot>();
  let selected = "",
    data: Snapshot | null = null,
    sequence = 0,
    frame = 0,
    expiryTimer = 0,
    refreshTimer = 0,
    epoch = 0,
    stopped = false;
  let parentLink: HTMLAnchorElement | undefined,
    decisionBar: HTMLButtonElement | undefined,
    layoutObserver: ResizeObserver | undefined;
  let observedThread: Element | null = null,
    observedComposer: Element | null = null;
  const signatures = new WeakMap<HTMLElement, string>();
  const panels = new Map<string, HTMLElement>(),
    expanded = new Set<string>(),
    fullPrompts = new Map<string, string>(),
    loadingFull = new Set<string>();
  const busy = new Set<string>(),
    errors = new Map<string, string>();
  const current = (key: string, token: number) =>
    !stopped && epoch === token && key === selected && key === currentKey();

  // The gateway returns new objects even for unchanged cards. A request
  // belongs to one continuous appearance of a card in the same state.
  const lifetimes = new Map<string, symbol>();
  function forgetCard(id: string) {
    lifetimes.delete(id);
    busy.delete(id);
    errors.delete(id);
    expanded.delete(id);
    fullPrompts.delete(id);
    loadingFull.delete(id);
  }

  function installSnapshot(next: Snapshot) {
    setSessionCacheValue(snapshots, selected, next);
    const byId = new Map(next.cards.map((card) => [card.id, card]));
    for (const previous of data?.cards ?? []) {
      const card = byId.get(previous.id);
      if (!card || previous.kind !== card.kind || previous.state !== card.state) {
        forgetCard(previous.id);
      }
    }
    data = next;
  }

  function trackCard(id: string) {
    const lifetime = lifetimes.get(id) ?? Symbol();
    lifetimes.set(id, lifetime);
    return () => lifetimes.get(id) === lifetime;
  }

  async function act(card: Card, action: string) {
    const key = selected,
      token = epoch;
    if (
      !current(key, token) ||
      busy.has(card.id) ||
      !data?.cards.some(
        (item) => item.id === card.id && item.kind === card.kind && item.state === card.state,
      ) ||
      !actionsFor(card).some(([id]) => id === action)
    ) {
      return;
    }
    const alive = trackCard(card.id);
    busy.add(card.id);
    errors.delete(card.id);
    paint();
    try {
      const params = { key, id: card.id, action };
      const payload = await request<unknown>(
        card.kind === "manage" ? "pinkie.session.manage.confirm" : "pinkie.session.card.act",
        params,
        45000,
      );
      let next: Card;
      if (bareAcknowledgement(payload)) {
        if (!current(key, token) || !alive()) {
          return;
        }
        next = await readDecisionReceipt(request, key, card);
        if (!current(key, token) || !alive()) {
          return;
        }
      } else {
        next = decisionReceipt(card, payload);
      }
      if (current(key, token) && alive() && data) {
        sequence++;
        installSnapshot({
          ...data,
          cards: data.cards.map((item) => (item.id === card.id ? next : item)),
        });
      }
      bridge.PinkieSessionList?.invalidate?.();
    } catch (error) {
      if (current(key, token) && alive()) {
        errors.set(
          card.id,
          (error instanceof Error && error.message) || "这次没有完成，请再试一次",
        );
      }
    } finally {
      if (epoch === token) {
        if (alive()) {
          busy.delete(card.id);
        }
        paint();
      }
    }
  }
  async function showFullPrompt(card: Card) {
    const key = selected,
      token = epoch;
    if (
      !current(key, token) ||
      !data?.cards.some(
        (item) => item.id === card.id && item.kind === card.kind && item.state === card.state,
      )
    ) {
      return;
    }
    if (expanded.delete(card.id)) {
      paint();
      return;
    }
    if (fullPrompts.has(card.id)) {
      expanded.add(card.id);
      paint();
      return;
    }
    if (loadingFull.has(card.id)) {
      return;
    }
    const alive = trackCard(card.id);
    loadingFull.add(card.id);
    errors.delete(card.id);
    paint();
    try {
      const result = await request<{ ok?: boolean; error?: string; card?: Card }>(
        "pinkie.session.card.get",
        { key, id: card.id },
      );
      if (result?.ok === false) {
        throw new Error(result.error || "简报暂时无法读取");
      }
      if (typeof result?.card?.prompt !== "string") {
        throw new Error("没有取得完整简报");
      }
      if (current(key, token) && alive()) {
        fullPrompts.set(card.id, result.card.prompt);
        expanded.add(card.id);
      }
    } catch (error) {
      if (current(key, token) && alive()) {
        errors.set(card.id, error instanceof Error ? error.message : "简报暂时无法读取");
      }
    } finally {
      if (epoch === token) {
        if (alive()) {
          loadingFull.delete(card.id);
        }
        paint();
      }
    }
  }
  function activePane() {
    const panes = [...document.querySelectorAll<Pane>("openclaw-chat-pane")];
    return panes.find((pane) => pane.active === true) || panes[0] || null;
  }

  let shownKey = "",
    leftKey = "";
  function currentKey() {
    if (!activePane()) {
      return "";
    }
    const shown = activePane()?.state?.sessionKey ?? "";
    if (shown && shown !== shownKey) {
      leftKey = shownKey;
      shownKey = shown;
    }
    const address = new URL(location.href).searchParams.get("session") ?? "";
    // The rows can move before the address does. While it still names the session the pane
    // just left, believe the pane, or that session's parent link lingers over this one.
    if (address && address === leftKey) {
      return shown;
    }
    return (
      address ||
      shown ||
      document.querySelector<HTMLElement>(".sidebar-recent-session--active[data-session-key]")
        ?.dataset.sessionKey ||
      ""
    );
  }

  const agentOf = (key: string) => String(key || "").split(":")[1] || "";
  const MODE_OF_AGENT: Record<string, string> = {
    main: "唠嗑模式",
    project: "项目模式",
    thinking: "想法模式",
    learning: "学习模式",
  };
  function link(key: string, label: string, className = "") {
    const anchor = el("a", className, label);
    anchor.href = "/chat?session=" + encodeURIComponent(key);
    anchor.title = label;
    anchor.addEventListener("click", (event) => {
      if (event.metaKey || event.ctrlKey || event.shiftKey) {
        return;
      }
      event.preventDefault();
      // 别的模式里的会话：侧栏只认当前模式，交给模式切换器带过去。
      if (agentOf(key) !== agentOf(currentKey())) {
        window.dispatchEvent(
          new CustomEvent("pinkie:open-session-in-mode", { detail: { sessionKey: key } }),
        );
      } else {
        bridge[SIDEBAR]?.navigateSession?.(key);
      }
    });
    return anchor;
  }

  function alignInParent(node: HTMLElement | undefined, measure: CardMeasure | null) {
    const parent = node?.parentElement;
    if (!parent || !measure) {
      return;
    }
    const rect = parent.getBoundingClientRect();
    const padding = Number.parseFloat(getComputedStyle(parent).paddingLeft) || 0;
    const left = Math.max(
      0,
      measure.left - rect.left - parent.clientLeft - padding + parent.scrollLeft,
    );
    const width = `${Math.max(0, measure.width)}px`;
    const margin = `${left}px`;
    if (node.style.width !== width) {
      node.style.width = width;
    }
    if (node.style.marginLeft !== margin) {
      node.style.marginLeft = margin;
    }
    if (node.style.marginRight !== "0px") {
      node.style.marginRight = "0px";
    }
  }

  function alignCards(thread: Element, composer: Element | null) {
    // Nothing to align means nothing to measure: reading rects here forces a layout on every repaint.
    if (!composer || (!panels.size && !decisionBar)) {
      return;
    }
    const input = composer.getBoundingClientRect();
    const message = thread
      .querySelector(".chat-group.assistant .chat-group-messages")
      ?.getBoundingClientRect();
    const measure = cardMeasure(input, message ?? null);
    for (const panel of panels.values()) {
      alignInParent(panel, measure);
    }
    alignInParent(decisionBar, input.width > 0 ? { left: input.left, width: input.width } : null);
  }

  function observeLayout(thread: Element | null, composer: Element | null) {
    if (
      typeof ResizeObserver !== "function" ||
      (thread === observedThread && composer === observedComposer)
    ) {
      return;
    }
    layoutObserver?.disconnect();
    observedThread = thread;
    observedComposer = composer;
    layoutObserver = new ResizeObserver(reconcile);
    if (thread) {
      layoutObserver.observe(thread);
    }
    if (composer) {
      layoutObserver.observe(composer);
    }
  }

  function currentTitle(key: string) {
    const row = [...document.querySelectorAll<HTMLElement>(".session-row-host")].find(
      (item) => item.dataset.sessionKey === key,
    );
    return row?.querySelector(".sidebar-recent-session__name")?.textContent || "当前会话";
  }
  // Recycled bubbles and menus keep their DOM nodes across session changes.
  const clicks = new WeakMap<HTMLElement, EventListener>();
  function bindClick(node: HTMLElement, listener: EventListener) {
    const prior = clicks.get(node);
    if (prior) {
      node.removeEventListener("click", prior);
    }
    clicks.set(node, listener);
    node.addEventListener("click", listener);
  }
  function ensureEntryPoints(pane: Pane, key: string) {
    const sidebar = bridge[SIDEBAR];
    const topbar = document.querySelector(".shell--chat .topnav-shell__actions");
    if (topbar && !sidebar?.sessionMenu) {
      topbar.querySelector(".pinkie-chat-session-menu")?.remove();
    }
    if (topbar && sidebar?.sessionMenu) {
      let more = topbar.querySelector<HTMLButtonElement>(".pinkie-chat-session-menu");
      if (!more) {
        more = cardButton("⋯", null, "pinkie-chat-session-menu");
        more.setAttribute("aria-label", "聊天会话菜单");
        topbar.append(more);
      }
      bindClick(more, (event) => {
        if (currentKey() === key && activePane() === pane && pane.isConnected) {
          bridge[SIDEBAR]?.sessionMenu?.(event.currentTarget, key, currentTitle(key), false, {
            isChild: Boolean(data?.parentKey),
          });
        }
      });
    }
    // 非 Metre：每组只在回答下方操作栏挂一个键（对应组内最后一条可分叉气泡），悬停不压正文；Metre 的页脚排法（laolao-metre-skin.css）靠键留在气泡里。
    const canFork =
        Boolean(sidebar?.openChildSessionDialog) &&
        !data?.parentKey &&
        !/:subagent:|:pinkie-child:/i.test(key),
      metre = document.documentElement.getAttribute("data-laolao-mode") === "metre",
      last = new Map<Element, HTMLElement>();
    const forkFrom = (bubble: HTMLElement) => (event: Event) => {
      if (
        currentKey() !== key ||
        activePane() !== pane ||
        !bubble.isConnected ||
        data?.parentKey ||
        /:subagent:|:pinkie-child:/i.test(key)
      ) {
        return;
      }
      bridge[SIDEBAR]?.openChildSessionDialog?.(key, currentTitle(key), {
        fromMessage: true,
        forkAt: forkEntryId(bubble.dataset.messageId ?? "", pane.state?.chatMessages),
        returnFocus: event.currentTarget instanceof HTMLElement ? event.currentTarget : undefined,
      });
    };
    for (const bubble of pane.querySelectorAll<HTMLElement>(
      ".chat-group.assistant .chat-bubble[data-message-id]",
    )) {
      const ok =
          canFork &&
          !bubble.classList.contains("streaming") &&
          !bubble.classList.contains("chat-bubble--tool-shell"),
        footer = !metre && bubble.closest(".chat-group")?.querySelector(".chat-group-footer"),
        button = bubble.querySelector<HTMLButtonElement>(":scope > .pinkie-fork-action");
      if (!ok || footer) {
        button?.remove();
        if (ok && footer) {
          last.set(footer, bubble);
        }
      } else {
        bindClick(
          button || bubble.appendChild(cardButton("从这里分出去", null, "pinkie-fork-action")),
          forkFrom(bubble),
        );
      }
    }
    for (const button of pane.querySelectorAll<HTMLElement>(
      ".chat-group-footer .pinkie-fork-action",
    )) {
      if (!last.has(button.closest(".chat-group-footer") ?? button)) {
        button.remove();
      }
    }
    for (const [footer, bubble] of last) {
      const slot =
        footer.querySelector(".chat-group-footer-actions") ||
        footer.appendChild(el("div", "chat-group-footer-actions"));
      const control =
        slot.querySelector<HTMLElement>(".pinkie-fork-action") ||
        slot.appendChild(cardButton("从这里分出去", null, "pinkie-fork-action"));
      bindClick(control, forkFrom(bubble));
      control.dataset.messageId = bubble.dataset.messageId;
    }
    pane.dispatchEvent(new CustomEvent("pk-chat-turns", { bubbles: true, detail: { key } }));
  }

  // The legacy theme's important display:grid can out-rank the native
  // readonly input rule. Keep the already-confirmed read-only controls inert
  // even in that cascade, without changing the card/session access decision.
  const inertByUs = new Set<HTMLElement>();
  function syncReadonlyComposer(pane: Pane | null, readonly: boolean) {
    for (const node of inertByUs) {
      if (
        !node.isConnected ||
        !node.matches(READONLY_COMPOSER) ||
        !readonly ||
        node.closest("openclaw-chat-pane[data-pinkie-session-readonly]") !== pane
      ) {
        node.removeAttribute("inert");
        inertByUs.delete(node);
      }
    }
    if (!pane || !readonly) {
      return;
    }
    for (const node of pane.querySelectorAll<HTMLElement>(READONLY_COMPOSER)) {
      if (!node.hasAttribute("inert")) {
        node.setAttribute("inert", "");
        inertByUs.add(node);
      }
    }
  }

  function paint() {
    if (stopped) {
      return;
    }
    window.clearTimeout(expiryTimer);
    const pane = activePane(),
      key = currentKey();
    // Only once the pane shows this session: the address changes before its rows do.
    if (!data && key === selected && pane?.state?.sessionKey === key) {
      data = getSessionCacheValue(snapshots, key) ?? null;
    }
    const readonly = /:subagent:/i.test(key);
    if (pane) {
      pane.toggleAttribute("data-pinkie-session-readonly", readonly);
    }
    syncReadonlyComposer(pane, readonly);
    const thread = pane?.querySelector(".chat-thread-inner");
    const signature = JSON.stringify([selected, data?.parentKey, data?.parentTitle]);
    if (!pane || !thread || !data || key !== selected || /:subagent:/i.test(key)) {
      for (const panel of panels.values()) {
        panel.remove();
      }
      panels.clear();
      observeLayout(null, null);
      bridge.PinkieCrew?.clear();
      parentLink?.remove();
      decisionBar?.remove();
      document.querySelector(".pinkie-chat-session-menu")?.remove();
      for (const button of pane?.querySelectorAll(".pinkie-fork-action") || []) {
        button.remove();
      }
      return;
    }
    const host = pane.querySelector(".chat-thread, .chat-thread-scroll") || thread;
    ensureEntryPoints(pane, key);
    if (data.parentKey) {
      if (
        !parentLink ||
        parentLink.parentElement !== host.parentElement ||
        parentLink.dataset.signature !== signature
      ) {
        parentLink?.remove();
        const fromMode =
          agentOf(data.parentKey) !== agentOf(key) ? MODE_OF_AGENT[agentOf(data.parentKey)] : "";
        parentLink = link(
          data.parentKey,
          (fromMode ? "来自" + fromMode + "：" : "来自：") + data.parentTitle,
          "pinkie-session-parent",
        );
        parentLink.dataset.signature = signature;
        host.before(parentLink);
      }
    } else {
      parentLink?.remove();
    }
    const cards = data.cards || [],
      ids = new Set(cards.map((card) => card.id));
    for (const [id, panel] of panels) {
      if (!ids.has(id)) {
        panel.remove();
        panels.delete(id);
      }
    }
    // Only cards need anchoring. Without any, do not walk every message of the thread on each repaint.
    const groups = cards.length
      ? [...thread.querySelectorAll(".chat-group")].filter(
          (group) => !group.closest(".pinkie-session-cards"),
        )
      : [];
    const messages = groups.map((group) => ({
      group,
      ids: [...group.querySelectorAll<HTMLElement>("[data-message-id]")].flatMap((node) =>
        [
          node.dataset.messageId ?? "",
          forkEntryId(node.dataset.messageId ?? "", pane.state?.chatMessages),
        ].filter(Boolean),
      ),
      at: Date.parse(group.querySelector("time[datetime]")?.getAttribute("datetime") || ""),
    }));
    const placed = new Map<Element, HTMLElement>();
    const tail: HTMLElement[] = [];
    for (const card of cards) {
      const cardSignature = JSON.stringify([
        card,
        effectiveState(card),
        busy.has(card.id),
        errors.get(card.id),
        expanded.has(card.id),
        fullPrompts.get(card.id),
        loadingFull.has(card.id),
        data.childStates[card.childKey ?? ""],
      ]);
      let panel = panels.get(card.id);
      if (!panel || signatures.get(panel) !== cardSignature) {
        const replacement = el("div", "pinkie-session-cards");
        signatures.set(replacement, cardSignature);
        replacement.setAttribute("aria-label", "子会话提案和汇报");
        const mounted = () =>
          selected === key && panels.get(card.id) === replacement && replacement.isConnected;
        replacement.append(
          renderSessionCard(card, {
            expanded,
            fullPrompts,
            loadingFull,
            errors,
            busy,
            link,
            paint,
            showFullPrompt: (item) => {
              if (mounted()) {
                void showFullPrompt(item);
              }
            },
            act: (item, action) => {
              if (mounted()) {
                void act(item, action);
              }
            },
            childStates: data.childStates,
          }),
        );
        if (panel?.isConnected) {
          panel.replaceWith(replacement);
        }
        panel = replacement;
        panels.set(card.id, panel);
      }
      const index = chooseAnchor({ ...card, state: "pending" }, messages);
      let anchor: Element | null = index < 0 ? null : messages[index].group;
      while (anchor && anchor.parentElement !== thread) {
        anchor = anchor.parentElement;
      }
      if (!anchor) {
        tail.push(panel);
        continue;
      }
      const cursor = placed.get(anchor) ?? anchor;
      if (cursor.nextElementSibling !== panel) {
        cursor.after(panel);
      }
      placed.set(anchor, panel);
    }
    // Append as a group: moving each unanchored panel to the end on every
    // paint would endlessly trigger our own mutation observer.
    let next: Element | null = null;
    for (const panel of tail.toReversed()) {
      if (panel.parentElement !== thread || panel.nextElementSibling !== next) {
        thread.insertBefore(panel, next);
      }
      next = panel;
    }

    const pending = cards.filter((card) => actionsFor(card).length);
    const composer = pane.querySelector<HTMLElement>(".agent-chat__composer-shell");
    if (!pending.length || !composer) {
      decisionBar?.remove();
    } else {
      if (!decisionBar) {
        decisionBar = cardButton("", null, "pinkie-session-decisions");
      }
      bindClick(decisionBar, () =>
        panels.get(pending[0].id)?.scrollIntoView({ block: "center", behavior: "auto" }),
      );
      const label = `有 ${pending.length} 件事等你决定 ↓`;
      if (decisionBar.textContent !== label) {
        decisionBar.textContent = label;
        decisionBar.setAttribute("aria-label", label);
      }
      if (
        decisionBar.parentElement !== composer.parentElement ||
        decisionBar.nextElementSibling !== composer
      ) {
        composer.before(decisionBar);
      }
    }
    bridge.PinkieCrew?.render(composer, data.family, key);
    observeLayout(thread, composer);
    alignCards(thread, composer);

    const expiresAt = Math.min(
      ...pending
        .filter((card) => card.kind !== "metre-role-draft")
        .map((card) => card.expiresAt)
        .filter((n): n is number => typeof n === "number" && Number.isFinite(n)),
    );
    if (Number.isFinite(expiresAt)) {
      expiryTimer = window.setTimeout(
        paint,
        Math.min(2147483647, Math.max(0, expiresAt - Date.now())),
      );
    }
  }

  async function refresh() {
    const key = selected,
      token = epoch,
      version = ++sequence;
    if (!key || /:subagent:/i.test(key) || !current(key, token)) {
      return;
    }
    try {
      const next = await readCards(request, key, bridge.PinkieSessionList?.sessionStatus);
      if (version !== sequence || !current(key, token)) {
        return;
      }
      installSnapshot(next);
      paint();
    } catch {
      /* Keep chat usable when the gateway is reconnecting. */
    }
  }
  function reconcile() {
    if (frame || stopped) {
      return;
    }
    frame = requestAnimationFrame(() => {
      frame = 0;
      const key = currentKey();
      if (key !== selected) {
        epoch++;
        selected = key;
        data = null;
        lifetimes.clear();
        busy.clear();
        errors.clear();
        expanded.clear();
        fullPrompts.clear();
        loadingFull.clear();
        void refresh();
      }
      paint();
    });
  }
  function refreshSoon() {
    reconcile();
    window.clearTimeout(refreshTimer);
    refreshTimer = window.setTimeout(refresh, 180);
  }
  const events = new AbortController();
  const options = { signal: events.signal };
  const watch = watchTree(document.documentElement, reconcile, { childList: true });
  for (const name of ["popstate", "resize", "pinkie:session-selected", "laolao:modechange"]) {
    window.addEventListener(name, reconcile, options);
  }
  window.addEventListener("pinkie:sidebar-gateway-ready", refreshSoon, options);
  window.addEventListener(
    "pinkie:gateway-event",
    (event) => {
      const detail = (
        event as CustomEvent<{
          event: string;
          payload?: { sessionKey?: string; stream?: string; state?: string };
        }>
      ).detail;
      const key = detail?.payload?.sessionKey;
      if (!key || (key !== selected && !data?.cards.some((card) => card.childKey === key))) {
        return;
      }
      if (
        detail.event === "sessions.changed" ||
        (detail.event === "agent" && detail.payload?.stream === "lifecycle") ||
        (detail.event === "chat" &&
          ["final", "error", "aborted"].includes(detail.payload?.state ?? ""))
      ) {
        refreshSoon();
      }
    },
    options,
  );
  reconcile();
  return () => {
    if (stopped) {
      return;
    }
    stopped = true;
    epoch++;
    events.abort();
    watch.disconnect();
    layoutObserver?.disconnect();
    cancelAnimationFrame(frame);
    window.clearTimeout(refreshTimer);
    window.clearTimeout(expiryTimer);
    for (const node of inertByUs) {
      node.removeAttribute("inert");
    }
    inertByUs.clear();
    for (const panel of panels.values()) {
      panel.remove();
    }
    parentLink?.remove();
    decisionBar?.remove();
    bridge.PinkieCrew?.clear();
    document.querySelector(".pinkie-chat-session-menu")?.remove();
    for (const button of document.querySelectorAll(".pinkie-fork-action")) {
      button.remove();
    }
  };
}
