// @vitest-environment jsdom
import { html, render } from "lit";
import { afterEach, describe, expect, it } from "vitest";
import {
  formatElapsedDuration,
  formatIdleNotice,
  formatVoiceTimeSpan,
  formatVoiceUsage,
  MetreProgramCard,
  type ProgramStepItem,
  type ProgramVoiceMetricItem,
} from "./metre-program-card.ts";

async function mountCard(props: {
  steps?: readonly ProgramStepItem[];
  voices?: readonly ProgramVoiceMetricItem[];
  loading?: boolean;
  now?: number;
}): Promise<{ container: HTMLDivElement; el: MetreProgramCard }> {
  const container = document.createElement("div");
  document.body.append(container);
  render(
    html`<metre-program-card
      .steps=${props.steps ?? []}
      .voices=${props.voices ?? []}
      .loading=${props.loading ?? false}
      .now=${props.now ?? 0}
    ></metre-program-card>`,
    container,
  );
  const el = container.querySelector("metre-program-card") as MetreProgramCard;
  await el.updateComplete;
  return { container, el };
}

afterEach(() => {
  document.body.innerHTML = "";
});

describe("formatElapsedDuration", () => {
  it("returns an empty string when startedAt is null", () => {
    expect(formatElapsedDuration(null, null, 1000)).toBe("");
  });

  it("formats seconds under a minute", () => {
    expect(formatElapsedDuration(1000, null, 13_000)).toBe("12秒");
  });

  it("formats minutes and seconds under an hour", () => {
    expect(formatElapsedDuration(0, null, 3 * 60_000 + 15_000)).toBe("3分15秒");
  });

  it("formats hours and minutes at or over an hour", () => {
    expect(formatElapsedDuration(0, null, 60 * 60_000 + 5 * 60_000)).toBe("1小时05分");
  });

  it("uses endedAt instead of now once the voice has finished", () => {
    expect(formatElapsedDuration(1000, 13_000, 999_999)).toBe("12秒");
  });
});

describe("formatVoiceTimeSpan", () => {
  it("returns an empty string when startedAt is null", () => {
    expect(formatVoiceTimeSpan(null, null)).toBe("");
  });

  it("formats a closed span as HH:MM–HH:MM", () => {
    const started = new Date(2026, 11, 7, 9, 5).getTime();
    const ended = new Date(2026, 11, 7, 9, 20).getTime();
    expect(formatVoiceTimeSpan(started, ended)).toBe("09:05–09:20");
  });

  it("formats an open span as 'HH:MM 起' while still running", () => {
    const started = new Date(2026, 11, 7, 14, 30).getTime();
    expect(formatVoiceTimeSpan(started, null)).toBe("14:30 起");
  });
});

describe("formatIdleNotice", () => {
  it("returns null when lastActiveAt is null", () => {
    expect(formatIdleNotice(null, 100_000)).toBeNull();
  });

  it("returns null while still within the threshold", () => {
    expect(formatIdleNotice(100_000, 100_000 + 59_000)).toBeNull();
  });

  it("reports whole minutes of idle time at or past the threshold", () => {
    expect(formatIdleNotice(0, 60_000)).toBe("1分钟没有动静");
    expect(formatIdleNotice(0, 5 * 60_000)).toBe("5分钟没有动静");
  });

  it("honors a custom threshold", () => {
    expect(formatIdleNotice(0, 30_000, 10_000)).toBe("1分钟没有动静");
  });
});

describe("formatVoiceUsage", () => {
  it("returns an empty string rather than fabricating a zero when usage is null/undefined", () => {
    expect(formatVoiceUsage(null)).toBe("");
    expect(formatVoiceUsage(undefined)).toBe("");
  });

  it("returns an empty string when usage is genuinely all-zero", () => {
    expect(formatVoiceUsage({ inputTokens: 0, outputTokens: 0, totalTokens: 0, points: 0 })).toBe(
      "",
    );
  });

  it("formats compact token counts without points", () => {
    expect(
      formatVoiceUsage({ inputTokens: 800, outputTokens: 400, totalTokens: 1200, points: 0 }),
    ).toBe("1.2k tokens");
  });

  it("formats compact token counts with points appended", () => {
    expect(
      formatVoiceUsage({ inputTokens: 800, outputTokens: 400, totalTokens: 1200, points: 3 }),
    ).toBe("1.2k tokens · 3点");
  });
});

