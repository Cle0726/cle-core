// Control UI tests cover workboard card mutation request flows against a fake gateway client.
import { describe, expect, it, vi } from "vitest";
import {
  addWorkboardCardComment,
  archiveWorkboardCard,
  createWorkboardCard,
  deleteWorkboardCard,
  getWorkboardState,
  moveWorkboardCard,
  saveWorkboardCardDraft,
} from "./index.ts";

type Client = Parameters<typeof createWorkboardCard>[0]["client"];

function cardPayload(over: Record<string, unknown> = {}) {
  return {
    card: {
      id: "c1",
      title: "Task",
      status: "todo",
      priority: "normal",
      labels: [],
      position: 0,
      createdAt: 1,
      updatedAt: 1,
      ...over,
    },
  };
}

function fakeClient(impl: (method: string, params: unknown) => unknown) {
  const request = vi.fn(async (method: string, params?: unknown) => impl(method, params));
  return { client: { request } as unknown as Client, request };
}

describe("createWorkboardCard", () => {
  it("does nothing without a client or title", async () => {
    const host = {};
    const state = getWorkboardState(host);
    await createWorkboardCard({ host, client: null });
    const { client, request } = fakeClient(() => cardPayload());
    state.draftTitle = "   ";
    await createWorkboardCard({ host, client });
    expect(request).not.toHaveBeenCalled();
  });

  it("creates a card, resets the draft and notifies", async () => {
    const host = {};
    const state = getWorkboardState(host);
    state.draftOpen = true;
    state.draftTitle = "Task";
    state.draftLabels = "a, b, a";
    const { client, request } = fakeClient(() => cardPayload());
    const requestUpdate = vi.fn();
    await createWorkboardCard({ host, client, requestUpdate });
    expect(request).toHaveBeenCalledTimes(1);
    const [method, params] = request.mock.calls[0] as [string, { labels: string[] }];
    expect(method).toBe("workboard.cards.create");
    expect(params.labels).toEqual(["a", "b"]);
    expect(state.cards.map((c) => c.id)).toEqual(["c1"]);
    expect(state.draftOpen).toBe(false);
    expect(state.draftTitle).toBe("");
    expect(state.draftSaving).toBe(false);
    expect(state.loading).toBe(false);
    expect(requestUpdate).toHaveBeenCalledTimes(2);
  });

  it("records errors and keeps the draft", async () => {
    const host = {};
    const state = getWorkboardState(host);
    state.draftTitle = "Task";
    const { client } = fakeClient(() => {
      throw new Error("boom");
    });
    await createWorkboardCard({ host, client });
    expect(state.error).toBe("boom");
    expect(state.draftTitle).toBe("Task");
    expect(state.draftSaving).toBe(false);
  });

  it("reports a malformed response as an error", async () => {
    const host = {};
    const state = getWorkboardState(host);
    state.draftTitle = "Task";
    const { client } = fakeClient(() => ({}));
    await createWorkboardCard({ host, client });
    expect(state.error).toBe("workboard response did not include a card");
    expect(state.cards).toEqual([]);
  });

  it("skips when mutations are not ready", async () => {
    const host = {};
    const state = getWorkboardState(host);
    state.draftTitle = "Task";
    state.mutationReadiness = "canonical_reload_required";
    const { client, request } = fakeClient(() => cardPayload());
    await createWorkboardCard({ host, client });
    expect(request).not.toHaveBeenCalled();
  });
});

describe("saveWorkboardCardDraft", () => {
  it("delegates to create when not editing", async () => {
    const host = {};
    getWorkboardState(host).draftTitle = "Task";
    const { client, request } = fakeClient(() => cardPayload());
    await saveWorkboardCardDraft({ host, client });
    expect(request.mock.calls[0]?.[0]).toBe("workboard.cards.create");
  });

  it("updates the edited card with a patch", async () => {
    const host = {};
    const state = getWorkboardState(host);
    state.cards = [cardPayload().card as never];
    state.editingCardId = "c1";
    state.draftTitle = "Renamed";
    const { client, request } = fakeClient(() => cardPayload({ title: "Renamed" }));
    await saveWorkboardCardDraft({ host, client });
    const [method, params] = request.mock.calls[0] as [
      string,
      { id: string; patch: { title: string } },
    ];
    expect(method).toBe("workboard.cards.update");
    expect(params.id).toBe("c1");
    expect(params.patch.title).toBe("Renamed");
    expect(state.cards[0]?.title).toBe("Renamed");
    expect(state.editingCardId).toBeNull();
  });

  it("does not save while the card is busy", async () => {
    const host = {};
    const state = getWorkboardState(host);
    state.editingCardId = "c1";
    state.draftTitle = "x";
    state.busyCardIds.add("c1");
    const { client, request } = fakeClient(() => cardPayload());
    await saveWorkboardCardDraft({ host, client });
    expect(request).not.toHaveBeenCalled();
  });
});

