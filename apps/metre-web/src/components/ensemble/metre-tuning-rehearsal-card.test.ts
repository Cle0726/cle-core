// @vitest-environment jsdom
import { html, render } from "lit";
import { afterEach, describe, expect, it, vi } from "vitest";

import { projectTuningSummary } from "./board-cards-projection.ts";
import {
  BOARD_OPEN_MEMORY_EVENT,
  type EnsembleMemoryEntry,
  type EnsembleRehearsalItem,
  type EnsembleTuningSummary,
  type MetreTuningRehearsalCard,
} from "./metre-tuning-rehearsal-card.ts";

async function mountCard(props: {
  tuning?: EnsembleTuningSummary | null;
  memoryEntries?: readonly EnsembleMemoryEntry[];
  memoryError?: string | null;
  rehearsals?: readonly EnsembleRehearsalItem[];
  loading?: boolean;
}): Promise<{ container: HTMLDivElement; el: MetreTuningRehearsalCard }> {
  const container = document.createElement("div");
  document.body.append(container);
  render(
    html`<metre-tuning-rehearsal-card
      .tuning=${props.tuning ?? null}
      .memoryEntries=${props.memoryEntries ?? []}
      .memoryError=${props.memoryError ?? null}
      .rehearsals=${props.rehearsals ?? []}
      .loading=${props.loading ?? false}
    ></metre-tuning-rehearsal-card>`,
    container,
  );
  const el = container.querySelector(
    "metre-tuning-rehearsal-card",
  ) as MetreTuningRehearsalCard;
  await el.updateComplete;
  return { container, el };
}

afterEach(() => {
  document.body.innerHTML = "";
});

