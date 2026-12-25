/**
 * K6-9 session-board controller: mounts the pure engine
 * (`session-board-data.ts`) onto the Control UI sidebar.
 *
 * Replaces the legacy `laolao-session-board.js` injection:
 *   - the sidebar "在跑 N" pill (shown before the new-session control),
 *   - the slide-out "在跑的会话" panel (pinkie skin),
 *   - the Metre "全部会话" block, painted into `window.__pinkieMetreBoard`
 *     (the Metre console is still an injection until its own K6 block lands).
 *
 * The engine only reads the list while the board is open; the closed-board pill
 * number comes from `refreshBadge()` at most once every 5 seconds.
 */
import { html, nothing, render, type TemplateResult } from "lit";
import { live as liveAttribute } from "lit/directives/live.js";
import type { SessionBoard, SessionBoardView } from "./session-board-data.ts";
import { createSessionBoardSource, type SessionBoardClient } from "./session-board-source.ts";
import {
  formatSessionBoardCost,
  renderSessionBoardList,
  summarizeSessionBoard,
  type SessionBoardSkin,
} from "./session-board-view.ts";

export const SESSION_BOARD_BADGE_MS = 5000;

/** The Metre console block host (still an injection): `laolao-metre-board.js`. */
export interface SessionBoardMetreHost {
  isOpen?: boolean;
  toggle?: (name: string) => void;
  fill: (name: string, node: Node) => void;
  keepPlace?: (fn: () => void) => void;
}

/** Global the Metre console injection publishes (`laolao-metre-board.js`). */
export const SESSION_BOARD_METRE_HOST_KEY = "__pinkieMetreBoard";

/**
 * Marks every node the native board draws (pill, panel host, Metre block). The legacy
 * `laolao-session-board.js` injection checks for `.pk-sb-pill[data-native]` on every
 * paint and draws nothing of its own while it is there, so the sidebar keeps one pill.
 */
export const SESSION_BOARD_NATIVE_ATTR = "data-native";

export interface SessionBoardControllerOptions {
  /** Called whenever the board's own state changed and the host must re-render. */
  requestUpdate: () => void;
  /** Current connected gateway client, or null while offline. */
  getClient: () => SessionBoardClient | null;
  /** Jumps to a session (same call the sidebar rows use). */
  openSession: (key: string) => void;
  win?: Window;
  doc?: Document;
  now?: () => number;
}

export class SessionBoardController {
  private readonly options: SessionBoardControllerOptions;
  private readonly win: Window;
  private readonly doc: Document;
  private readonly now: () => number;
  private readonly target = new EventTarget();
  private readonly board: SessionBoard;
  private readonly detailOpen = new Set<string>();
  private readonly costs = new Map<string, string>();
  private readonly usageRequests = new Map<string, symbol>();
  private view: SessionBoardView | null = null;
  private panelOpen = false;
  private unfolded = false;
  private expandedPanel = false;
  private badge: number | null = null;
  private badgeAt = 0;
  private pendingFocus = false;
  private lastFocus: Element | null = null;
  private unsubscribe: (() => void) | null = null;
  private connected: boolean | null = null;
  private cleanups: Array<() => void> = [];
  private metreNode: HTMLElement | null = null;
  private metreOwner: SessionBoardMetreHost | null = null;
  /** Portal node for the panel, appended directly to `document.body` (see `paintPanel`). */
  private panelNode: HTMLElement | null = null;

  constructor(options: SessionBoardControllerOptions) {
    this.options = options;
    this.win = options.win ?? window;
    this.doc = options.doc ?? document;
    this.now = options.now ?? Date.now;
    this.board = createSessionBoardSource({
      client: {
        request: (method, params) => {
          const client = options.getClient();
          return client
            ? client.request(method, params)
            : Promise.reject(new Error("gateway unavailable"));
        },
      },
      target: this.target,
      nativeBridge: { openSession: (key) => options.openSession(key) },
      now: this.now,
    });
  }

  // ---------- lifecycle ----------

