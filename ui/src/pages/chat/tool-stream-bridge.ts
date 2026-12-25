import {
  resolveToolRowKind,
  shouldShowToolLiveBadge,
  summarizeToolKinds,
  TOOL_KIND_LABELS,
} from "./tool-stream-display.ts";

type ToolStreamBridge = Readonly<{
  KIND_CN: typeof TOOL_KIND_LABELS;
  refresh: () => void;
}>;

// Keep owner identity on the API object rather than in a module-local cache:
// a hot reload must not mistake the already-installed native owner for legacy.
const nativeOwner = Symbol.for("cle.tool-stream.native-owner");
const key = "__laolaoToolStream";

/** A reader may still use the legacy API. Only a real legacy writer owns DOM
 * decoration; the native bridge must never cause native rows to yield. */
export function hasLegacyToolStreamOwner(win: Window): boolean {
  const current = Reflect.get(win, key);
  return Boolean(
    current && (typeof current !== "object" || Reflect.get(current, nativeOwner) !== true),
  );
}

type ActiveRuns = { has(sessionKey: string): boolean; get(sessionKey: string): unknown };
type ChatPane = HTMLElement & {
  requestUpdate?: () => void;
  state?: { chatRunStatus?: unknown; chatStream?: unknown };
};

function isActiveRuns(value: unknown): value is ActiveRuns {
  return (
    value !== null &&
    typeof value === "object" &&
    typeof Reflect.get(value, "has") === "function" &&
    typeof Reflect.get(value, "get") === "function"
  );
}

/** An independent compatibility group has no Lit run state of its own. Read
 * the existing session-scoped bridge, then the same DOM/state fallbacks as the
 * original injection. An explicit false for this session is authoritative. */
function compatibilityRunActive(win: Window): boolean {
  const sessionKey = new URLSearchParams(win.location.search).get("session") || "";
  const knownRuns: unknown = Reflect.get(win, "__pinkieActiveChatRuns");
  if (sessionKey && isActiveRuns(knownRuns) && knownRuns.has(sessionKey)) {
    return knownRuns.get(sessionKey) === true;
  }
  if (win.document.querySelector(".chat-send-btn--stop")) {
    return true;
  }
  const state = win.document.querySelector<ChatPane>("openclaw-chat-pane")?.state;
  return Boolean(
    state &&
    (state.chatRunStatus === "running" || state.chatRunStatus === "streaming" || state.chatStream),
  );
}

/** The public refresh API also serves hosts presenting the original activity
 * markup outside the Lit chat pane. Project into the current expanded group
 * only; do not own Lit rows, scan historical tool bodies, poll or toggle the
 * disclosure. Track just our last projection so closing it or replacing its
 * rows releases stale decorations without a second document walk. */