describe("metre-program-card", () => {
  it("shows the loading copy when loading and no steps have arrived yet", async () => {
    const { el } = await mountCard({ loading: true });
    expect(el.shadowRoot!.querySelector(".loading")?.textContent).toContain("正在读取");
    expect(el.shadowRoot!.querySelector(".step-list")).toBeNull();
  });

  it("shows the empty-state message when not loading and there are no steps", async () => {
    const { el } = await mountCard({});
    expect(el.shadowRoot!.querySelector(".empty")?.textContent).toContain("暂无节目安排");
  });

  it("renders all four step states with their Chinese tags", async () => {
    const steps: ProgramStepItem[] = [
      { id: "s1", text: "第一步", state: "done" },
      { id: "s2", text: "第二步", state: "active" },
      { id: "s3", text: "第三步", state: "stuck" },
      { id: "s4", text: "第四步", state: "pending" },
    ];
    const { el } = await mountCard({ steps });
    const items = el.shadowRoot!.querySelectorAll(".step-item");
    expect(items).toHaveLength(4);
    expect(items[0]!.querySelector(".step-tag")?.textContent).toBe("已完成");
    expect(items[1]!.querySelector(".step-tag")?.textContent).toBe("进行中");
    expect(items[2]!.querySelector(".step-tag")?.textContent).toBe("卡住");
    expect(items[3]!.querySelector(".step-tag")?.textContent).toBe("待办");
  });

  it("does not render a voice strip when there are no voices", async () => {
    const { el } = await mountCard({ steps: [{ id: "s1", text: "步骤", state: "active" }] });
    expect(el.shadowRoot!.querySelector(".voice-strip")).toBeNull();
  });

  it("renders per-voice metrics: time span, elapsed, doingText, failReason, and usage", async () => {
    const now = new Date(2026, 11, 7, 10, 0).getTime();
    const started = new Date(2026, 11, 7, 9, 0).getTime();
    const voices: ProgramVoiceMetricItem[] = [
      {
        threadId: "t-run",
        title: "运行中声部",
        mark: "run",
        startedAt: started,
        endedAt: null,
        doingText: "读取文件",
        usage: { inputTokens: 100, outputTokens: 100, totalTokens: 200, points: 1 },
      },
      {
        threadId: "t-fail",
        title: "失败声部",
        mark: "fail",
        startedAt: started,
        endedAt: now,
        failReason: "网关连接中断",
      },
    ];
    const { el } = await mountCard({ voices, now });
    const metrics = el.shadowRoot!.querySelectorAll(".voice-metric");
    expect(metrics).toHaveLength(2);

    const first = metrics[0]!;
    expect(first.querySelector(".voice-title")?.textContent).toBe("运行中声部");
    expect(first.querySelector(".voice-span")?.textContent).toBe("09:00 起");
    expect(first.querySelector(".voice-elapsed")?.textContent).toBe("1小时00分");
    expect(first.querySelector(".voice-doing")?.textContent).toContain("读取文件");
    expect(first.querySelector(".voice-usage")?.textContent).toContain("200");
    expect(first.querySelector(".voice-usage")?.textContent).toContain("1点");
    expect(first.querySelector(".voice-fail")).toBeNull();

    const second = metrics[1]!;
    expect(second.querySelector(".voice-span")?.textContent).toBe("09:00–10:00");
    expect(second.querySelector(".voice-fail")?.textContent).toBe("网关连接中断");
    expect(second.querySelector(".voice-doing")).toBeNull();
    expect(second.querySelector(".voice-usage")).toBeNull();
  });

  it("shows the idle notice only for running voices past the threshold, never fabricating one", async () => {
    const now = 10 * 60_000;
    const voices: ProgramVoiceMetricItem[] = [
      {
        threadId: "idle-run",
        title: "安静中的运行声部",
        mark: "run",
        startedAt: 0,
        endedAt: null,
        lastActiveAt: 0,
      },
      {
        threadId: "fresh-run",
        title: "刚活跃的运行声部",
        mark: "run",
        startedAt: 0,
        endedAt: null,
        lastActiveAt: now - 1000,
      },
      {
        threadId: "done-idle",
        title: "已完成声部",
        mark: "done",
        startedAt: 0,
        endedAt: now,
        lastActiveAt: 0,
      },
    ];
    const { el } = await mountCard({ voices, now });
    const metrics = el.shadowRoot!.querySelectorAll(".voice-metric");
    expect(metrics[0]!.querySelector(".voice-idle")?.textContent).toBe("10分钟没有动静");
    expect(metrics[1]!.querySelector(".voice-idle")).toBeNull();
    // A finished voice never shows the idle warning, even if its lastActiveAt is stale.
    expect(metrics[2]!.querySelector(".voice-idle")).toBeNull();
  });

  it("never renders fake sample rows: an empty model produces no step or voice items", async () => {
    const { el } = await mountCard({});
    expect(el.shadowRoot!.querySelectorAll(".step-item")).toHaveLength(0);
    expect(el.shadowRoot!.querySelectorAll(".voice-metric")).toHaveLength(0);
  });
});
