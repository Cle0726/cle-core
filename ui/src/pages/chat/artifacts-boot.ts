// K6 artifacts boot: W3 chat-turn file cards, the domWatch paint loop and the
// `window.PinkieArtifacts` bootstrap. Migrated from super-pinkie
// `ui/injections/laolao-artifacts.js`. Stays inert when the legacy injection
// has already claimed `window.PinkieArtifacts`.

import {
  buildShortcutGroups,
  closeProjectSettingsDialog,
  createArtifactHostContext,
  createShortcutsController,
  openProjectSettingsDialog,
  type ArtifactHostContext,
  type ArtifactRpcFn,
  type ShortcutGroup,
} from "./artifact-dialogs.ts";
import { formatArtifactSize } from "./artifact-display.ts";
import {
  createArtifactLibraryView,
  type OpenLibraryOptions,
  type OpenViewerOptions,
} from "./artifact-library-view.ts";
import {
  artifactCanOpen,
  artifactOutputPreview,
  createArtifactPreviewReader,
} from "./artifact-output-preview.ts";

export interface InstallArtifactsOptions {
  win?: Window & Record<string, unknown>;
  doc?: Document;
  request?: ArtifactRpcFn;
  pollIntervalMs?: number;
}

export interface PinkieArtifactsApi {
  open: (options?: OpenLibraryOptions) => HTMLDivElement;
  close: () => void;
  openViewer: (id: string, options?: OpenViewerOptions) => Promise<void>;
  openProjectSettings: (name: string, folder?: string) => Promise<void>;
  openShortcuts: () => Promise<{ mask: HTMLDivElement; close: () => void } | null>;
  shortcutGroups: () => ShortcutGroup[];
  refreshCards: () => void;
  readonly library: { page: HTMLDivElement; close: () => void } | null;
}

export interface ArtifactsBootHandle {
  publicApi: Readonly<PinkieArtifactsApi>;
  dispose: () => void;
}

type BootWindow = Window & Record<string, unknown>;

interface CardVersion {
  v: number | string;
  size?: number;
  ts: number;
  sessionKey?: string;
  snapshot?: boolean;
}

interface CardItem {
  id: string;
  path: string;
  title: string;
  kind?: string;
  total?: number;
  version?: number | string;
  exists?: boolean;
  sessionKey?: string;
  versions?: CardVersion[];
}

interface CardData {
  key: string;
  at: number;
  items: CardItem[];
  loading: Promise<CardData> | null;
}

interface CardTurn {
  at: number;
  reply: Element | null;
  afterCard?: boolean;
  streaming?: boolean;
}

interface PaneLike extends Element {
  state?: { chatMessages?: unknown; sessionKey?: string };
}

interface MessageActions {
  historyItem?: (
    id: string | undefined,
    history: unknown[],
  ) => { timestamp?: unknown } | null | undefined;
}

interface DomObserver {
  watch: (target: Node, init: MutationObserverInit) => void;
  stop?: () => void;
  disconnect?: () => void;
}

type PollHandle = (() => void) | { stop?: () => void } | null | undefined | void;

interface DomWatch {
  createObserver?: (
    callback: (mutations: MutationRecord[]) => void,
  ) => DomObserver | null | undefined;
  poll?: (tick: () => void, intervalMs: number) => PollHandle;
}

const CARD_TTL_MS = 8000;
const CARD_LIST_TIMEOUT_MS = 15_000;
const DEFAULT_POLL_MS = 2000;
const FINAL_REFRESH_DELAY_MS = 300;
// Mutations inside our own surfaces never trigger a repaint.
const CARD_SKIP_SELECTOR =
  ".pinkie-file-cards, .pinkie-art-page, .pinkie-art-viewer, .pinkie-sources, .pinkie-cite, .pinkie-msg-row";

function readDomWatch(win: BootWindow): DomWatch | null {
  const pinkie = win["Pinkie"] as { domWatch?: DomWatch } | null | undefined;
  return pinkie?.domWatch ?? null;
}

function readMessageActions(win: BootWindow): MessageActions | null {
  return (win["__pinkieMessageActions"] as MessageActions | null | undefined) ?? null;
}

function readItems(result: unknown): CardItem[] {
  if (!result || typeof result !== "object") {
    return [];
  }
  const items = (result as { items?: unknown }).items;
  return Array.isArray(items) ? (items as CardItem[]) : [];
}