  attach(): void {
    if (this.unsubscribe) {
      return;
    }
    this.unsubscribe = this.board.subscribe((next) => this.onView(next));
    this.view = this.board.view();
    const listen = (type: string, fn: EventListener, capture = false) => {
      this.win.addEventListener(type, fn, capture);
      this.cleanups.push(() => this.win.removeEventListener(type, fn, capture));
    };
    listen("laolao:sessions-changed", () => {
      this.target.dispatchEvent(new Event("laolao:sessions-changed"));
      this.readBadge();
    });
    listen("laolao:modechange", () => {
      if (this.skin() === "metre") {
        this.close(false);
      }
      this.options.requestUpdate();
    });
    listen("pinkie:metre-board-open", () => {
      this.board.start().catch(() => {});
      this.view = this.board.view();
      this.paintMetre();
    });
    listen("pinkie:metre-board-closed", () => {
      this.metreOwner = null;
      this.unfolded = false;
      if (!this.panelOpen) {
        this.resetDetails();
        this.board.stop();
      }
    });
    listen("resize", () => {
      if (this.panelOpen) {
        this.options.requestUpdate();
      }
    });
    // Capture phase so a click anywhere else closes the panel before it acts.
    this.doc.addEventListener("click", this.onDocumentClick, true);
    this.cleanups.push(() => this.doc.removeEventListener("click", this.onDocumentClick, true));
  }

  detach(): void {
    this.unsubscribe?.();
    this.unsubscribe = null;
    for (const cleanup of this.cleanups.splice(0)) {
      cleanup();
    }
    // stop(), not dispose(): the sidebar can re-attach, and dispose() would drop the
    // engine's own listeners on the private event target.
    this.board.stop();
    this.panelOpen = false;
    this.expandedPanel = false;
    this.resetDetails();
    this.panelNode?.remove();
    this.panelNode = null;
    this.metreNode = null;
    this.metreOwner = null;
  }

  /** Forwards a raw gateway event frame to the engine. */
  handleGatewayEvent(event: unknown): void {
    this.target.dispatchEvent(new CustomEvent("pinkie:gateway-event", { detail: event }));
  }

  /** Gateway connection state; the engine marks itself offline / refreshes on change. */
  handleConnection(connected: boolean): void {
    const previous = this.connected;
    this.connected = connected;
    if (previous === connected) {
      return;
    }
    if (previous === true && !connected) {
      this.target.dispatchEvent(new Event("pinkie:sidebar-gateway-lost"));
    } else if (connected) {
      if (previous === false) {
        this.target.dispatchEvent(new Event("pinkie:sidebar-gateway-ready"));
      }
      this.readBadge();
    }
    this.paintPanel();
    this.options.requestUpdate();
  }

  /** The sidebar's own session list changed: refresh the closed-board number. */
  noteSessionsChanged(): void {
    this.readBadge();
  }

  // ---------- state ----------

  skin(): SessionBoardSkin {
    return this.doc.documentElement.getAttribute("data-laolao-mode") === "metre"
      ? "metre"
      : "pinkie";
  }

  isOpen(): boolean {
    return this.panelOpen;
  }

  private metreHost(): SessionBoardMetreHost | undefined {
    return (this.win as unknown as Record<string, SessionBoardMetreHost | undefined>)[
      SESSION_BOARD_METRE_HOST_KEY
    ];
  }

  private metreShown(): boolean {
    return Boolean(this.metreHost()?.isOpen) && this.skin() === "metre";
  }

  private onView(next: SessionBoardView): void {
    this.view = next;
    if (this.panelOpen || this.metreShown()) {
      this.badge = null;
    }
    this.paintMetre();
    this.paintPanel();
    this.options.requestUpdate();
  }

  private readBadge(): void {
    if (this.panelOpen || this.metreShown() || this.now() - this.badgeAt < SESSION_BOARD_BADGE_MS) {
      return;
    }
    if (!this.options.getClient()) {
      return;
    }
    this.badgeAt = this.now();
    this.board.refreshBadge().then(
      (n) => {
        if (Number.isFinite(n)) {
          this.badge = n;
          this.options.requestUpdate();
        }
      },
      () => {},
    );
  }

  // ---------- open / close ----------

  open(): boolean {
    if (this.skin() === "metre") {
      return false;
    }
    this.lastFocus = this.doc.activeElement;
    this.panelOpen = true;
    this.pendingFocus = true;
    this.board.start().catch(() => {});
    this.view = this.board.view() ?? this.view;
    this.paintPanel();
    this.options.requestUpdate();
    return true;
  }

