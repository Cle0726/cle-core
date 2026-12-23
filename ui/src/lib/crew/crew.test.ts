import { afterEach, describe, expect, it, vi } from "vitest";
import {
  createCrew,
  LINGER_MS,
  MARKS,
  MAX,
  MODES,
  STATUS,
  summarize,
  type CrewDeps,
  type CrewRow,
} from "./crew.ts";

afterEach(() => {
  document.body.replaceChildren();
  document.documentElement.removeAttribute("data-laolao-mode");
});

function row(partial: Partial<CrewRow> & { key: string; status: CrewRow["status"] }): CrewRow {
  return { ...partial };
}

function createDeps(overrides: Partial<CrewDeps> = {}): CrewDeps {
  return {
    doc: document,
    win: window,
    setTimeout: ((handler: () => void, timeoutMs?: number) =>
      window.setTimeout(handler, timeoutMs)) as CrewDeps["setTimeout"],
    clearTimeout: (handle: number) => window.clearTimeout(handle),
    ...overrides,
  };
}

describe("summarize", () => {
  it("returns an empty summary for a non-array input", () => {
    const summary = summarize(undefined);
    expect(summary).toEqual({ rows: [], busy: 0, total: 0, hidden: 0, label: "", waiting: 0 });
  });

  it("returns an empty summary for an empty array", () => {
    const summary = summarize([]);
    expect(summary.total).toBe(0);
    expect(summary.label).toBe("");
  });

  it("filters out rows missing a key", () => {
    const summary = summarize([row({ key: "", status: "running" })]);
    expect(summary.total).toBe(0);
  });

  it("filters out rows with an unrecognised status", () => {
    const summary = summarize([{ key: "a", status: "bogus" } as unknown as CrewRow]);
    expect(summary.total).toBe(0);
  });

  it("filters out non-object entries", () => {
    const summary = summarize([null, 42, "x", row({ key: "a", status: "done" })]);
    expect(summary.total).toBe(1);
  });

  it("sorts rows waiting < running < error < done, stably within a status", () => {
    const rows = [
      row({ key: "d1", status: "done" }),
      row({ key: "w1", status: "waiting" }),
      row({ key: "r1", status: "running" }),
      row({ key: "e1", status: "error" }),
      row({ key: "w2", status: "waiting" }),
    ];
    const summary = summarize(rows);
    expect(summary.rows.map((r) => r.key)).toEqual(["w1", "w2", "r1", "e1", "d1"]);
  });

  it("truncates to MAX rows and reports the remainder as hidden", () => {
    const rows = Array.from({ length: MAX + 3 }, (_, i) => row({ key: `k${i}`, status: "done" }));
    const summary = summarize(rows);
    expect(summary.rows).toHaveLength(MAX);
    expect(summary.total).toBe(MAX + 3);
    expect(summary.hidden).toBe(3);
  });

  it("computes busy, back and waiting counts", () => {
    const rows = [
      row({ key: "a", status: "running" }),
      row({ key: "b", status: "waiting" }),
      row({ key: "c", status: "done" }),
      row({ key: "d", status: "error" }),
    ];
    const summary = summarize(rows);
    expect(summary.busy).toBe(2);
    expect(summary.waiting).toBe(1);
    expect(summary.total - summary.busy).toBe(2);
  });

  it("label: empty when there are no rows", () => {
    expect(summarize([]).label).toBe("");
  });

  it("label: metre + busy + some back", () => {
    const rows = [row({ key: "a", status: "running" }), row({ key: "b", status: "done" })];
    expect(summarize(rows, true).label).toBe("2 个声部 · 1 个已交回");
  });

  it("label: metre + busy + none back", () => {
    const rows = [row({ key: "a", status: "running" }), row({ key: "b", status: "waiting" })];
    expect(summarize(rows, true).label).toBe("2 个声部在奏");
  });

  it("label: metre + all done", () => {
    const rows = [row({ key: "a", status: "done" }), row({ key: "b", status: "done" })];
    expect(summarize(rows, true).label).toBe("2 个声部都交回了");
  });

  it("label: non-metre + busy + some back", () => {
    const rows = [row({ key: "a", status: "running" }), row({ key: "b", status: "done" })];
    expect(summarize(rows, false).label).toBe("碧琪分头在忙 · 1/2 回来了");
  });

  it("label: non-metre + busy + none back", () => {
    const rows = [row({ key: "a", status: "running" }), row({ key: "b", status: "waiting" })];
    expect(summarize(rows, false).label).toBe("碧琪分成 2 路在忙");
  });

  it("label: non-metre + all done", () => {
    const rows = [row({ key: "a", status: "done" }), row({ key: "b", status: "done" })];
    expect(summarize(rows, false).label).toBe("2 路都回来啦");
  });

  it("defaults metre to false when not passed", () => {
    const rows = [row({ key: "a", status: "running" }), row({ key: "b", status: "waiting" })];
    expect(summarize(rows).label).toBe("碧琪分成 2 路在忙");
  });
});

