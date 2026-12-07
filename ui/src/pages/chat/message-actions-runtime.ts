import { isReadonlySessionKey, mergePendingRatings } from "./message-actions-helpers.ts";

export type MessageActionsRuntime = ReturnType<typeof createMessageActionsRuntime>;

export type MessageVariant = {
  entryId: string;
  index: number;
  total: number;
  siblings: string[];
};
type Rating = "up" | "down";
type Request = (method: string, params: Record<string, unknown>) => Promise<unknown>;

/** Per-pane gateway state. Never publish a response into a different session. */
export function createMessageActionsRuntime(options: {
  request: Request;
  sessionKey: () => string;
  busy: () => boolean;
  reload: (key: string) => Promise<void>;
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
    if (!selected || isReadonlySessionKey(selected) || options.busy()) {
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