  close(restore = true): void {
    if (!this.panelOpen) {
      return;
    }
    this.panelOpen = false;
    this.expandedPanel = false;
    this.pendingFocus = false;
    if (!this.metreShown()) {
      this.resetDetails();
      this.board.stop();
    }
    this.paintPanel();
    this.options.requestUpdate();
    if (restore) {
      (this.lastFocus as HTMLElement | null)?.focus?.({ preventScroll: true });
    }
  }

  toggle(): boolean {
    if (this.panelOpen) {
      this.close();
      return false;
    }
    return this.open();
  }

  private readonly onDocumentClick = (event: Event) => {
    if (!this.panelOpen) {
      return;
    }
    const target = event.target instanceof Element ? event.target : null;
    if (target && !target.closest(".pk-sb-panel, .pk-sb-pill")) {
      this.close(false);
    }
  };

  // ---------- pill ----------

  renderPill(): TemplateResult | typeof nothing {
    if (!this.options.getClient() && !this.panelOpen) {
      return nothing;
    }
    const view = this.view;
    const skin = this.skin();
    const live =
      view?.running ??
      (view?.rows ?? []).filter(
        (r) => r.state === "run" || r.state === "queued" || r.state === "ask",
      ).length;
    const closed = !(this.panelOpen || this.metreShown() || this.badge == null);
    const n = closed ? this.badge : live;
    const ask = (view?.rows ?? []).some((r) => r.state === "ask");
    const tip = summarizeSessionBoard(closed ? { running: this.badge ?? 0, rows: [] } : view, skin);
    const hidden = !((n ?? 0) > 0) && !this.panelOpen;
    // The sidebar owns a mutable tooltip cache. Compare against the actual
    // attribute, not Lit’s last committed value, to repair stale cache text
    // without reintroducing a title removed by the custom tooltip owner.
    return html`<button
      type="button"
      class="pk-sb-pill"
      data-native="1"
      ?hidden=${hidden}
      data-skin=${skin}
      data-ask=${ask ? "1" : "0"}
      aria-expanded=${String(this.panelOpen)}
      title=${tip}
      data-pinkie-tooltip=${liveAttribute(tip)}
      @click=${() => (skin === "metre" ? this.metreHost()?.toggle?.("all") : this.toggle())}
    >
      在跑 ${n || 0}
    </button>`;
  }

  // ---------- panel (pinkie skin) ----------

  /**
   * The panel template. Painted onto a portal node on `document.body` by `paintPanel`
   * rather than returned into the host's own `render()`: the panel is `position:
   * fixed`, and mounting it inside `<aside class="sidebar">` would resolve that fixed
   * positioning against the sidebar's own box once `backdrop-filter` gives the sidebar
   * a containing block (same rule as `transform`), clipping the panel to the sidebar's
   * `overflow: hidden` bounds instead of floating over the page. Portaling it keeps the
   * panel correct without depending on the sidebar's own styling.
   */
  private panelTemplate(): TemplateResult {
    return html`<section
      class="pk-sb-panel"
      role="dialog"
      aria-label="在跑的会话"
      @keydown=${(event: KeyboardEvent) => {
        if (event.key === "Escape") {
          event.stopPropagation();
          this.close();
        }
      }}
    >
      <header class="pk-sb-head">
        <h3>在跑的会话</h3>
        <span class="pk-sb-sum">${summarizeSessionBoard(this.view, "pinkie")}</span>
        <button type="button" class="pk-sb-close" aria-label="收起" @click=${() => this.close()}>
          ×
        </button>
      </header>
      <div
        class="pk-sb-body"
        @click=${(event: MouseEvent) => this.onListClick(event, true)}
        @keydown=${(event: KeyboardEvent) => this.onListKeydown(event, true)}
      >
        ${renderSessionBoardList(
          this.expandedPanel ? this.board.view({ allRows: true }) : this.view,
          {
            skin: "pinkie",
            now: this.now(),
            cross: this.doc.documentElement.getAttribute("data-laolao-mode") || "",
            detailOpen: this.detailOpen,
            costs: this.costs,
            expandedPanel: this.expandedPanel,
          },
        )}
      </div>
    </section>`;
  }