describe("createCrew().summarize", () => {
  it("defaults metre from the document's data-laolao-mode attribute", () => {
    document.documentElement.setAttribute("data-laolao-mode", "metre");
    try {
      const crew = createCrew(createDeps());
      const rows = [row({ key: "a", status: "running" }), row({ key: "b", status: "waiting" })];
      expect(crew.summarize(rows).label).toBe("2 个声部在奏");
    } finally {
      document.documentElement.removeAttribute("data-laolao-mode");
    }
  });

  it("accepts an explicit metre override", () => {
    const crew = createCrew(createDeps());
    const rows = [row({ key: "a", status: "running" }), row({ key: "b", status: "waiting" })];
    expect(crew.summarize(rows, true).label).toBe("2 个声部在奏");
  });
});

describe("createCrew().render", () => {
  function host() {
    const parent = document.createElement("div");
    const composer = document.createElement("div");
    parent.append(composer);
    document.body.append(parent);
    return { parent, composer };
  }

  it("clears and returns the summary when the composer has no parent", () => {
    const crew = createCrew(createDeps());
    const composer = document.createElement("div");
    const summary = crew.render(composer, [row({ key: "a", status: "running" })]);
    expect(summary.total).toBe(1);
    expect(document.querySelector(".pinkie-crew")).toBeNull();
  });

  it("clears and resets seen when the family is empty", () => {
    const crew = createCrew(createDeps());
    const { composer } = host();
    crew.render(composer, [row({ key: "a", status: "running" })]);
    const summary = crew.render(composer, []);
    expect(summary.total).toBe(0);
    expect(document.querySelector(".pinkie-crew")).toBeNull();
  });

  it("does not create a strip when everything is already back and nothing was busy before", () => {
    const crew = createCrew(createDeps());
    const { composer } = host();
    crew.render(composer, [row({ key: "a", status: "done" })]);
    expect(document.querySelector(".pinkie-crew")).toBeNull();
  });

  it("creates a strip once a row is running or waiting", () => {
    const crew = createCrew(createDeps());
    const { composer } = host();
    crew.render(composer, [row({ key: "a", status: "running" })]);
    expect(document.querySelector(".pinkie-crew")).not.toBeNull();
  });

  it("does not rebuild the strip DOM when the signature is unchanged", () => {
    const crew = createCrew(createDeps());
    const { composer } = host();
    const family = [row({ key: "a", status: "running" })];
    crew.render(composer, family);
    const rowEl = document.querySelector(".pinkie-crew__row");
    crew.render(composer, family);
    expect(document.querySelector(".pinkie-crew__row")).toBe(rowEl);
  });

  it("rebuilds the strip when the signature changes", () => {
    const crew = createCrew(createDeps());
    const { composer } = host();
    crew.render(composer, [row({ key: "a", status: "running" })]);
    const rowEl = document.querySelector(".pinkie-crew__row");
    crew.render(composer, [row({ key: "a", status: "waiting" })]);
    expect(document.querySelector(".pinkie-crew__row")).not.toBe(rowEl);
  });

  it("rebuilds the strip when it was disconnected from the document", () => {
    const crew = createCrew(createDeps());
    const { composer } = host();
    const family = [row({ key: "a", status: "running" })];
    crew.render(composer, family);
    document.querySelector(".pinkie-crew")?.remove();
    crew.render(composer, family);
    expect(document.querySelector(".pinkie-crew")).not.toBeNull();
  });

  it("positions the strip with composer.before", () => {
    const crew = createCrew(createDeps());
    const { parent, composer } = host();
    crew.render(composer, [row({ key: "a", status: "running" })]);
    const strip = document.querySelector(".pinkie-crew");
    expect(strip?.parentElement).toBe(parent);
    expect(strip?.nextElementSibling).toBe(composer);
  });

  it("appends a +N marker for hidden rows", () => {
    const crew = createCrew(createDeps());
    const { composer } = host();
    const rows = Array.from({ length: MAX + 2 }, (_, i) =>
      row({ key: `k${i}`, status: "running" }),
    );
    crew.render(composer, rows);
    const more = document.querySelector(".pinkie-crew__more");
    expect(more?.textContent).toBe("+2");
  });

  it("toggles is-all-back based on busy count", () => {
    const crew = createCrew(createDeps());
    const { composer } = host();
    crew.render(composer, [
      row({ key: "a", status: "running" }),
      row({ key: "b", status: "waiting" }),
    ]);
    crew.render(composer, [
      row({ key: "a", status: "done" }),
      row({ key: "b", status: "waiting" }),
    ]);
    expect(document.querySelector(".pinkie-crew")?.classList.contains("is-all-back")).toBe(false);
    crew.render(composer, [row({ key: "a", status: "done" }), row({ key: "b", status: "done" })]);
    expect(document.querySelector(".pinkie-crew")?.classList.contains("is-all-back")).toBe(true);
  });

  it("sets the strip's aria-label to the summary label", () => {
    const crew = createCrew(createDeps());
    const { composer } = host();
    crew.render(composer, [row({ key: "a", status: "running" })]);
    expect(document.querySelector(".pinkie-crew")?.getAttribute("aria-label")).toBe(
      "碧琪分成 1 路在忙",
    );
  });

  it("schedules is-leaving after LINGER_MS and clear() 600ms later once everything is back", () => {
    vi.useFakeTimers();
    try {
      const crew = createCrew(createDeps());
      const { composer } = host();
      crew.render(composer, [row({ key: "a", status: "running" })]);
      crew.render(composer, [row({ key: "a", status: "done" })]);
      vi.advanceTimersByTime(LINGER_MS);
      expect(document.querySelector(".pinkie-crew")?.classList.contains("is-leaving")).toBe(true);
      vi.advanceTimersByTime(600);
      expect(document.querySelector(".pinkie-crew")).toBeNull();
    } finally {
      vi.useRealTimers();
    }
  });

  it("does not arm the linger timer while something is still busy", () => {
    vi.useFakeTimers();
    try {
      const crew = createCrew(createDeps());
      const { composer } = host();
      crew.render(composer, [row({ key: "a", status: "running" })]);
      vi.advanceTimersByTime(LINGER_MS + 600);
      expect(document.querySelector(".pinkie-crew")).not.toBeNull();
    } finally {
      vi.useRealTimers();
    }
  });
});

