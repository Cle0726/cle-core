/**
 * K6 tool-images boot: native replacement for super-pinkie's
 * `ui/injections/laolao-tool-images.js` (PLAN 2.9, every mode).
 *
 *   ● 看了 截图 1.png        [▣][▣][▣][▣] +1  截图 1.png
 *
 * The decisions are the K6-19b pure helpers in `tool-images.ts` (`stripModel`,
 * `callIdFromMessageId`, `toolImagesRefreshDelay`, `isOpenableThumbnail`);
 * this boot is only their host: it reads `pinkie.toolTrace.list` for the
 * active session, paints the 40px strip on each process row and on the folded
 * `.cle-run` line, opens a thumbnail in the image viewer, and re-broadcasts
 * changed traces as `pinkie:tool-trace` (the stage turns 「写入」 into 「创建」
 * from it). Styles are `styles/chat/tool-images.css`.
 *
 * Inert when the legacy injection is loaded: the decision waits for
 * DOMContentLoaded (or load, for a copy evaluated after it), by which time every
 * deferred injection has already run; a "complete" document decides at once.
 * Only sessions with images subscribe to the shared DOM change batch.
 * The bridge is published on `window.Pinkie.toolImages` and, for the
 * injections that still read it (laolao-cle-stage.js, cle-core's cle-stage-boot),
 * on the injection's own name `window.__pinkieToolImages`.
 *
 * Source: ui/injections/laolao-tool-images.js + laolao-tool-images.css
 */
import type { DomWatchApi } from "../../lib/dom-watch/dom-watch-boot.ts";
import {
  callIdFromMessageId,
  isOpenableThumbnail,
  stripModel,
  toolImagesRefreshDelay,
  TOOL_IMAGES_GONE_TEXT,
  type ToolImage,
  type ToolImageStripModel,
} from "./tool-images.ts";

// The injection's bridge name: native publishes it (same object as Pinkie.toolImages)
// unless the legacy injection already owns it.
const LEGACY_TOOL_IMAGES = "__pinkieToolImages";
const LEGACY_SIDEBAR = "__laolaoSidebar";
const LEGACY_TOOL_KIND = "__pinkieToolKind";
const IMAGE_VIEWER = "__laolaoImageViewer";

const STRIP = "pinkie-tool-thumbs";
const THUMB = "pinkie-tool-thumb";
const ROW = ".chat-tool-msg-summary";
const FOLDED = ".pinkie-process .cle-run:not(.cle-plan)";

type Rpc = (method: string, params: unknown, timeoutMs: number) => Promise<unknown>;
type Timer = ReturnType<typeof setTimeout>;

export interface ToolTrace {
  created?: unknown;
  name?: unknown;
  images?: ToolImage[];
  [key: string]: unknown;
}

export interface ToolImagesBridge {
  refresh(): Promise<void>;
  paint(): void;
  stripModel: typeof stripModel;
  readonly traces: Record<string, ToolTrace>;
}

/** The globals this boot reads; `window` in production, a stub in tests. */
export interface ToolImagesTarget {
  document: Document;
  location?: { search: string };
  addEventListener(
    type: string,
    listener: EventListener,
    options?: AddEventListenerOptions | boolean,
  ): void;
  removeEventListener(
    type: string,
    listener: EventListener,
    options?: EventListenerOptions | boolean,
  ): void;
  dispatchEvent?(event: Event): boolean;
  setTimeout?: (handler: () => void, ms: number) => Timer;
  clearTimeout?: (timer: Timer) => void;
  CustomEvent?: typeof CustomEvent;
  [key: string]: unknown;
}

export interface ToolImagesBoot {
  bridge: ToolImagesBridge;
  dispose(): void;
}

function resolvePinkie(target: ToolImagesTarget): Record<string, unknown> | null {
  const existing = target.Pinkie;
  if (existing !== null && existing !== undefined && typeof existing !== "object") {
    return null;
  }
  const pinkie = (existing as Record<string, unknown> | null | undefined) ?? {};
  if (Object.hasOwn(pinkie, "toolImages")) {
    return null;
  }
  if (pinkie !== existing) {
    target.Pinkie = pinkie;
  }
  return pinkie;
}