  /** Mounts/updates/unmounts the panel's `document.body` portal node. */
  private paintPanel(): void {
    if (!this.panelOpen) {
      this.panelNode?.remove();
      return;
    }
    if (!this.panelNode) {
      this.panelNode = this.doc.createElement("div");
      this.panelNode.className = "pk-sb-panel-host";
      this.panelNode.setAttribute(SESSION_BOARD_NATIVE_ATTR, "1");
    }
    if (!this.panelNode.isConnected) {
      this.doc.body.append(this.panelNode);
    }
    render(this.panelTemplate(), this.panelNode);
  }

  /**
   * After the host rendered: places the open panel next to the sidebar (clear of the
   * desktop shell's window controls / drag strip / top bar) and takes pending focus.
   */
  layout(root: ParentNode): void {
    if (!this.panelOpen) {
      return;
    }
    const panel = this.panelNode?.querySelector<HTMLElement>(".pk-sb-panel");
    if (!panel) {
      return;
    }
    const side = root.querySelector<HTMLElement>("aside.sidebar")?.getBoundingClientRect();
    const left = Math.round(side && side.width > 0 ? side.right : 0);
    panel.style.setProperty("--pk-sb-left", `${left}px`);
    const box = panel.getBoundingClientRect();
    const over = [
      this.doc.getElementById("pinkie-native-window-controls"),
      this.doc.getElementById("pinkie-native-drag-strip"),
      this.doc.querySelector(".topbar"),
    ]
      .map((node) => node?.getBoundingClientRect())
      .filter(
        (rect): rect is DOMRect =>
          Boolean(rect) &&
          rect!.height > 0 &&
          rect!.height <= 80 &&
          rect!.top < 80 &&
          rect!.left < box.right &&
          rect!.right > box.left,
      );
    panel.style.setProperty(
      "--pk-sb-top",
      `${over.length ? Math.ceil(Math.max(...over.map((rect) => rect.bottom))) + 8 : 12}px`,
    );
    if (this.pendingFocus) {
      this.pendingFocus = false;
      (
        panel.querySelector<HTMLElement>(".pk-sb-row") ??
        panel.querySelector<HTMLElement>(".pk-sb-close")
      )?.focus({
        preventScroll: true,
      });
    }
  }

  // ---------- Metre "全部会话" block ----------

  private paintMetre(focusFold = false): void {
    const board = this.metreHost();
    if (!board || !this.metreShown()) {
      return;
    }
    if (!this.metreNode) {
      const node = this.doc.createElement("div");
      node.className = "pk-sb-metre";
      node.setAttribute(SESSION_BOARD_NATIVE_ATTR, "1");
      node.addEventListener("click", (event) => this.onListClick(event, false));
      node.addEventListener("keydown", (event) => this.onListKeydown(event, false));
      this.metreNode = node;
    }
    // Lit can reuse a row for a different session; fill() also detaches the whole list.
    // Remember the focused control's role and key before either of those changes.
    const node = this.metreNode;
    const active = this.doc.activeElement;
    const attribute =
      this.metreOwner === board && active && node.contains(active)
        ? ["data-sb-key", "data-sb-expand", "data-sb-kids", "data-sb-fold"].find((name) =>
            active.hasAttribute(name),
          )
        : undefined;
    const key = attribute && active?.getAttribute(attribute);
    this.metreOwner = board;
    const current = this.metreView();
    render(
      html`<p class="pk-sb-sum" data-skin="metre">${summarizeSessionBoard(this.view, "metre")}</p>
        ${renderSessionBoardList(current, {
          skin: "metre",
          now: this.now(),
          cross: "metre",
          detailOpen: this.detailOpen,
          costs: this.costs,
          unfolded: this.unfolded,
        })}`,
      node,
    );
    if (board.keepPlace) {
      board.keepPlace(() => board.fill("all", node));
    } else {
      board.fill("all", node);
    }
    if (
      !node.isConnected ||
      this.metreOwner !== board ||
      this.metreHost() !== board ||
      !this.metreShown()
    ) {
      return;
    }
    if (focusFold) {
      node.querySelector<HTMLElement>("[data-sb-fold]")?.focus({ preventScroll: true });
    } else if (attribute && this.doc.activeElement === this.doc.body) {
      // Never interpolate a session key into a selector or guess a neighbouring row.
      [...node.querySelectorAll<HTMLElement>(`[${attribute}]`)]
        .find((candidate) => candidate.getAttribute(attribute) === key)
        ?.focus({ preventScroll: true });
    }
  }

