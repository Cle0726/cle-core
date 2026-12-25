import { html, render } from "lit";
import { afterEach, describe, expect, it } from "vitest";
import "./process-thinking-box.ts";
import type { ProcessCardEpisodeTypingView } from "../process-card-controller.ts";
import type { ProcessThinkingBox, ProcessThinkingSlotEpisode } from "./process-thinking-box.ts";

const mounted: HTMLElement[] = [];

afterEach(() => {
  for (const host of mounted.splice(0)) {
    host.remove();
  }
});

// LitElement only performs its first update once `connectedCallback` fires,
// which jsdom only calls once the element is attached to `document`. A
// detached host (never appended) would leave `updateComplete` unresolved
// forever, so every mount here is appended to `document.body` and cleaned
// up in `afterEach`.
async function mount(template: unknown): Promise<HTMLElement> {
  const host = document.createElement("div");
  document.body.append(host);
  mounted.push(host);
  render(template, host);
  await Promise.all(
    [...host.querySelectorAll<ProcessThinkingBox>("laolao-process-thinking")].map(
      (el) => el.updateComplete,
    ),
  );
  return host;
}

function typing(
  overrides: Partial<ProcessCardEpisodeTypingView> = {},
): ProcessCardEpisodeTypingView {
  return {
    typed: 0,
    isTyping: false,
    holding: false,
    live: false,
    finishedAt: 0,
    dropTyping: false,
    episodeKey: "ep-0",
    index: 0,
    visibleText: "thinking about it",
    label: "正在思考",
    ...overrides,
  };
}

function episodeAt(
  seg: number,
  typingOverrides: Partial<ProcessCardEpisodeTypingView> = {},
): ProcessThinkingSlotEpisode {
  return {
    episode: { anchor: seg, legacy: seg === 0, pendingTool: false },
    typing: typing(typingOverrides),
  };
}

