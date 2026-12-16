// @vitest-environment jsdom
import { html, render } from "lit";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  groupChangesByVoice,
  MetreMeasuresPatchesCard,
  type EnsembleFileChangeItem,
  type EnsembleMeasureItem,
  type MetreBoardOpenPatchDetail,
} from "./metre-measures-patches-card.ts";

function makeMeasure(overrides: Partial<EnsembleMeasureItem> = {}): EnsembleMeasureItem {
  return {
    id: "m1",
    sequence: 1,
    threadId: "t1",
    kind: "dispatch",
    label: "派发主线任务",
    at: Date.UTC(2026, 11, 7, 10, 30, 15),
    ...overrides,
  };
}

function makeChange(overrides: Partial<EnsembleFileChangeItem> = {}): EnsembleFileChangeItem {
  return {
    threadId: "t1",
    path: "src/a.ts",
    added: 10,
    removed: 2,
    at: 1000,
    ...overrides,
  };
}

async function mountCard(props: {
  measures?: readonly EnsembleMeasureItem[];
  changes?: readonly EnsembleFileChangeItem[];
  voiceTitles?: ReadonlyMap<string, string>;
  loading?: boolean;
}): Promise<{ container: HTMLDivElement; el: MetreMeasuresPatchesCard }> {
  const container = document.createElement("div");
  document.body.append(container);
  render(
    html`<metre-measures-patches-card
      .measures=${props.measures ?? []}
      .changes=${props.changes ?? []}
      .voiceTitles=${props.voiceTitles ?? new Map()}
      .loading=${props.loading ?? false}
    ></metre-measures-patches-card>`,
    container,
  );
  const el = container.querySelector("metre-measures-patches-card") as MetreMeasuresPatchesCard;
  await el.updateComplete;
  return { container, el };
}

afterEach(() => {
  document.body.innerHTML = "";
});

describe("groupChangesByVoice", () => {
  it("groups changes by threadId, preserving first-appearance order", () => {
    const changes = [
      makeChange({ threadId: "b", path: "b1.ts" }),
      makeChange({ threadId: "a", path: "a1.ts" }),
      makeChange({ threadId: "b", path: "b2.ts" }),
    ];
    const groups = groupChangesByVoice(changes);
    expect(groups.map((g) => g.threadId)).toEqual(["b", "a"]);
    expect(groups[0]!.changes.map((c) => c.path)).toEqual(["b1.ts", "b2.ts"]);
    expect(groups[1]!.changes.map((c) => c.path)).toEqual(["a1.ts"]);
  });

  it("sums added/removed per voice without duplicating numbers", () => {
    const changes = [
      makeChange({ threadId: "a", added: 10, removed: 2 }),
      makeChange({ threadId: "a", added: 5, removed: 1 }),
      makeChange({ threadId: "b", added: 7, removed: 0 }),
    ];
    const groups = groupChangesByVoice(changes);
    const a = groups.find((g) => g.threadId === "a")!;
    const b = groups.find((g) => g.threadId === "b")!;
    expect(a.totalAdded).toBe(15);
    expect(a.totalRemoved).toBe(3);
    expect(b.totalAdded).toBe(7);
    expect(b.totalRemoved).toBe(0);
  });

  it("resolves voiceTitle from the provided map, falling back to the threadId", () => {
    const changes = [makeChange({ threadId: "a" }), makeChange({ threadId: "b" })];
    const titles = new Map([["a", "主线任务"]]);
    const groups = groupChangesByVoice(changes, titles);
    expect(groups.find((g) => g.threadId === "a")!.voiceTitle).toBe("主线任务");
    expect(groups.find((g) => g.threadId === "b")!.voiceTitle).toBe("b");
  });

  it("returns an empty list for no changes", () => {
    expect(groupChangesByVoice([])).toEqual([]);
  });
});