  private metreView(): SessionBoardView | null {
    return this.unfolded ? (this.board.view({ allRows: true }) ?? this.view) : this.view;
  }

  // ---------- list interaction ----------

  private resetDetails(): void {
    this.detailOpen.clear();
    this.costs.clear();
    this.usageRequests.clear();
  }

  private toggleDetail(key: string): void {
    if (this.detailOpen.has(key)) {
      this.detailOpen.delete(key);
      this.usageRequests.delete(key);
    } else {
      this.detailOpen.add(key);
      this.costs.delete(key);
      const request = Symbol(key);
      this.usageRequests.set(key, request);
      const settle = (cost: string) => {
        if (this.usageRequests.get(key) !== request) {
          return;
        }
        this.usageRequests.delete(key);
        this.costs.set(key, cost);
        this.refreshLists();
      };
      this.board.usage(key).then(
        (usage) => settle(formatSessionBoardCost(usage.cost)),
        () => settle("读不到"),
      );
    }
    this.refreshLists();
  }

  private refreshLists(): void {
    this.paintMetre();
    this.paintPanel();
    this.options.requestUpdate();
  }

  private onListClick(event: MouseEvent, inPanel: boolean): void {
    const t = event.target instanceof Element ? event.target : null;
    if (!t) {
      return;
    }
    const expand = t.closest<HTMLElement>("[data-sb-expand]");
    if (expand?.dataset.sbExpand) {
      this.toggleDetail(expand.dataset.sbExpand);
      return;
    }
    const kids = t.closest<HTMLElement>("[data-sb-kids]");
    if (kids?.dataset.sbKids) {
      this.board.toggleChildren(kids.dataset.sbKids);
      return;
    }
    if (t.closest("[data-sb-fold]")) {
      if (this.skin() === "metre") {
        this.unfolded = !this.unfolded;
        this.paintMetre(true);
      } else {
        this.expandedPanel = !this.expandedPanel;
        this.paintPanel();
        this.panelNode
          ?.querySelector<HTMLElement>("[data-sb-fold]")
          ?.focus({ preventScroll: true });
        this.options.requestUpdate();
      }
      return;
    }
    const row = t.closest<HTMLElement>(".pk-sb-row");
    if (row && !t.closest(".pk-sb-detail")) {
      const key = row.dataset.sbKey;
      if (key) {
        this.board.open(key);
        if (inPanel) {
          this.close(false);
        }
      }
    }
  }

  private onListKeydown(event: KeyboardEvent, inPanel: boolean): void {
    const host = event.currentTarget as HTMLElement | null;
    if (!host) {
      return;
    }
    const rows = [...host.querySelectorAll<HTMLElement>(".pk-sb-row")];
    const at = rows.indexOf(this.doc.activeElement as HTMLElement);
    const go = (i: number) => rows[Math.max(0, Math.min(rows.length - 1, i))]?.focus();
    if (event.key === "ArrowDown") {
      event.preventDefault();
      go(at + 1);
    } else if (event.key === "ArrowUp") {
      event.preventDefault();
      go(at - 1);
    } else if (event.key === "Enter" && at >= 0) {
      event.preventDefault();
      const key = rows[at].dataset.sbKey;
      if (key) {
        this.board.open(key);
        if (inPanel) {
          this.close(false);
        }
      }
    } else if (event.key === "ArrowRight" && at >= 0) {
      event.preventDefault();
      const key = rows[at].dataset.sbKey;
      if (key && !this.detailOpen.has(key)) {
        this.toggleDetail(key);
      }
    } else if (event.key === "ArrowLeft" && at >= 0) {
      event.preventDefault();
      const key = rows[at].dataset.sbKey;
      if (key && this.detailOpen.has(key)) {
        this.toggleDetail(key);
      }
    }
  }
}
