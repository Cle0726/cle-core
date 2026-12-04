/**
 * K6-1c Guard #4: Lit ChildPart detached-marker render self-heal.
 *
 * Ported from super-pinkie `ui/injections/laolao-resume.js` (`hasDetachedLitMarkers`
 * and `guardChatPaneRender`). When an external mutation detaches one of Lit's
 * internal `<!--lit-part-->` markers, Lit throws during `update()` and freezes
 * the chat pane. This guard detects detached markers on `update()` failure,
 * tears down and rebuilds the pane's `renderRoot` (rate-limited to avoid loops),
 * restores tail-scroll / composer focus on the next frame, and dispatches
 * `pinkie:chat-pane-rebuilt`.
 *
 * Coexistence: respects and sets `proto.__laolaoRenderGuard` so the legacy
 * injection never double-wraps the prototype. Adds zero `window.__*` globals.
 */

export const PANE_REBUILD_MIN_INTERVAL_MS = 5_000;
const MAX_LIT_PART_WALK = 20_000;

interface LitPartLike {
  _$AA?: {
    isConnected?: boolean;
    nextSibling?: { nodeType?: number } | null;
  } | null;
  _$AH?: unknown;
  _$AV?: unknown[];
  setConnected?: (isConnected: boolean) => void;
}

interface PaneRenderRootLike {
  _$litPart$?: LitPartLike;
  contains?: (node: Node | null) => boolean;
  replaceChildren: () => void;
}

interface PaneStateLike {
  sessionKey?: string;
  chatUserNearBottom?: boolean;
  chatFollowLocked?: boolean;
  scrollToBottom?: (opts?: { smooth?: boolean }) => void;
}

interface ChatPaneLike {
  renderRoot?: PaneRenderRootLike;
  renderOptions?: { renderBefore?: ChildNode | null };
  state?: PaneStateLike;
  sessionKey?: string;
}

interface GuardablePrototype {
  update?: (changed: unknown) => unknown;
  __laolaoRenderGuard?: boolean;
}

export interface GuardChatPaneRenderOptions {
  now?: () => number;
  scheduleFrame?: (cb: () => void) => void;
}

const guardedPrototypes = new WeakSet<object>();
const paneRebuildAt = new WeakMap<object, number>();

function isLitPartObject(value: unknown): value is LitPartLike {
  return value !== null && typeof value === "object";
}

function resolveSessionKey(pane: ChatPaneLike): string {
  const fromState = typeof pane.state?.sessionKey === "string" ? pane.state.sessionKey.trim() : "";
  if (fromState) {
    return fromState;
  }
  return typeof pane.sessionKey === "string" ? pane.sessionKey.trim() : "";
}

/**
 * Walks the Lit internal part tree rooted at `pane.renderRoot._$litPart$` and
 * returns `true` if any ChildPart anchor (`_$AA`) has been detached from the
 * DOM or if a primitive part's text node sibling is missing.
 */
const LIT_PART_KEY = "_$litPart$";
const LIT_ANCHOR_KEY = "_$AA";
const LIT_VALUE_KEY = "_$AH";
const LIT_PARTS_KEY = "_$AV";
const LEGACY_GUARD_KEY = "__laolaoRenderGuard";

export function hasDetachedLitMarkers(pane: unknown): boolean {
  if (pane === null || typeof pane !== "object") {
    return false;
  }
  const root = (pane as ChatPaneLike).renderRoot;
  const rootPart = root?.[LIT_PART_KEY];
  if (!isLitPartObject(rootPart)) {
    return false;
  }
  const pending: unknown[] = [rootPart];
  for (let visited = 0; pending.length > 0 && visited < MAX_LIT_PART_WALK; visited += 1) {
    const candidate = pending.pop();
    if (!isLitPartObject(candidate) || candidate[LIT_ANCHOR_KEY] === undefined) {
      continue;
    }
    const anchor = candidate[LIT_ANCHOR_KEY];
    if (!anchor || anchor.isConnected !== true) {
      return true;
    }
    const value = candidate[LIT_VALUE_KEY];
    if (
      value != null &&
      typeof value !== "object" &&
      typeof value !== "function" &&
      typeof value !== "symbol" &&
      anchor.nextSibling?.nodeType !== 3
    ) {
      return true;
    }
    if (Array.isArray(value)) {
      pending.push(...value);
    } else if (isLitPartObject(value) && Array.isArray(value[LIT_PARTS_KEY])) {
      pending.push(...value[LIT_PARTS_KEY]);
    }
  }
  return false;
}