/**
 * Installs immediately. Returns null when the legacy injection (or anything
 * else) already owns the tool image strip.
 */
export function startToolImages(target: ToolImagesTarget): ToolImagesBoot | null {
  if (Object.hasOwn(target, LEGACY_TOOL_IMAGES)) {
    return null;
  }
  const pinkie = resolvePinkie(target);
  if (!pinkie) {
    return null;
  }
  const doc = target.document;
  const later = target.setTimeout ?? ((handler, ms) => setTimeout(handler, ms));
  const cancel = target.clearTimeout ?? ((timer) => clearTimeout(timer));
  const Custom = target.CustomEvent ?? CustomEvent;

  const request = (method: string, params: Record<string, unknown>, timeoutMs = 8000) => {
    const rpc = (target[LEGACY_SIDEBAR] as { gwRequest?: Rpc } | undefined)?.gwRequest;
    return typeof rpc === "function"
      ? rpc(method, params, timeoutMs)
      : Promise.reject(new Error("gateway unavailable"));
  };
  const sessionKey = (): string =>
    new URLSearchParams(target.location?.search ?? "").get("session") || "";

  let observedSession = sessionKey();
  let revision = 0;
  const ownedCells = new WeakMap<
    HTMLElement,
    { src: string; name: string; session: string; revision: number }
  >();
  // The backend exposes only capability URLs, not filesystem paths or arbitrary resources.
  const isCapabilityUrl = (value: unknown): value is string => {
    if (
      typeof value !== "string" ||
      !/^\/pinkie-tool-image\/[^/?#]+\/[^/?#]+\?[^#]+$/.test(value)
    ) {
      return false;
    }
    try {
      const url = new URL(value, doc.baseURI);
      return (
        url.origin === new URL(doc.baseURI).origin &&
        url.pathname.startsWith("/pinkie-tool-image/") &&
        Boolean(url.searchParams.get("key"))
      );
    } catch {
      return false;
    }
  };
  let traces: Record<string, ToolTrace> = {};
  let tracesFor = "";
  const domWatch = pinkie.domWatch as Partial<DomWatchApi> | undefined;
  let rowWatch: ReturnType<DomWatchApi["watch"]> | undefined;
  let sent = new Map<string, string>();
  let imageCount = 0;
  let inflight: Promise<void> | null = null;
  let again = false;
  let timer: Timer | null = null;
  let disposed = false;

  const schedule = (ms: number): void => {
    if (timer !== null) {
      cancel(timer);
    }
    timer = later(() => {
      timer = null;
      void refresh();
    }, ms);
  };

  async function refresh(): Promise<void> {
    syncSession();
    const key = sessionKey();
    const requestRevision = revision;
    if (!key || disposed) {
      return;
    }
    if (inflight) {
      again = true;
      return inflight;
    }
    inflight = (async () => {
      try {
        const result = (await request("pinkie.toolTrace.list", { sessionKey: key })) as {
          calls?: unknown;
        } | null;
        if (key !== sessionKey() || requestRevision !== revision || disposed) {
          return;
        }
        if (tracesFor !== key) {
          sent.clear();
        }
        tracesFor = key;
        traces =
          result && result.calls && typeof result.calls === "object"
            ? (result.calls as Record<string, ToolTrace>)
            : {};
        const previous = sent;
        sent = new Map();
        let changedImages = false;
        let count = 0;
        for (const [callId, trace] of Object.entries(traces)) {
          const sig = JSON.stringify(trace);
          sent.set(callId, sig);
          const hasImages = Array.isArray(trace?.images) && trace.images.length > 0;
          if (hasImages) {
            count++;
          }
          if (previous.get(callId) === sig) {
            continue;
          }
          if (hasImages) {
            changedImages = true;
          }
          target.dispatchEvent?.(
            new Custom("pinkie:tool-trace", { detail: { callId, trace, sessionKey: key } }),
          );
        }
        const needsPaint = changedImages || imageCount !== count;
        imageCount = count;
        if (count && !rowWatch) {
          rowWatch = domWatch?.watch?.(null, onRows, { attributes: false, characterData: false });
        } else if (!count) {
          rowWatch?.disconnect();
          rowWatch = undefined;
        }
        if (needsPaint) {
          paint();
        }
      } catch {
        // Gateway not up, or an older backend without the method: no strip, no error.
      }
    })();
    try {
      await inflight;
    } finally {
      inflight = null;
      if (again) {
        again = false;
        void refresh();
      }
    }
  }

  const callIdOf = (row: Element): string => {
    const kind = target[LEGACY_TOOL_KIND] as { rowCallId?: (row: Element) => string } | undefined;
    if (typeof kind?.rowCallId === "function") {
      return kind.rowCallId(row);
    }
    const host = row.closest<HTMLElement>("[data-message-id]");
    return host ? callIdFromMessageId(host.dataset.messageId) : "";
  };

  const markGone = (cell: HTMLElement): void => {
    cell.classList.add("is-gone");
    cell.removeAttribute("role");
    cell.removeAttribute("tabindex");
    delete cell.dataset.src;
    cell.title = TOOL_IMAGES_GONE_TEXT;
    cell.textContent = TOOL_IMAGES_GONE_TEXT;
  };

  const render = (strip: HTMLElement, model: ToolImageStripModel): void => {
    strip.textContent = "";
    for (const img of model.shown) {
      const cell = doc.createElement("span");
      cell.className = THUMB;
      if (img.gone) {
        markGone(cell);
      } else {
        cell.setAttribute("role", "button");
        cell.tabIndex = 0;
        cell.title = img.name ? `看大图：${img.name}` : "看大图";
        cell.dataset.src = img.url;
        cell.dataset.name = img.name;
        const pic = doc.createElement("img");
        pic.alt = img.name;
        pic.decoding = "async";
        pic.loading = "lazy";
        // Deleted after the list was read: switch to the grey box.
        pic.addEventListener("error", () => markGone(cell), { once: true });
        ownedCells.set(cell, { src: img.url, name: img.name, session: tracesFor, revision });
        // Older gateways ignore this parameter. Only the viewer needs the original.
        pic.src = img.url + "&preview=1";
        cell.append(pic);
      }
      strip.append(cell);
    }
    if (model.more) {
      const more = doc.createElement("span");
      more.className = `${STRIP}__more`;
      more.textContent = `+${model.more}`;
      strip.append(more);
    }
    if (model.name) {
      const name = doc.createElement("span");
      name.className = `${STRIP}__name`;
      name.textContent = model.name;
      strip.append(name);
    }
  };

  const ensure = (host: Element, images: ToolImage[]): void => {
    let strip = host.querySelector<HTMLElement>(`:scope > .${STRIP}`);
    if (!images.length && !strip) {
      return;
    }
    const model = stripModel(images.filter((image) => isCapabilityUrl(image?.url)));
    if (!model.shown.length) {
      strip?.remove();
      return;
    }
    if (strip && strip.dataset.key === model.key) {
      return;
    }
    if (!strip) {
      strip = doc.createElement("span");
      strip.className = STRIP;
      host.append(strip);
    }
    strip.dataset.key = model.key;
    render(strip, model);
  };

  const paneMatches = (row: Element): boolean => {
    const pane = row.closest("openclaw-chat-pane") as {
      state?: { sessionKey?: unknown };
      sessionKey?: unknown;
    } | null;
    const paneSession = pane?.state?.sessionKey || pane?.sessionKey || "";
    // Another split pane may reuse the call id; never paint it with this session's trace.
    return !pane || paneSession === tracesFor;
  };
  const imagesOf = (row: Element): ToolImage[] => {
    if (!paneMatches(row)) {
      return [];
    }
    const trace = traces[callIdOf(row)];
    return trace && Array.isArray(trace.images) ? trace.images : [];
  };

  function addHeader(member: Element | null, folded: Set<Element>): void {
    let group = member;
    while (group?.hasAttribute("data-cle-member")) {
      group = group.previousElementSibling;
    }
    const btn = group?.querySelector(":scope > .cle-run");
    if (btn?.matches(FOLDED)) {
      folded.add(btn);
    }
  }

  function paintRows(rows: Iterable<Element>, folded: Set<Element>, incremental = false): void {
    // A row can also appear under a folded header. Resolve its timeline id once per batch.
    const resolved = new Map<Element, ToolImage[]>();
    const resolve = (row: Element) => {
      const images = resolved.get(row) ?? imagesOf(row);
      resolved.set(row, images);
      return images;
    };
    for (const row of rows) {
      const images = resolve(row);
      ensure(row, images);
      // A new text step in a long run doesn't change its image summary.
      if (incremental && images.length) {
        addHeader(row.closest(".chat-group.tool"), folded);
      }
    }
    for (const btn of folded) {
      const images: ToolImage[] = [];
      let group: Element | null = btn.parentElement;
      while (group) {
        for (const row of group.querySelectorAll(ROW)) {
          images.push(...resolve(row));
        }
        group = group.nextElementSibling;
        if (!group?.hasAttribute("data-cle-member")) {
          break;
        }
      }
      ensure(btn, images);
    }
  }

  // Timeline windows can mount after the trace arrives. Ignore streaming text and
  // our own strip writes. Never retain detached rows between shared DOM batches.
  function onRows(_nodes: Element[], batch: MutationRecord[]): void {
    if (disposed || !imageCount || tracesFor !== sessionKey()) {
      return;
    }
    const rows = new Set<Element>();
    const folded = new Set<Element>();
    const collect = (node: Element) => {
      if (node.matches(ROW)) {
        rows.add(node);
      } else if (node.matches(FOLDED)) {
        folded.add(node);
      }
    };
    for (const record of batch) {
      // The rolling history window can drop a group member without adding a row.
      for (const node of record.removedNodes) {
        if (
          node.nodeType === 1 &&
          (node as Element).hasAttribute("data-cle-member") &&
          (node as Element).querySelector("." + STRIP)
        ) {
          const previous = record.previousSibling;
          if (previous?.nodeType === 1 && previous.isConnected) {
            addHeader(previous as Element, folded);
          }
        }
      }
      for (const node of record.addedNodes) {
        if (node.nodeType !== 1 || !node.isConnected) {
          continue;
        }
        const el = node as Element;
        if (el.classList.contains(STRIP) || el.classList.contains(THUMB)) {
          continue;
        }
        collect(el);
        if (el.childElementCount) {
          el.querySelectorAll(ROW).forEach((row) => rows.add(row));
          el.querySelectorAll(FOLDED).forEach((btn) => folded.add(btn));
        }
      }
    }
    if (rows.size || folded.size) {
      paintRows(rows, folded, true);
    }
  }

  function paint(): void {
    if (syncSession() && !disposed) {
      schedule(200);
    }
    if (disposed || tracesFor !== sessionKey()) {
      return;
    }
    if (imageCount) {
      paintRows(doc.querySelectorAll(ROW), new Set(doc.querySelectorAll(FOLDED)));
    } else {
      removeStrips();
    }
  }

  function removeStrips(): void {
    for (const strip of doc.querySelectorAll(`.${STRIP}`)) {
      strip.remove();
    }
  }

  const clear = (): void => {
    revision += 1;
    sent.clear();
    traces = {};
    tracesFor = "";
    rowWatch?.disconnect();
    rowWatch = undefined;
    if (imageCount) {
      removeStrips();
    }
    imageCount = 0;
  };

  const syncSession = (): boolean => {
    const now = sessionKey();
    if (now === observedSession) {
      return false;
    }
    observedSession = now;
    clear();
    return true;
  };

  // Catch the thumbnail before the process card / tool row toggles itself.
  const openThumb = (event: Event): void => {
    const origin = event.target as Element | null;
    const cell = origin?.closest?.<HTMLElement>(`.${THUMB}`);
    if (
      !cell ||
      !isOpenableThumbnail({
        hasThumbClass: true,
        hasSrc: Boolean(cell.dataset.src),
        gone: cell.classList.contains("is-gone"),
      })
    ) {
      return;
    }
    event.preventDefault();
    event.stopImmediatePropagation();
    if (syncSession() && !disposed) {
      schedule(200);
    }
    const owned = ownedCells.get(cell);
    if (
      !owned ||
      disposed ||
      !cell.isConnected ||
      owned.revision !== revision ||
      owned.session !== sessionKey() ||
      !paneMatches(cell) ||
      owned.src !== cell.dataset.src ||
      !isCapabilityUrl(owned.src)
    ) {
      return;
    }
    const viewer = target[IMAGE_VIEWER] as
      | { open?: (src: string, alt?: string) => void }
      | undefined;
    viewer?.open?.(owned.src, owned.name);
  };
  const onClick = (event: Event): void => {
    if ((event as MouseEvent).button === 0) {
      openThumb(event);
    }
  };
  const onKeydown = (event: Event): void => {
    const key = (event as KeyboardEvent).key;
    if (key === "Enter" || key === " ") {
      openThumb(event);
    }
  };
  const onGatewayEvent = (event: Event): void => {
    const detail = (event as CustomEvent<{ event?: unknown; payload?: unknown }>).detail;
    const ms = toolImagesRefreshDelay(detail?.event, detail?.payload, sessionKey());
    if (ms > 0) {
      schedule(ms);
    }
  };
  const onSessionSelected = (): void => {
    observedSession = sessionKey();
    clear();
    schedule(300);
  };

  target.addEventListener("click", onClick, true);
  target.addEventListener("keydown", onKeydown, true);
  target.addEventListener("pinkie:gateway-event", onGatewayEvent);
  target.addEventListener("pinkie:session-selected", onSessionSelected);

  // The address bar may change session without session-selected (history, direct URL edit).
  const sessionPoll = domWatch?.poll?.(() => {
    if (syncSession()) {
      schedule(200);
    }
  }, 1000);
  schedule(800);

  const bridge: ToolImagesBridge = Object.freeze({
    refresh,
    paint,
    stripModel,
    get traces() {
      return tracesFor === sessionKey() ? traces : {};
    },
  });
  // Native installed first, so it wins: a late `Pinkie.toolImages = …` write
  // is ignored instead of throwing (see model-name-util-boot.ts, #432).
  Object.defineProperty(pinkie, "toolImages", {
    get: () => bridge,
    set: () => {},
    enumerable: true,
    configurable: false,
  });
  // kx8 ledger #916: laolao-cle-stage.js and cle-stage-boot still read
  // `window.__pinkieToolImages.traces[callId]`. Same bridge, same rule: a late
  // write (the injection's own assignment) is ignored instead of throwing.
  Object.defineProperty(target, LEGACY_TOOL_IMAGES, {
    get: () => bridge,
    set: () => {},
    enumerable: true,
    configurable: false,
  });

  return {
    bridge,
    dispose() {
      disposed = true;
      if (timer !== null) {
        cancel(timer);
        timer = null;
      }
      target.removeEventListener("click", onClick, true);
      target.removeEventListener("keydown", onKeydown, true);
      target.removeEventListener("pinkie:gateway-event", onGatewayEvent);
      target.removeEventListener("pinkie:session-selected", onSessionSelected);
      sessionPoll?.stop();
      rowWatch?.disconnect();
    },
  };
}

/**
 * Boot entry: decides once every deferred injection has run. Only "complete"
 * proves that; "interactive" can still precede them (deferred scripts run between
 * interactive and DOMContentLoaded), and a copy evaluated after DOMContentLoaded
 * would wait for it forever. So: complete decides now, otherwise the first of
 * DOMContentLoaded / load decides, once (same fix as #675 / #486).
 */
export function installToolImages(
  target: ToolImagesTarget = globalThis as unknown as ToolImagesTarget,
): void {
  const doc = target.document;
  if (!doc) {
    return;
  }
  if (doc.readyState === "complete") {
    startToolImages(target);
    return;
  }
  let decided = false;
  const decide = () => {
    if (decided) {
      return;
    }
    decided = true;
    doc.removeEventListener("DOMContentLoaded", decide);
    target.removeEventListener("load", decide);
    startToolImages(target);
  };
  doc.addEventListener("DOMContentLoaded", decide, { once: true });
  target.addEventListener("load", decide, { once: true });
}