describe("addWorkboardCardComment", () => {
  it("ignores empty comments", async () => {
    const host = {};
    const { client, request } = fakeClient(() => cardPayload());
    await addWorkboardCardComment({ host, client, cardId: "c1", body: "  " });
    expect(request).not.toHaveBeenCalled();
  });

  it("posts a draft comment and clears it", async () => {
    const host = {};
    const state = getWorkboardState(host);
    state.editingCardId = "c1";
    state.draftCommentBody = " hi ";
    const { client, request } = fakeClient(() => cardPayload());
    await addWorkboardCardComment({ host, client });
    expect(request).toHaveBeenCalledWith("workboard.cards.comment", { id: "c1", body: "hi" });
    expect(state.draftCommentBody).toBe("");
    expect(state.busyCardIds.has("c1")).toBe(false);
  });

  it("clears the detail comment for explicit bodies", async () => {
    const host = {};
    const state = getWorkboardState(host);
    state.detailCardId = "c1";
    state.detailCommentBody = "keep?";
    const { client } = fakeClient(() => cardPayload());
    await addWorkboardCardComment({ host, client, cardId: "c1", body: "note" });
    expect(state.detailCommentBody).toBe("");
  });

  it("releases the busy flag on failure", async () => {
    const host = {};
    const state = getWorkboardState(host);
    const { client } = fakeClient(() => {
      throw "nope";
    });
    await addWorkboardCardComment({ host, client, cardId: "c1", body: "x" });
    expect(state.error).toBe("nope");
    expect(state.busyCardIds.size).toBe(0);
  });
});

describe("moveWorkboardCard", () => {
  it("moves a card and clears the dragged id", async () => {
    const host = {};
    const state = getWorkboardState(host);
    state.cards = [cardPayload().card as never];
    state.draggedCardId = "c1";
    const { client, request } = fakeClient(() => cardPayload({ status: "ready", position: 3 }));
    await moveWorkboardCard({ host, client, cardId: "c1", status: "ready", position: 3 });
    expect(request).toHaveBeenCalledWith("workboard.cards.move", {
      id: "c1",
      status: "ready",
      position: 3,
    });
    expect(state.cards[0]?.status).toBe("ready");
    expect(state.draggedCardId).toBeNull();
    expect(state.busyCardIds.has("c1")).toBe(false);
  });

  it("keeps another dragged card and reports errors", async () => {
    const host = {};
    const state = getWorkboardState(host);
    state.draggedCardId = "other";
    const { client } = fakeClient(() => {
      throw new Error("denied");
    });
    await moveWorkboardCard({ host, client, cardId: "c1", status: "ready", position: 0 });
    expect(state.error).toBe("denied");
    expect(state.draggedCardId).toBe("other");
  });

  it("ignores a move while the card is busy", async () => {
    const host = {};
    getWorkboardState(host).busyCardIds.add("c1");
    const { client, request } = fakeClient(() => cardPayload());
    await moveWorkboardCard({ host, client, cardId: "c1", status: "ready", position: 0 });
    expect(request).not.toHaveBeenCalled();
  });
});

describe("deleteWorkboardCard / archiveWorkboardCard", () => {
  it("removes the card after delete", async () => {
    const host = {};
    const state = getWorkboardState(host);
    state.cards = [cardPayload().card as never];
    const { client, request } = fakeClient(() => ({}));
    await deleteWorkboardCard({ host, client, cardId: "c1" });
    expect(request).toHaveBeenCalledWith("workboard.cards.delete", { id: "c1" });
    expect(state.cards).toEqual([]);
  });

  it("keeps the card when delete fails", async () => {
    const host = {};
    const state = getWorkboardState(host);
    state.cards = [cardPayload().card as never];
    const { client } = fakeClient(() => {
      throw new Error("x");
    });
    await deleteWorkboardCard({ host, client, cardId: "c1" });
    expect(state.cards).toHaveLength(1);
    expect(state.error).toBe("x");
  });

  it("archives by default and supports unarchive", async () => {
    const host = {};
    const { client, request } = fakeClient(() => cardPayload());
    await archiveWorkboardCard({ host, client, cardId: "c1" });
    await archiveWorkboardCard({ host, client, cardId: "c1", archived: false });
    expect(request.mock.calls[0]?.[1]).toEqual({ id: "c1", archived: true });
    expect(request.mock.calls[1]?.[1]).toEqual({ id: "c1", archived: false });
  });
});