function createCompatibilityProjection(win: Window): () => void {
  const doc = win.document;
  let decorations = new Set<Element>();
  let activeRows = new Set<Element>();

  function reconcile(next: Set<Element>, nextActive: Set<Element>): void {
    for (const node of decorations) {
      if (!next.has(node)) {
        node.remove();
      }
    }
    for (const row of activeRows) {
      if (!nextActive.has(row)) {
        row.classList.remove("laolao-tool-active");
      }
    }
    decorations = next;
    activeRows = nextActive;
  }

  return () => {
    const next = new Set<Element>();
    const nextActive = new Set<Element>();
    const groups = doc.querySelectorAll(".chat-activity-group");
    const group = groups.item(groups.length - 1);
    if (!group || group.closest("openclaw-chat-pane")) {
      reconcile(next, nextActive);
      return;
    }
    const summary = group.querySelector(":scope > .chat-activity-group__summary");
    if (!group.classList.contains("is-open") && summary?.getAttribute("aria-expanded") !== "true") {
      reconcile(next, nextActive);
      return;
    }
    const body = group.querySelector(":scope > .chat-activity-group__body");
    // A detached Lit render (e.g. embedded in a host other than the custom
    // element) may already own these decorations. Never add a second set.
    if (
      !body ||
      body.querySelector(".chat-tool-dot, .chat-tool-live-badge, .chat-tool-stream-footer")
    ) {
      reconcile(next, nextActive);
      return;
    }
    const rows = Array.from(body.querySelectorAll(".chat-tool-msg-summary")).filter(
      (row) => row.closest(".chat-activity-group") === group,
    );
    if (rows.length === 0) {
      reconcile(next, nextActive);
      return;
    }
    const active = compatibilityRunActive(win);
    const kinds = rows.map((row, index) => {
      const kind = resolveToolRowKind(
        row.getAttribute("data-tool-kind"),
        row.querySelector(".chat-tool-msg-summary__label")?.textContent || "",
      );
      // Keep original compatibility-class contracts for independent DOM
      // readers. The native stylesheet already supplies these exact styles.
      let dot = row.querySelector(":scope > .laolao-tool-dot");
      if (!dot) {
        dot = doc.createElement("span");
        dot.className = "laolao-tool-dot";
        dot.setAttribute("aria-hidden", "true");
        row.insertBefore(
          dot,
          row.querySelector(":scope > .chat-tool-msg-summary__icon") ?? row.firstChild,
        );
      }
      if (dot.getAttribute("data-kind") !== kind.kind) {
        dot.setAttribute("data-kind", kind.kind);
      }
      next.add(dot);

      const live = shouldShowToolLiveBadge(index, rows.length, true, active);
      let badge = row.querySelector(":scope > .laolao-tool-live-badge");
      if (live) {
        if (!badge) {
          badge = doc.createElement("span");
          badge.className = "laolao-tool-live-badge";
          row.insertBefore(badge, row.firstChild);
        }
        if (badge.textContent !== "进行中") {
          badge.textContent = "进行中";
        }
        next.add(badge);
        nextActive.add(row);
      } else {
        badge?.remove();
      }
      row.classList.toggle("laolao-tool-active", live);
      return kind;
    });

    const text = summarizeToolKinds(kinds, { active }).text;
    let footer = body.querySelector(":scope > .laolao-tool-stream-footer");
    if (!footer) {
      footer = doc.createElement("div");
      footer.className = "laolao-tool-stream-footer";
      body.append(footer);
    }
    footer.classList.toggle("laolao-tool-stream-footer--live", active);
    if (footer.textContent !== text) {
      footer.textContent = text;
    }
    next.add(footer);
    reconcile(next, nextActive);
  };
}

export function installToolStreamBridge(win: Window): void {
  if (Reflect.get(win, key) !== undefined) {
    return;
  }
  let pending = false;
  const refreshCompatibility = createCompatibilityProjection(win);
  const bridge: ToolStreamBridge = {
    KIND_CN: Object.freeze({ ...TOOL_KIND_LABELS }),
    refresh() {
      if (pending || Reflect.get(win, key) !== bridge) {
        return;
      }
      pending = true;
      // Coalesce callers like the old schedule(). Lit owns its rows and
      // disclosure; independently hosted compatibility markup has its own
      // bounded projection. Neither path polls or clicks summaries.
      win.setTimeout(() => {
        pending = false;
        if (Reflect.get(win, key) !== bridge) {
          return;
        }
        for (const pane of win.document.querySelectorAll<ChatPane>("openclaw-chat-pane")) {
          pane.requestUpdate?.();
        }
        // A host callback can synchronously install a legacy reader/writer.
        // Re-check ownership after requests to external pane hosts.
        if (Reflect.get(win, key) === bridge) {
          refreshCompatibility();
        }
      }, 80);
    },
  };
  Object.defineProperty(bridge, nativeOwner, { value: true });
  Object.freeze(bridge);
  try {
    Reflect.set(win, key, bridge);
  } catch {
    // An immutable compatibility slot remains owned by its host.
  }
}