function stopPoll(handle: PollHandle): void {
  if (typeof handle === "function") {
    handle();
  } else if (handle && typeof handle.stop === "function") {
    handle.stop();
  }
}

function isQuietMutation(mutation: MutationRecord): boolean {
  return [...mutation.addedNodes, ...mutation.removedNodes].every(
    (node) => node.nodeType !== 1 || Boolean((node as Element).closest?.(CARD_SKIP_SELECTOR)),
  );
}

function sameFile(value: string | undefined): string {
  let path = (value ?? "").trim();
  if (path.startsWith("file://")) {
    try {
      path = decodeURIComponent(new URL(path).pathname);
    } catch {
      return path;
    }
  }
  path = path.replace(/\\/g, "/").replace(/^\/(?=[a-z]:\/)/i, "");
  return /^[a-z]:\//i.test(path) ? path.toLowerCase() : path;
}

export function installArtifacts(
  options: InstallArtifactsOptions = {},
): ArtifactsBootHandle | null {
  const target =
    options.win ?? (typeof window === "undefined" ? undefined : (window as unknown as BootWindow));
  if (!target) {
    return null;
  }
  const win: BootWindow = target;
  if (win["PinkieArtifacts"]) {
    return null;
  }
  const doc = options.doc ?? win.document;
  const pollIntervalMs = options.pollIntervalMs ?? DEFAULT_POLL_MS;

  const ctx: ArtifactHostContext = createArtifactHostContext(
    options.request ? { win, doc, request: options.request } : { win, doc },
  );
  const view = createArtifactLibraryView(ctx);
  const readPreview = createArtifactPreviewReader(ctx);
  const shortcuts = createShortcutsController(ctx);

  let disposed = false;
  let cardsFrame = 0;
  const timers = new Set<number>();
  let cardData: CardData = { key: "", at: 0, items: [], loading: null };

  const currentKey = (): string => String(ctx.currentKey() || "");
  const readPane = (): PaneLike | null => {
    const pane =
      doc.querySelector<PaneLike>("openclaw-chat-pane[active]") ??
      doc.querySelector<PaneLike>("openclaw-chat-pane");
    const key = pane?.state?.sessionKey;
    return key && key !== currentKey() ? null : pane;
  };

  function el<K extends keyof HTMLElementTagNameMap>(
    tag: K,
    className: string,
    text?: string,
  ): HTMLElementTagNameMap[K] {
    const node = doc.createElement(tag);
    node.className = className;
    if (text !== undefined) {
      node.textContent = text;
    }
    return node;
  }

  function button(
    label: string,
    className: string,
    onClick: () => void,
    text: string,
  ): HTMLButtonElement {
    const node = el("button", className, text);
    node.type = "button";
    node.title = label;
    node.setAttribute("aria-label", label);
    node.addEventListener("click", onClick);
    return node;
  }

  // ---------- W3 file cards under the turn that made them ----------
  async function loadCards(force = false): Promise<CardData> {
    const key = currentKey();
    if (!key || /:subagent:/i.test(key)) {
      cardData = { key, at: Date.now(), items: [], loading: null };
      return cardData;
    }
    if (!force && cardData.key === key && Date.now() - cardData.at < CARD_TTL_MS) {
      return cardData;
    }
    if (cardData.loading && cardData.key === key) {
      return cardData.loading;
    }
    const pending: CardData = { key, at: 0, items: [], loading: null };
    cardData = pending;
    pending.loading = (async () => {
      try {
        const result: unknown = await ctx.rpcOk(
          "pinkie.artifacts.list",
          { sessionKey: key, mode: "all", limit: 200 },
          CARD_LIST_TIMEOUT_MS,
        );
        if (cardData === pending && currentKey() === key) {
          cardData = { key, at: Date.now(), items: readItems(result), loading: null };
        }
      } catch {
        if (cardData === pending && currentKey() === key) {
          cardData = { key, at: Date.now(), items: [], loading: null };
        }
      }
      return cardData;
    })();
    return pending.loading;
  }

  function fileCard(item: CardItem, version: CardVersion): HTMLDivElement {
    const card = el("div", "pinkie-file-card");
    card.dataset["artifactId"] = item.id;
    card.dataset["path"] = item.path;
    const visual = el("span", "pinkie-file-card__icon");
    visual.append(ctx.icon(item.kind ?? ""));
    const info = el("span", "pinkie-file-card__info");
    const name = el("button", "pinkie-file-card__name", item.title);
    name.type = "button";
    name.title = "在作品库里看这个版本";
    const openViewer = () => void view.openViewer(item.id, { v: version.v }).catch(() => {});
    name.addEventListener("click", openViewer);
    const versionIndex = (item.versions ?? []).findIndex((entry) => entry.v === version.v) + 1;
    const meta = el(
      "span",
      "pinkie-file-card__meta",
      formatArtifactSize(version.size) + ((item.total ?? 0) > 1 ? ` · 版本 ${versionIndex}` : ""),
    );
    info.append(name, meta);
    const actions = el("span", "pinkie-file-card__actions");
    const revealText = ctx.revealLabel();
    const preview =
      item.kind === "html" ||
      item.kind === "image" ||
      Boolean(artifactOutputPreview(win)?.isDocument?.(item.path));
    const verb = preview ? "预览" : "打开";
    const open = button(
      `${verb} ${item.title}`,
      "pinkie-file-card__btn",
      () => {
        if (preview) {
          openViewer();
        } else if (artifactCanOpen(win, item.path)) {
          void ctx.openFile(item.path);
        } else {
          void ctx.revealFile(item.path);
        }
      },
      verb,
    );
    const reveal = button(
      `${revealText} ${item.title}`,
      "pinkie-file-card__btn",
      () => {
        void Promise.resolve(ctx.revealFile(item.path)).catch(() => {});
      },
      revealText,
    );
    if (!item.exists) {
      open.disabled = !preview || !version.snapshot;
      reveal.disabled = true;
      meta.textContent += " · 原文件已不在";
    }
    actions.append(open, reveal);
    card.append(visual, info, actions);
    artifactOutputPreview(win)?.mountCard?.(card, item, version, openViewer, readPreview);
    return card;
  }

  function collectTurns(groups: Element[], history: unknown[]): CardTurn[] {
    const helpers = readMessageActions(win);
    // Turns: each user group with its timestamp, then the last assistant group before the next user group.
    const turns: CardTurn[] = [];
    for (const group of groups) {
      if (group.classList.contains("user")) {
        const bubble = group.querySelector<HTMLElement>(".chat-bubble[data-message-id]");
        const entry = bubble ? helpers?.historyItem?.(bubble.dataset["messageId"], history) : null;
        const at =
          Number(entry?.timestamp) ||
          Date.parse(group.querySelector("time[datetime]")?.getAttribute("datetime") || "") ||
          0;
        turns.push({ at, reply: null });
        continue;
      }
      const turn = turns.at(-1);
      if (!turn || !group.classList.contains("assistant")) {
        continue;
      }
      // The answer right after the work card owns the files: replies that a late
      // background notice woke up come after it and must not pull the cards down.
      // Later small cards (a late notice's reply) never move the files off the answer they belong to.
      if (group.classList.contains("chat-group--process")) {
        if (!(turn.afterCard && turn.reply)) {
          turn.reply = null;
          turn.afterCard = true;
        }
        continue;
      }
      if (group.classList.contains("chat-group--learning")) {
        continue;
      }
      if (group.querySelector(".chat-bubble.streaming")) {
        turn.streaming = true;
        continue;
      }
      if (!(turn.afterCard && turn.reply)) {
        turn.reply = group;
      }
    }
    return turns;
  }

  function placeCards(
    turns: CardTurn[],
    groups: Element[],
  ): Map<Element, Map<string, { item: CardItem; version: CardVersion }>> {
    const placements = new Map<Element, Map<string, { item: CardItem; version: CardVersion }>>();
    for (const item of cardData.items) {
      for (const version of item.versions ?? []) {
        if (version.sessionKey && version.sessionKey !== cardData.key) {
          continue;
        }
        if (!version.sessionKey && item.sessionKey !== cardData.key) {
          continue;
        }
        let turn: CardTurn | null = null;
        for (const candidate of turns) {
          if (candidate.at && candidate.at <= version.ts) {
            turn = candidate;
          }
        }
        if (!turn && version.v === item.version) {
          const found = artifactOutputPreview(win)?.findTurn?.(groups, item);
          if (found) {
            turn = { at: 0, reply: found.reply };
          }
        }
        if (!turn?.reply || turn.streaming) {
          continue;
        }
        const list =
          placements.get(turn.reply) ?? new Map<string, { item: CardItem; version: CardVersion }>();
        list.set(item.id, { item, version });
        placements.set(turn.reply, list);
      }
    }
    return placements;
  }

  function paintCards(): void {
    const pane = readPane();
    const thread =
      pane?.querySelector(".chat-thread-inner") ?? pane?.querySelector(".chat-thread") ?? null;
    const history = pane?.state?.chatMessages;
    if (!thread || !Array.isArray(history) || cardData.key !== currentKey()) {
      const stale = thread
        ? thread.querySelectorAll(":scope > .pinkie-file-cards")
        : doc.querySelectorAll(".pinkie-file-cards");
      for (const node of stale) {
        node.remove();
      }
      markCarded(thread, new Set());
      return;
    }
    const groups = [...thread.children].filter((node) => node.classList.contains("chat-group"));
    const placements = placeCards(collectTurns(groups, history), groups);
    const keep = new Set<Element>();
    const carded = new Set<Element>();
    for (const [reply, entries] of placements) {
      const bridge = artifactOutputPreview(win);
      if (bridge?.mountExisting) {
        bridge.mountExisting(
          reply,
          entries,
          (id, viewerOptions) => view.openViewer(id, viewerOptions),
          readPreview,
        );
      } else {
        // Without the preview bridge, avoid duplicates under an existing delivery.
        for (const [id, { item }] of entries) {
          if (
            [...reply.querySelectorAll<HTMLElement>(".laolao-delivery-card")].some(
              (card) => card.dataset["laolaoMaterialPath"] === item.path,
            )
          ) {
            entries.delete(id);
          }
        }
      }
      if (!entries.size) {
        continue;
      }
      for (const node of attachmentsOfTurn(reply, entries)) {
        carded.add(node);
      }
      const signature = JSON.stringify(
        [...entries.values()].map(({ item, version }) => [
          item.id,
          item.path,
          item.title,
          item.kind,
          version.v,
          version.size,
          version.snapshot,
          (item.versions ?? []).findIndex((entry) => entry.v === version.v),
          item.exists,
          item.total,
        ]),
      );
      const sibling = reply.nextElementSibling;
      let host =
        sibling instanceof HTMLElement && sibling.classList.contains("pinkie-file-cards")
          ? sibling
          : null;
      if (!host || host.dataset["signature"] !== signature) {
        const next = el("div", "pinkie-file-cards");
        next.dataset["signature"] = signature;
        next.setAttribute("aria-label", "这一轮做出的文件");
        // By name, numbers in order (01, 02 … 10): files written in one batch share a timestamp.
        const ordered = [...entries.values()].toSorted((a, b) =>
          String(a.item.title).localeCompare(String(b.item.title), "zh-Hans-CN", { numeric: true }),
        );
        for (const { item, version } of ordered) {
          next.append(fileCard(item, version));
        }
        if (host) {
          host.replaceWith(next);
        } else {
          reply.after(next);
        }
        host = next;
      }
      keep.add(host);
    }
    for (const node of thread.querySelectorAll(":scope > .pinkie-file-cards")) {
      if (!keep.has(node)) {
        node.remove();
      }
    }
    markCarded(thread, carded);
  }

  /** 这一轮气泡里，和下面预览卡是同一个文件的附件（附件条、大图、播放器）。 */
  function attachmentsOfTurn(
    reply: Element,
    entries: Map<string, { item: CardItem }>,
  ): HTMLElement[] {
    const paths = new Set([...entries.values()].map(({ item }) => sameFile(item.path)));
    const found: HTMLElement[] = [];
    for (let node: Element | null = reply; node; node = node.previousElementSibling) {
      if (!node.classList.contains("chat-group")) {
        continue;
      }
      if (node.classList.contains("user")) {
        break;
      }
      for (const attachment of node.querySelectorAll<HTMLElement>("[data-pk-attachment-path]")) {
        if (paths.has(sameFile(attachment.dataset["pkAttachmentPath"]))) {
          found.push(attachment);
        }
      }
    }
    return found;
  }

  // 一个文件只画一次：有预览卡的藏掉气泡里那份，卡没了就放回来。
  function markCarded(thread: Element | null, carded: Set<Element>): void {
    for (const node of thread?.querySelectorAll("[data-pk-attachment-path]") ?? []) {
      node.toggleAttribute("data-pk-carded", carded.has(node));
    }
  }

  function scheduleCards(force = false): void {
    if (disposed) {
      return;
    }
    if (force) {
      cardData.at = 0;
    }
    if (cardsFrame) {
      return;
    }
    cardsFrame = win.requestAnimationFrame(() => {
      cardsFrame = 0;
      if (disposed) {
        return;
      }
      void loadCards()
        .then(() => {
          if (!disposed) {
            paintCards();
          }
        })
        .catch(() => {});
    });
  }

  function later(fn: () => void, ms: number): void {
    const id = win.setTimeout(() => {
      timers.delete(id);
      fn();
    }, ms);
    timers.add(id);
  }

  const onGatewayEvent = (event: Event): void => {
    const detail = (event as CustomEvent<unknown>).detail as
      | { event?: unknown; payload?: { state?: unknown; sessionKey?: unknown } | null }
      | null
      | undefined;
    const payload = detail?.payload;
    if (
      detail?.event === "chat" &&
      payload?.state === "final" &&
      payload.sessionKey === currentKey()
    ) {
      later(() => scheduleCards(true), FINAL_REFRESH_DELAY_MS);
    }
  };
  win.addEventListener("pinkie:gateway-event", onGatewayEvent);

  // ---------- paint loop ----------
  const domWatch = readDomWatch(win);
  const observer =
    domWatch?.createObserver?.((mutations) => {
      if (mutations.every(isQuietMutation)) {
        return;
      }
      scheduleCards();
    }) ?? null;

  let startPending = false;
  const start = (): void => {
    startPending = false;
    if (disposed) {
      return;
    }
    if (doc.body) {
      observer?.watch(doc.body, { childList: true });
    }
    scheduleCards(true);
  };
  if (doc.body) {
    start();
  } else {
    startPending = true;
    doc.addEventListener("DOMContentLoaded", start, { once: true });
  }

  let lastKey = "";
  const tick = (): void => {
    const key = currentKey();
    if (key !== lastKey) {
      lastKey = key;
      scheduleCards(true);
    } else {
      scheduleCards();
    }
  };
  let pollHandle: PollHandle = null;
  let intervalId = 0;
  if (domWatch?.poll) {
    pollHandle = domWatch.poll(tick, pollIntervalMs);
  } else {
    intervalId = win.setInterval(tick, pollIntervalMs);
  }

  const publicApi: Readonly<PinkieArtifactsApi> = Object.freeze({
    open: view.openLibrary,
    close: view.closeLibrary,
    openViewer: view.openViewer,
    openProjectSettings: (name: string, folder?: string) =>
      openProjectSettingsDialog(ctx, name, folder),
    openShortcuts: shortcuts.open,
    shortcutGroups: () => buildShortcutGroups(ctx),
    refreshCards: () => scheduleCards(true),
    get library() {
      return view.getLibrary();
    },
  });
  win["PinkieArtifacts"] = publicApi;

  const dispose = (): void => {
    if (disposed) {
      return;
    }
    disposed = true;
    win.removeEventListener("pinkie:gateway-event", onGatewayEvent);
    if (startPending) {
      startPending = false;
      doc.removeEventListener("DOMContentLoaded", start);
    }
    observer?.stop?.();
    observer?.disconnect?.();
    stopPoll(pollHandle);
    pollHandle = null;
    if (intervalId) {
      win.clearInterval(intervalId);
      intervalId = 0;
    }
    if (cardsFrame) {
      win.cancelAnimationFrame(cardsFrame);
      cardsFrame = 0;
    }
    for (const id of timers) {
      win.clearTimeout(id);
    }
    timers.clear();
    shortcuts.dispose();
    readPreview.dispose();
    view.dispose();
    closeProjectSettingsDialog(doc);
    if (win["PinkieArtifacts"] === publicApi) {
      delete win["PinkieArtifacts"];
    }
  };

  return { publicApi, dispose };
}