/**
 * Wraps `PaneCtor.prototype.update` with detached-Lit-marker self-healing.
 * Idempotent: returns `false` if already wrapped (either by this module or by
 * the legacy `laolao-resume.js` `__laolaoRenderGuard` flag) or if `PaneCtor`
 * has no `prototype.update` method.
 */
export function guardChatPaneRender(
  PaneCtor: unknown,
  opts: GuardChatPaneRenderOptions = {},
): boolean {
  if (typeof PaneCtor !== "function") {
    return false;
  }
  const proto = (PaneCtor as { prototype?: GuardablePrototype }).prototype;
  if (!proto || typeof proto.update !== "function") {
    return false;
  }
  if (guardedPrototypes.has(proto) || proto[LEGACY_GUARD_KEY] === true) {
    guardedPrototypes.add(proto);
    return false;
  }

  const now = opts.now ?? (() => Date.now());
  const scheduleFrame =
    opts.scheduleFrame ??
    ((cb: () => void) => {
      if (typeof globalThis.requestAnimationFrame === "function") {
        globalThis.requestAnimationFrame(() => cb());
      } else {
        cb();
      }
    });

  const originalUpdate = proto.update;
  proto.update = function guardedUpdate(this: ChatPaneLike, changed: unknown): unknown {
    try {
      return originalUpdate.call(this, changed);
    } catch (error) {
      const root = this.renderRoot;
      const lastRebuild = paneRebuildAt.get(this) ?? 0;
      const currentTime = now();
      if (
        !root?.[LIT_PART_KEY] ||
        (lastRebuild > 0 && currentTime - lastRebuild < PANE_REBUILD_MIN_INTERVAL_MS) ||
        !hasDetachedLitMarkers(this)
      ) {
        throw error;
      }

      paneRebuildAt.set(this, currentTime);
      const state = this.state;
      const sessionKey = resolveSessionKey(this);
      const followTail = state?.chatUserNearBottom === true && !state?.chatFollowLocked;
      const doc = globalThis.document === undefined ? null : globalThis.document;
      const activeEl = doc?.activeElement ?? null;
      const composerFocused = Boolean(
        activeEl &&
        root.contains?.(activeEl) &&
        activeEl instanceof Element &&
        activeEl.matches(".agent-chat__composer-combobox textarea"),
      );

      console.warn(
        "[cle-core] chat pane render hit detached Lit markers; rebuilding its DOM",
        error,
      );
      root[LIT_PART_KEY].setConnected?.(false);
      delete root[LIT_PART_KEY];
      root.replaceChildren();
      if (this.renderOptions?.renderBefore) {
        this.renderOptions.renderBefore = null;
      }

      const result = originalUpdate.call(this, changed);

      scheduleFrame(() => {
        if (
          followTail &&
          resolveSessionKey(this) === sessionKey &&
          state?.chatUserNearBottom === true &&
          !state?.chatFollowLocked
        ) {
          state.scrollToBottom?.({ smooth: false });
        }
        if (composerFocused && doc) {
          const textarea = doc.querySelector(".agent-chat__composer-combobox textarea");
          if (textarea instanceof HTMLElement) {
            textarea.focus();
          }
        }
      });

      if (typeof globalThis.dispatchEvent === "function" && typeof CustomEvent === "function") {
        globalThis.dispatchEvent(
          new CustomEvent("pinkie:chat-pane-rebuilt", {
            detail: {
              sessionKey: resolveSessionKey(this),
              error: error instanceof Error ? error.message : String(error),
            },
          }),
        );
      }
      return result;
    }
  };

  proto[LEGACY_GUARD_KEY] = true;
  guardedPrototypes.add(proto);
  return true;
}