describe("laolao-process-thinking", () => {
  it("follows new live text, but preserves the position of a reader who opened the box", async () => {
    const host = await mount(html`<laolao-process-thinking
      .seg=${0}
      .rowCount=${1}
      .episodes=${[episodeAt(0, { live: true, visibleText: "first" })]}
    >
    </laolao-process-thinking>`);
    const element = host.querySelector<ProcessThinkingBox>("laolao-process-thinking")!;
    const body = element.querySelector<HTMLElement>(".pinkie-thinking__body")!;
    Object.defineProperty(body, "scrollHeight", { configurable: true, value: 240 });
    body.scrollTop = 12;
    element.episodes = [episodeAt(0, { live: true, visibleText: "first update" })];
    await element.updateComplete;
    expect(body.scrollTop).toBe(240);

    element.querySelector<HTMLButtonElement>(".pinkie-thinking__head")!.click();
    await element.updateComplete;
    body.scrollTop = 34;
    element.episodes = [episodeAt(0, { live: true, visibleText: "second update" })];
    await element.updateComplete;
    expect(body.scrollTop).toBe(34);
  });

  it("keeps a newly typing burst compact, enters once, and folds after it settles", async () => {
    const host = await mount(html`<laolao-process-thinking
      .episodes=${[episodeAt(0, { live: true, isTyping: true })]}
    ></laolao-process-thinking>`);
    const element = host.querySelector<ProcessThinkingBox>("laolao-process-thinking")!;
    const box = () => element.querySelector(".pinkie-thinking")!;
    const head = () => element.querySelector<HTMLButtonElement>(".pinkie-thinking__head")!;
    expect(box().classList.contains("is-entering")).toBe(true);
    expect(box().classList.contains("is-open")).toBe(false);
    expect(box().classList.contains("is-live")).toBe(true);
    expect(box().classList.contains("is-typing")).toBe(true);
    expect(head().getAttribute("aria-expanded")).toBe("true");
    element.episodes = [episodeAt(0, { live: false, isTyping: false })];
    await element.updateComplete;
    expect(box().classList.contains("is-live")).toBe(false);
    expect(box().classList.contains("is-typing")).toBe(false);
    expect(box().classList.contains("is-open")).toBe(false);
    expect(head().getAttribute("aria-expanded")).toBe("false");
    head().click();
    await element.updateComplete;
    expect(box().classList.contains("is-open")).toBe(true);
  });

  it("does not fight wheel or touch readers, and resumes following when explicitly toggled", async () => {
    const host = await mount(html`<laolao-process-thinking
      .episodes=${[episodeAt(0, { live: true, visibleText: "first" })]}
    ></laolao-process-thinking>`);
    const element = host.querySelector<ProcessThinkingBox>("laolao-process-thinking")!;
    const body = element.querySelector<HTMLElement>(".pinkie-thinking__body")!;
    Object.defineProperty(body, "scrollHeight", { configurable: true, value: 240 });
    body.scrollTop = 14;
    body.dispatchEvent(new Event("wheel"));
    element.episodes = [episodeAt(0, { live: true, visibleText: "second" })];
    await element.updateComplete;
    expect(body.scrollTop).toBe(14);
    const head = element.querySelector<HTMLButtonElement>(".pinkie-thinking__head")!;
    head.click();
    await element.updateComplete;
    head.click();
    await element.updateComplete;
    element.episodes = [episodeAt(0, { live: true, visibleText: "third" })];
    await element.updateComplete;
    expect(body.scrollTop).toBe(240);
    body.scrollTop = 15;
    body.dispatchEvent(new Event("touchmove"));
    element.episodes = [episodeAt(0, { live: true, visibleText: "fourth" })];
    await element.updateComplete;
    expect(body.scrollTop).toBe(15);
  });

  it("renders nothing when no episode is placed in this slot", async () => {
    const host = await mount(
      html`<laolao-process-thinking
        .seg=${0}
        .rowCount=${2}
        .episodes=${[]}
      ></laolao-process-thinking>`,
    );
    expect(host.querySelector(".pinkie-thinking")).toBeNull();
  });

  it("renders only the episode whose resolved slot matches this seg", async () => {
    const episodes = [episodeAt(0), episodeAt(1)];
    const host = await mount(
      html`<laolao-process-thinking
        .seg=${1}
        .rowCount=${2}
        .episodes=${episodes}
      ></laolao-process-thinking>`,
    );
    const boxes = host.querySelectorAll(".pinkie-thinking");
    expect(boxes).toHaveLength(1);
    expect(boxes[0].getAttribute("data-pinkie-ep")).toBe("ep-0");
  });

  it("skips an episode with no visible text yet", async () => {
    const episodes = [episodeAt(0, { visibleText: "" })];
    const host = await mount(
      html`<laolao-process-thinking
        .seg=${0}
        .rowCount=${2}
        .episodes=${episodes}
      ></laolao-process-thinking>`,
    );
    expect(host.querySelector(".pinkie-thinking")).toBeNull();
  });

  it("marks a live episode is-live and expands its accessible compact body without manual opening", async () => {
    const episodes = [episodeAt(0, { live: true })];
    const host = await mount(
      html`<laolao-process-thinking
        .seg=${0}
        .rowCount=${2}
        .episodes=${episodes}
      ></laolao-process-thinking>`,
    );
    const box = host.querySelector(".pinkie-thinking");
    expect(box?.classList.contains("is-live")).toBe(true);
    expect(box?.classList.contains("is-open")).toBe(false);
    expect(box?.querySelector(".pinkie-thinking__head")?.getAttribute("aria-expanded")).toBe(
      "true",
    );
  });

  it("starts closed when not live, and clicking the head toggles it open", async () => {
    const episodes = [episodeAt(0, { live: false })];
    const host = await mount(
      html`<laolao-process-thinking
        .seg=${0}
        .rowCount=${2}
        .episodes=${episodes}
      ></laolao-process-thinking>`,
    );
    const el = host.querySelector<ProcessThinkingBox>("laolao-process-thinking");
    const box = () => host.querySelector(".pinkie-thinking");
    expect(box()?.classList.contains("is-open")).toBe(false);
    const head = host.querySelector<HTMLButtonElement>(".pinkie-thinking__head");
    head?.click();
    await el?.updateComplete;
    expect(box()?.classList.contains("is-open")).toBe(true);
    head?.click();
    await el?.updateComplete;
    expect(box()?.classList.contains("is-open")).toBe(false);
  });

  it("renders the episode's label and visible text", async () => {
    const episodes = [episodeAt(0, { label: "想了一下", visibleText: "hello world" })];
    const host = await mount(
      html`<laolao-process-thinking
        .seg=${0}
        .rowCount=${2}
        .episodes=${episodes}
      ></laolao-process-thinking>`,
    );
    expect(host.querySelector(".pinkie-thinking__label")?.textContent).toBe("想了一下");
    expect(host.querySelector(".pinkie-thinking__text")?.textContent).toBe("hello world");
  });

  it("renders multiple episodes placed in the same slot", async () => {
    const episodes = [
      episodeAt(0, { episodeKey: "ep-a", index: 0 }),
      episodeAt(0, { episodeKey: "ep-b", index: 1 }),
    ];
    const host = await mount(
      html`<laolao-process-thinking
        .seg=${0}
        .rowCount=${2}
        .episodes=${episodes}
      ></laolao-process-thinking>`,
    );
    expect(host.querySelectorAll(".pinkie-thinking")).toHaveLength(2);
  });
});