describe("metre-measures-patches-card", () => {
  it("shows 正在读取 for both sections while loading with no data", async () => {
    const { el } = await mountCard({ loading: true });
    const statusTexts = Array.from(el.shadowRoot!.querySelectorAll(".status-text")).map(
      (node) => node.textContent,
    );
    expect(statusTexts).toHaveLength(2);
    expect(statusTexts[0]).toContain("正在读取");
    expect(statusTexts[1]).toContain("正在读取");
    expect(el.shadowRoot!.querySelector(".measure-timeline")).toBeNull();
    expect(el.shadowRoot!.querySelector(".patch-groups")).toBeNull();
  });

  it("shows the empty-state messages when not loading and there is no data", async () => {
    const { el } = await mountCard({});
    const statusTexts = Array.from(el.shadowRoot!.querySelectorAll(".status-text")).map(
      (node) => node.textContent,
    );
    expect(statusTexts[0]).toContain("暂无小节记录");
    expect(statusTexts[1]).toContain("暂无文件改动");
    expect(el.shadowRoot!.querySelector(".measure-timeline")).toBeNull();
    expect(el.shadowRoot!.querySelector(".patch-groups")).toBeNull();
  });

  it("renders no fake/sample rows in either empty or loading state", async () => {
    const loading = await mountCard({ loading: true });
    expect(loading.el.shadowRoot!.querySelectorAll(".measure-item")).toHaveLength(0);
    expect(loading.el.shadowRoot!.querySelectorAll(".patch-file")).toHaveLength(0);

    const empty = await mountCard({});
    expect(empty.el.shadowRoot!.querySelectorAll(".measure-item")).toHaveLength(0);
    expect(empty.el.shadowRoot!.querySelectorAll(".patch-file")).toHaveLength(0);
  });

  it("renders the populated measures timeline with sequence, HH:MM:SS time, voice label, and label", async () => {
    const measures = [
      makeMeasure({
        id: "m1",
        sequence: 3,
        threadId: "t1",
        label: "完成小节三",
        at: Date.UTC(2026, 11, 7, 10, 30, 15),
      }),
    ];
    const { el } = await mountCard({
      measures,
      voiceTitles: new Map([["t1", "主线任务"]]),
    });
    const item = el.shadowRoot!.querySelector(".measure-item")!;
    expect(item.querySelector(".measure-sequence")?.textContent).toContain("3");
    expect(item.querySelector(".measure-voice")?.textContent).toBe("主线任务");
    expect(item.querySelector(".measure-label")?.textContent).toBe("完成小节三");
    const timeText = item.querySelector(".measure-time")?.textContent ?? "";
    expect(timeText).toMatch(/^\d{2}:\d{2}:\d{2}$/);
  });

  it("renders populated per-voice grouped patches with +added/-removed counts", async () => {
    const changes = [
      makeChange({ threadId: "t1", path: "src/a.ts", added: 10, removed: 2 }),
      makeChange({ threadId: "t1", path: "src/b.ts", added: 1, removed: 0 }),
      makeChange({ threadId: "t2", path: "src/c.ts", added: 4, removed: 1 }),
    ];
    const { el } = await mountCard({
      changes,
      voiceTitles: new Map([
        ["t1", "主线任务"],
        ["t2", "子任务"],
      ]),
    });
    const groups = el.shadowRoot!.querySelectorAll(".patch-group");
    expect(groups).toHaveLength(2);

    const firstHeader = groups[0]!.querySelector(".patch-group-header")!;
    expect(firstHeader.querySelector(".patch-group-voice")?.textContent).toBe("主线任务");
    expect(firstHeader.querySelector(".diff-added")?.textContent).toBe("+11");
    expect(firstHeader.querySelector(".diff-removed")?.textContent).toBe("-2");

    const files = groups[0]!.querySelectorAll(".patch-file");
    expect(files).toHaveLength(2);
    expect(files[0]!.querySelector(".patch-file-path")?.textContent).toBe("src/a.ts");
    expect(files[0]!.querySelector(".diff-added")?.textContent).toBe("+10");
    expect(files[0]!.querySelector(".diff-removed")?.textContent).toBe("-2");
  });

  it.each([
    ["a file in the same voice", makeChange({ path: "src/new.ts" })],
    ["another voice with the same path", makeChange({ threadId: "t2", path: "src/b.ts" })],
  ] as const)("keeps the focused patch target when prepending %s", async (_, first) => {
    const changesWithAdded = (added: number) => [
      makeChange({ added }),
      makeChange({ path: "src/b.ts", added }),
    ];
    const { el } = await mountCard({ changes: changesWithAdded(10) });
    const root = el.shadowRoot!;
    const focused = root.querySelectorAll<HTMLButtonElement>(".patch-file-btn")[1]!;
    const handler = vi.fn();
    el.addEventListener("metre-board-open-patch", (event) =>
      handler((event as CustomEvent<MetreBoardOpenPatchDetail>).detail),
    );
    focused.focus();
    el.changes = [first, ...changesWithAdded(20)];
    await el.updateComplete;

    const active = root.activeElement as HTMLButtonElement;
    expect(active).toBeInstanceOf(HTMLButtonElement);
    active.click();
    expect(handler).toHaveBeenCalledExactlyOnceWith({ threadId: "t1", path: "src/b.ts" });
    expect(active).toBe(focused);
    expect(Array.from(root.querySelectorAll(".patch-file-path"), (span) => span.textContent)).toEqual([
      first.path, "src/a.ts", "src/b.ts",
    ]);
  });

  it("keeps separate change entries for a repeated path during refresh", async () => {
    const repeatedChanges = () => [makeChange({ added: 1 }), makeChange({ added: 2 })];
    const { el } = await mountCard({ changes: repeatedChanges() });
    const buttons = () => Array.from(el.shadowRoot!.querySelectorAll<HTMLButtonElement>(".patch-file-btn"));
    const second = buttons()[1]!;
    second.focus();
    el.changes = [makeChange({ path: "src/new.ts" }), ...repeatedChanges()];
    await el.updateComplete;

    expect(buttons()).toHaveLength(3);
    expect(buttons()[2]).toBe(second);
    expect(el.shadowRoot!.activeElement).toBe(second);
    expect(second.querySelector(".diff-added")?.textContent).toBe("+2");
  });

  it("dispatches metre-board-open-patch with the exact threadId/path when a file is clicked", async () => {
    const changes = [makeChange({ threadId: "t1", path: "src/a.ts" })];
    const { el } = await mountCard({ changes });
    const handler = vi.fn();
    el.addEventListener("metre-board-open-patch", (event) =>
      handler((event as CustomEvent<MetreBoardOpenPatchDetail>).detail),
    );
    (el.shadowRoot!.querySelector(".patch-file-btn") as HTMLButtonElement).click();
    expect(handler).toHaveBeenCalledWith({ threadId: "t1", path: "src/a.ts" });
  });
});