describe("token (via render)", () => {
  function host() {
    const parent = document.createElement("div");
    const composer = document.createElement("div");
    parent.append(composer);
    document.body.append(parent);
    return composer;
  }

  it("builds the status class name", () => {
    const crew = createCrew(createDeps());
    const composer = host();
    crew.render(composer, [row({ key: "a", status: "waiting" })]);
    const button = document.querySelector(".pinkie-crew__one");
    expect(button?.className).toBe("pinkie-crew__one pinkie-crew__one--waiting");
  });

  it("falls back to the chat mode for an unknown mode", () => {
    const crew = createCrew(createDeps());
    const composer = host();
    crew.render(composer, [row({ key: "a", status: "running", mode: "nope" })]);
    const button = document.querySelector<HTMLButtonElement>(".pinkie-crew__one");
    expect(button?.dataset.mode).toBe("chat");
    expect(button?.querySelector(".pinkie-crew__where")?.textContent).toBe(
      `${MODES.chat.name} · ${STATUS.running}`,
    );
  });

  it("keeps aria-label and dataset.pinkieTooltip in sync", () => {
    const crew = createCrew(createDeps());
    const composer = host();
    crew.render(composer, [row({ key: "a", status: "running", title: "甲" })]);
    const button = document.querySelector<HTMLButtonElement>(".pinkie-crew__one");
    expect(button?.getAttribute("aria-label")).toBe(button?.dataset.pinkieTooltip);
  });

  it("keeps the legacy 唠嗑模式 name in both accessible and visible crew labels", () => {
    const crew = createCrew(createDeps());
    const composer = host();
    crew.render(composer, [
      row({ key: "fixture", status: "running", title: "聊天", mode: "chat" }),
    ]);
    const button = document.querySelector<HTMLButtonElement>(".pinkie-crew__one")!;
    expect(button.getAttribute("aria-label")).toBe("聊天 · 唠嗑模式 · 正在忙");
    expect(button.dataset.pinkieTooltip).toBe("聊天 · 唠嗑模式 · 正在忙");
    expect(button.querySelector(".pinkie-crew__where")?.textContent).toBe("唠嗑模式 · 正在忙");
  });

  it("falls back to a default title when none is given", () => {
    const crew = createCrew(createDeps());
    const composer = host();
    crew.render(composer, [row({ key: "a", status: "running" })]);
    const button = document.querySelector<HTMLButtonElement>(".pinkie-crew__one");
    expect(button?.querySelector(".pinkie-crew__name")?.textContent).toBe("子会话");
  });

  it("dispatches pinkie:open-session-in-mode with the row's key on click", () => {
    const crew = createCrew(createDeps());
    const composer = host();
    crew.render(composer, [row({ key: "session-1", status: "running" })]);
    const listener = vi.fn();
    window.addEventListener("pinkie:open-session-in-mode", listener);
    document.querySelector<HTMLButtonElement>(".pinkie-crew__one")?.click();
    window.removeEventListener("pinkie:open-session-in-mode", listener);
    expect(listener).toHaveBeenCalledTimes(1);
    const event = listener.mock.calls[0][0] as CustomEvent<{ sessionKey: string }>;
    expect(event.detail).toEqual({ sessionKey: "session-1" });
  });

  it("uses a custom createEvent when provided", () => {
    const createEvent = vi.fn((type: string, detail: unknown) => new CustomEvent(type, { detail }));
    const crew = createCrew(createDeps({ createEvent }));
    const composer = host();
    crew.render(composer, [row({ key: "session-2", status: "running" })]);
    document.querySelector<HTMLButtonElement>(".pinkie-crew__one")?.click();
    expect(createEvent).toHaveBeenCalledWith("pinkie:open-session-in-mode", {
      sessionKey: "session-2",
    });
  });

  it("marks a row is-fresh when it just transitioned to done", () => {
    const crew = createCrew(createDeps());
    const composer = host();
    crew.render(composer, [row({ key: "a", status: "running" })]);
    crew.render(composer, [row({ key: "a", status: "done" })]);
    expect(document.querySelector(".pinkie-crew__one")?.classList.contains("is-fresh")).toBe(true);
  });

  it("does not mark a row is-fresh the first time it is seen as done", () => {
    const crew = createCrew(createDeps());
    const composer = host();
    crew.render(composer, [
      row({ key: "a", status: "running" }),
      row({ key: "b", status: "done" }),
    ]);
    const buttons = document.querySelectorAll(".pinkie-crew__one");
    const doneButton = [...buttons].find((b) => b.classList.contains("pinkie-crew__one--done"));
    expect(doneButton?.classList.contains("is-fresh")).toBe(false);
  });

  it("does not mark a row is-fresh when reduced motion is requested", () => {
    const crew = createCrew(createDeps({ motion: { reduce: true } }));
    const composer = host();
    crew.render(composer, [row({ key: "a", status: "running" })]);
    crew.render(composer, [row({ key: "a", status: "done" })]);
    expect(document.querySelector(".pinkie-crew__one")?.classList.contains("is-fresh")).toBe(false);
  });
});