describe("metre-tuning-rehearsal-card", () => {
  it("shows 正在读取 across all 3 subsections when loading and no data", async () => {
    const { el } = await mountCard({ loading: true });
    const text = el.shadowRoot!.textContent ?? "";
    const occurrences = text.split("正在读取").length - 1;
    expect(occurrences).toBe(3);
  });

  it("does not treat the controls' default false flag as tuning data", async () => {
    const tuning = projectTuningSummary(null, "parent-1", false);
    const { el } = await mountCard({ loading: true, tuning });
    const section = el.shadowRoot!.querySelector("section")!;
    expect(section.querySelector(".placeholder")?.textContent).toBe("正在读取");
    expect(section.querySelector(".tuning-row")).toBeNull();

    // Failed, unsupported and empty snapshots all leave the same summary here.
    el.loading = false;
    await el.updateComplete;
    expect(section.querySelector(".placeholder")?.textContent).toBe("尚未获取调音配置");
    expect(section.querySelector(".tuning-row")).toBeNull();
  });

  it("does not infer a pause state from blank tuning fields", async () => {
    const tuning = { model: " ", tempoLabel: "", permissionLabel: " ", paused: false };
    const { el } = await mountCard({ tuning });
    const section = el.shadowRoot!.querySelector("section")!;
    expect(section.querySelector(".placeholder")?.textContent).toBe("尚未获取调音配置");
    expect(section.querySelector(".tuning-row")).toBeNull();
  });

  it.each([
    [{ model: "solo" }, "solo"],
    [{ tempoLabel: "Andante" }, "Andante"],
    [{ permissionLabel: "只读" }, "只读"],
  ] as const)("shows the pause flag, not voice activity, with %o", async (fields, value) => {
    const { el } = await mountCard({ tuning: { ...fields, paused: false } });
    const section = el.shadowRoot!.querySelector("section")!;
    expect(section.textContent).toContain(value);
    expect(section.textContent).toContain("未暂停");
    expect(section.textContent).not.toContain("运行中");
    expect(section.querySelector(".is-running")).toBeNull();
  });

  it.each([true, false])("keeps a pause-only summary visible (loading: %s)", async (loading) => {
    const { el } = await mountCard({ loading, tuning: { paused: true } });
    expect(el.shadowRoot!.querySelector(".is-paused")?.textContent?.trim()).toBe("已暂停");
  });

  it("shows empty states with zero fake data when not loading", async () => {
    const { el } = await mountCard({});
    const text = el.shadowRoot!.textContent ?? "";

    expect(text).toContain("尚未获取调音配置");
    expect(text).toContain("暂无项目记忆");
    expect(text).toContain("暂无排练记录");

    expect(el.shadowRoot!.querySelectorAll(".tuning-row")).toHaveLength(0);
    expect(el.shadowRoot!.querySelectorAll(".memory-entry")).toHaveLength(0);
    expect(el.shadowRoot!.querySelectorAll(".rehearsal-item")).toHaveLength(0);
  });

  it("renders only the present tuning fields", async () => {
    const tuning: EnsembleTuningSummary = {
      model: "c.le-sonnet-5",
      paused: true,
    };
    const { el } = await mountCard({ tuning });
    const text = el.shadowRoot!.textContent ?? "";

    expect(text).toContain("模型");
    expect(text).toContain("c.le-sonnet-5");
    expect(text).toContain("暂停态");
    expect(text).toContain("已暂停");

    expect(text).not.toContain("节奏");
    expect(text).not.toContain("权限");

    expect(el.shadowRoot!.querySelectorAll(".tuning-row")).toHaveLength(2);
  });

  it("renders populated memory entries and an edit button", async () => {
    const memoryEntries: EnsembleMemoryEntry[] = [
      { id: "m1", key: "repo-rule", summary: "不改内部技术名字", updatedAt: 1 },
      { id: "m2", key: "release-flow", summary: "一个改动一个提交并配测试", updatedAt: 2 },
    ];
    const { el } = await mountCard({ memoryEntries });
    const entries = el.shadowRoot!.querySelectorAll(".memory-entry");
    expect(entries).toHaveLength(2);

    const button = el.shadowRoot!.querySelector(".edit-memory-btn");
    expect(button).not.toBeNull();
    expect(button!.textContent?.trim()).toBe("编辑记忆");
  });

  it("renders populated rehearsal items with Chinese outcome tags", async () => {
    const rehearsals: EnsembleRehearsalItem[] = [
      { id: "r1", title: "冒烟测试", outcome: "pass", summary: "全部通过", at: 1 },
      { id: "r2", title: "构建产物", outcome: "fail", summary: "签名不匹配", at: 2 },
      { id: "r3", title: "注入对比", outcome: "running", summary: "执行中", at: 3 },
    ];
    const { el } = await mountCard({ rehearsals });
    const items = el.shadowRoot!.querySelectorAll(".rehearsal-item");
    expect(items).toHaveLength(3);

    const text = el.shadowRoot!.textContent ?? "";
    expect(text).toContain("通过");
    expect(text).toContain("失败");
    expect(text).toContain("进行中");
  });

  it("renders an explicit alert banner when memoryError is set", async () => {
    const { el } = await mountCard({ memoryError: "记忆加载失败" });
    const banner = el.shadowRoot!.querySelector(".memory-error");
    expect(banner).not.toBeNull();
    expect(banner!.getAttribute("role")).toBe("alert");
    expect(banner!.textContent).toBe("记忆加载失败");

    // memoryError takes precedence over loading/empty states
    expect(el.shadowRoot!.textContent).not.toContain("暂无项目记忆");
  });

  it("dispatches metre-board-open-memory when editing memory is clicked", async () => {
    const memoryEntries: EnsembleMemoryEntry[] = [
      { id: "m1", key: "repo-rule", summary: "不改内部技术名字" },
    ];
    const { el } = await mountCard({ memoryEntries });

    const handler = vi.fn();
    el.addEventListener(BOARD_OPEN_MEMORY_EVENT, handler);

    const button = el.shadowRoot!.querySelector<HTMLButtonElement>(".edit-memory-btn");
    expect(button).not.toBeNull();
    button!.click();

    expect(handler).toHaveBeenCalledTimes(1);
    const event = handler.mock.calls[0]![0] as CustomEvent;
    expect(event.bubbles).toBe(true);
    expect(event.composed).toBe(true);
  });
});
