import {
  entryIdOf,
  isReadonlySessionKey,
  matchHistoryItem,
  mergePendingRatings,
} from "./message-actions-helpers.ts";
import { hasNativeSideBySideComparison } from "./side-by-side-controller.ts";

export type MessageActionsRuntime = ReturnType<typeof createMessageActionsRuntime>;

export type MessageVariant = {
  entryId: string;
  index: number;
  total: number;
  siblings: string[];
};
type Rating = "up" | "down";
type Request = (method: string, params: Record<string, unknown>) => Promise<unknown>;

/**
 * Scroll the reloaded entry inside its owning pane, never a different pane
 * containing the same transcript. Wait for Lit's paint as the old owner did.
 */
export function focusMessageActionEntry(
  pane: Element,
  getState: () => { sessionKey?: string; chatMessages?: unknown } | null | undefined,
  key: string,
  entryId: string,
  isCurrent: () => boolean,
) {
  const win = pane.ownerDocument.defaultView;
  const state = getState();
  if (!win || !state || state.sessionKey !== key || !pane.isConnected) {
    return;
  }
  win.requestAnimationFrame(() =>
    win.requestAnimationFrame(() => {
      if (!isCurrent() || !pane.isConnected || getState() !== state || state.sessionKey !== key) {
        return;
      }
      const target = [...pane.querySelectorAll<HTMLElement>(".chat-bubble[data-message-id]")].find(
        (node) =>
          entryIdOf(matchHistoryItem(node.dataset.messageId, state.chatMessages)) === entryId,
      );
      const motion = Reflect.get(win, "__pinkieMotion") as { reduce?: boolean } | undefined;
      target?.scrollIntoView?.({ block: "center", behavior: motion?.reduce ? "auto" : "smooth" });
    }),
  );
}

type MessageActionFocus = (key: string, entryId: string, isCurrent: () => boolean) => void;

/** Per-pane gateway state. Never publish a response into a different session. */
export function createMessageActionsRuntime(options: {
  request: Request;
  sessionKey: () => string;
  busy: () => boolean;
  reload: (key: string) => Promise<void>;
  /** Schedule viewport focus after reload, scoped to this pane and generation. */
  focus?: MessageActionFocus;
  changed: () => void;
}) {
  let key = "";
  let generation = 0;
  let refreshSequence = 0;
  let variants = new Map<string, MessageVariant>();
  let ratings: Record<string, string> = {};
  let confirmed: Record<string, string> = {};
  const pending = new Map<string, Rating | null>();
  const operations = new Map<string, number>();
  const confirmedOperations = new Map<string, number>();
  let sequence = 0;
  function select() {
    const next = options.sessionKey();
    if (key !== next) {
      key = next;
      generation += 1;
      variants = new Map();
      ratings = {};
      confirmed = {};
      pending.clear();
      operations.clear();
      confirmedOperations.clear();
    }
    return key;
  }
  const current = (selected: string, version: number) =>
    select() === selected && generation === version;
  async function refresh() {
    const selected = select();
    if (!selected) {
      return;
    }
    const version = generation;
    const refreshId = ++refreshSequence;
    const atStart = sequence;
    const [variantResponse, ratingResponse] = await Promise.all([
      options.request("pinkie.chat.variants", { key: selected }).catch(() => null),
      options.request("pinkie.feedback.get", { key: selected }).catch(() => null),
    ]);
    if (!current(selected, version) || refreshId !== refreshSequence) {
      return;
    }
    const v = variantResponse as { ok?: boolean; items?: MessageVariant[] } | null;
    const r = ratingResponse as { ok?: boolean; ratings?: Record<string, string> } | null;
    variants = new Map(
      (v?.ok && Array.isArray(v.items) ? v.items : []).map((item) => [item.entryId, item]),
    );
    const serverRatings = { ...(r?.ok ? r.ratings : {}) };
    for (const [id, operation] of confirmedOperations) {
      if (operation > atStart) {
        if (confirmed[id]) {
          serverRatings[id] = confirmed[id];
        } else {
          delete serverRatings[id];
        }
      }
    }
    confirmed = serverRatings;
    ratings = mergePendingRatings(confirmed, pending);
    options.changed();
  }
  async function act(
    method: "pinkie.chat.regenerate" | "pinkie.chat.switch",
    params: Record<string, unknown>,
  ) {
    const selected = select();
    if (
      !selected ||
      isReadonlySessionKey(selected) ||
      options.busy() ||
      hasNativeSideBySideComparison(selected)
    ) {
      return false;
    }
    const version = generation;
    const response = (await options.request(method, { key: selected, ...params })) as {
      ok?: boolean;
      error?: string;
    };
    if (!response?.ok) {
      throw new Error(response?.error || "没改成，请稍后再试");
    }
    if (current(selected, version)) {
      await options.reload(selected);
      if (current(selected, version)) {
        await refresh();
        if (current(selected, version) && typeof params.entryId === "string" && params.entryId) {
          options.focus?.(selected, params.entryId, () => current(selected, version));
        }
      }
    }
    return true;
  }
  async function rate(entryId: string, rating: Rating | null, note = "") {
    const selected = select();
    if (!selected || !entryId) {
      return false;
    }
    const operation = ++sequence;
    operations.set(entryId, operation);
    pending.set(entryId, rating);
    ratings = mergePendingRatings(ratings, new Map([[entryId, rating]]));
    options.changed();
    try {
      const response = (await options.request("pinkie.feedback.record", {
        key: selected,
        entryId,
        rating,
        ...(note ? { note } : {}),
      })) as { ok?: boolean; error?: string };
      if (!response?.ok) {
        throw new Error(response?.error || "没记上，请稍后再试");
      }
      if (select() === selected) {
        if (operation > (confirmedOperations.get(entryId) ?? 0)) {
          confirmed = mergePendingRatings(confirmed, new Map([[entryId, rating]]));
          confirmedOperations.set(entryId, operation);
        }
        if (operations.get(entryId) === operation) {
          pending.delete(entryId);
          operations.delete(entryId);
        }
      }
      return true;
    } catch (error) {
      if (select() === selected && operations.get(entryId) === operation) {
        pending.delete(entryId);
        operations.delete(entryId);
        ratings = mergePendingRatings(ratings, new Map([[entryId, confirmed[entryId] ?? null]]));
        options.changed();
      }
      throw error;
    }
  }
  return {
    refresh,
    act,
    rate,
    variant(entryId: string) {
      select();
      return variants.get(entryId);
    },
    rating(entryId: string) {
      select();
      return ratings[entryId];
    },
  };
}