describe("thinking-box accessibility", () => {
  const boxes = (host: HTMLElement) => [...host.querySelectorAll<HTMLElement>(".pinkie-thinking")];

  function readTargets(host: HTMLElement) {
    const targets = boxes(host).map((box) => {
      const head = box.querySelector<HTMLButtonElement>(".pinkie-thinking__head")!;
      const body = box.querySelector<HTMLElement>(".pinkie-thinking__body")!;
      expect(head.getAttribute("aria-controls")).toBe(body.id);
      expect(document.getElementById(body.id)).toBe(body);
      return body.id;
    });
    expect(new Set(targets).size).toBe(targets.length);
    return targets;
  }

  it("keeps identical episodes in separate light-DOM instances local to their own heads", async () => {
    const episodes = [episodeAt(0, { episodeKey: "fixture:pair#0" })];
    const host = await mount(html`
      <laolao-process-thinking .episodes=${episodes}></laolao-process-thinking>
      <laolao-process-thinking .episodes=${episodes}></laolao-process-thinking>
    `);
    expect(readTargets(host)).toHaveLength(2);
    expect(boxes(host).map((box) => box.dataset.pinkieEp)).toEqual([
      "fixture:pair#0",
      "fixture:pair#0",
    ]);
  });

  it("keeps local ownership for repeated and punctuation-colliding keys across renders", async () => {
    const episodes = ["unit:x", "unit_x", "unit:x"].map((episodeKey, index) =>
      episodeAt(0, { episodeKey, index, visibleText: "sample " + index }),
    );
    const host = await mount(
      html`<laolao-process-thinking .episodes=${episodes}></laolao-process-thinking>`,
    );
    const el = host.querySelector<ProcessThinkingBox>("laolao-process-thinking")!;
    const ids = readTargets(host);
    expect(ids).toHaveLength(3);
    const head = el.querySelector<HTMLButtonElement>("button")!;
    head.focus();
    el.episodes = [...episodes];
    await el.updateComplete;
    expect(readTargets(host)).toEqual(ids);
    expect(document.activeElement).toBe(head);
    el.episodes = [episodes[2]!, episodeAt(0, { visibleText: "" }), episodes[0]!];
    await el.updateComplete;
    expect(readTargets(host)).toHaveLength(2);
    expect(document.activeElement).toBe(head);
    expect(
      boxes(host).map((box) => box.querySelector(".pinkie-thinking__text")?.textContent),
    ).toEqual(["sample 2", "sample 0"]);
  });

  it("hides only the folded text, not its scroll container, and exposes it again when open", async () => {
    const episode = (live: boolean) => episodeAt(0, { live, visibleText: "sample" });
    const host = await mount(
      html`<laolao-process-thinking .episodes=${[episode(false)]}></laolao-process-thinking>`,
    );
    const el = host.querySelector<ProcessThinkingBox>("laolao-process-thinking")!;
    const [id] = readTargets(host);
    const head = el.querySelector<HTMLButtonElement>("button")!;
    const body = el.querySelector<HTMLElement>(".pinkie-thinking__body")!;
    for (const open of [false, true, false]) {
      el.episodes = [episode(open)];
      await el.updateComplete;
      expect(readTargets(host)).toEqual([id]);
      expect(head.getAttribute("aria-expanded")).toBe(String(open));
      expect(body.closest('[aria-hidden="true"]')).toBeNull();
      const text = body.querySelector(".pinkie-thinking__text")!;
      expect(text.getAttribute("aria-hidden")).toBe(open ? null : "true");
      expect(text.textContent).toBe("sample");
    }
  });
});