describe("glyph (via render)", () => {
  function host() {
    const parent = document.createElement("div");
    const composer = document.createElement("div");
    parent.append(composer);
    document.body.append(parent);
    return composer;
  }

  it("adds a core circle for running and waiting but not for done or error", () => {
    const crew = createCrew(createDeps());
    const composer = host();
    crew.render(composer, [
      row({ key: "r", status: "running" }),
      row({ key: "w", status: "waiting" }),
      row({ key: "d", status: "done" }),
      row({ key: "e", status: "error" }),
    ]);
    const buttons = [...document.querySelectorAll(".pinkie-crew__one")];
    const core = (status: string) =>
      buttons
        .find((b) => b.classList.contains(`pinkie-crew__one--${status}`))
        ?.querySelector(".pinkie-crew__core");
    expect(core("running")).not.toBeNull();
    expect(core("waiting")).not.toBeNull();
    expect(core("done")).toBeNull();
    expect(core("error")).toBeNull();
  });

  it("adds a mark path only for statuses present in MARKS", () => {
    const crew = createCrew(createDeps());
    const composer = host();
    crew.render(composer, [
      row({ key: "r", status: "running" }),
      row({ key: "d", status: "done" }),
      row({ key: "e", status: "error" }),
    ]);
    const buttons = [...document.querySelectorAll(".pinkie-crew__one")];
    const mark = (status: string) =>
      buttons
        .find((b) => b.classList.contains(`pinkie-crew__one--${status}`))
        ?.querySelector(".pinkie-crew__mark");
    expect(mark("running")).toBeNull();
    expect(mark("done")?.getAttribute("d")).toBe(MARKS.done);
    expect(mark("error")?.getAttribute("d")).toBe(MARKS.error);
  });
});

describe("clear", () => {
  it("removes the strip, cancels the linger timer and resets the signature", () => {
    vi.useFakeTimers();
    try {
      const clearTimeoutSpy = vi.fn((handle: number) => window.clearTimeout(handle));
      const crew = createCrew(
        createDeps({
          clearTimeout: clearTimeoutSpy,
        }),
      );
      const parent = document.createElement("div");
      const composer = document.createElement("div");
      parent.append(composer);
      document.body.append(parent);
      const family = [row({ key: "a", status: "running" })];
      crew.render(composer, family);
      crew.render(composer, [row({ key: "a", status: "done" })]);
      crew.clear();
      expect(document.querySelector(".pinkie-crew")).toBeNull();
      expect(clearTimeoutSpy).toHaveBeenCalled();
      // A render with the same family right after clear() must rebuild from scratch.
      crew.render(composer, family);
      expect(document.querySelector(".pinkie-crew")).not.toBeNull();
    } finally {
      vi.useRealTimers();
    }
  });
});
