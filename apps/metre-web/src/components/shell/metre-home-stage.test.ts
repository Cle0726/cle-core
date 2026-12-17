/* @vitest-environment jsdom */
import { html, render } from "lit";
import { afterEach, describe, expect, it } from "vitest";
import "./metre-home-stage.ts";
import type { MetreHomeStage } from "./metre-home-stage.ts";
import type { HomeStageModel } from "./metre-home-stage-logic.ts";
import { STAGE_MIN_HEIGHT_PX } from "./metre-home-stage-logic.ts";

function model(overrides: Partial<HomeStageModel> = {}): HomeStageModel {
  return {
    catStatus: "idle",
    guideText: "",
    ...overrides,
  };
}

async function mountHomeStage(value: HomeStageModel): Promise<{ container: HTMLDivElement; el: MetreHomeStage }> {
  const container = document.createElement("div");
  document.body.append(container);
  render(html`<metre-home-stage .model=${value}></metre-home-stage>`, container);
  const el = container.querySelector("metre-home-stage") as MetreHomeStage;
  await el.updateComplete;
  return { container, el };
}

afterEach(() => {
  document.body.innerHTML = "";
});

describe("metre-home-stage pixel M mark", () => {
  it("renders the real 13x11 pixel-M mark element (not the old 8x8 CSS-grid placeholder)", async () => {
    const { el } = await mountHomeStage(model());

    const mark = el.shadowRoot!.querySelector("metre-concert-mark");
    expect(mark).not.toBeNull();
    expect(mark!.classList.contains("mark")).toBe(true);
  });

  it("no longer renders the retired 8x8 CSS-grid placeholder markup", async () => {
    const { el } = await mountHomeStage(model());

    expect(el.shadowRoot!.querySelectorAll(".mark i")).toHaveLength(0);
  });
});

describe("metre-home-stage cat status strip", () => {
  const CASES: ReadonlyArray<{ readonly status: string; readonly label: string }> = [
    { status: "idle", label: "闲着" },
    { status: "think", label: "想着" },
    { status: "exec", label: "在跑" },
    { status: "waiting", label: "等你" },
    { status: "error", label: "出错了" },
    { status: "done", label: "做完了" },
  ];

  for (const { status, label } of CASES) {
    it(`shows the Chinese status text "${label}" for catStatus "${status}"`, async () => {
      const { el } = await mountHomeStage(model({ catStatus: status }));

      const statusEl = el.shadowRoot!.querySelector(".status");
      expect(statusEl).not.toBeNull();
      expect(statusEl!.getAttribute("role")).toBe("status");
      expect(statusEl!.getAttribute("aria-label")).toBe("黑猫状态");
      expect(statusEl!.textContent).toContain(label);
    });
  }

  it("falls back to the idle label for an unrecognized catStatus", async () => {
    const { el } = await mountHomeStage(model({ catStatus: "not-a-real-status" }));

    expect(el.shadowRoot!.querySelector(".status")!.textContent).toContain("闲着");
  });

  it("renders the status dot indicator alongside the label", async () => {
    const { el } = await mountHomeStage(model({ catStatus: "ask" }));

    expect(el.shadowRoot!.querySelector(".status .dot")).not.toBeNull();
  });
});

describe("metre-home-stage guide text", () => {
  it("renders the supplied guide text verbatim", async () => {
    const { el } = await mountHomeStage(model({ guideText: "和我说说你想做什么" }));

    expect(el.shadowRoot!.querySelector(".guide")!.textContent).toBe("和我说说你想做什么");
  });

  it("renders no guide paragraph when guideText is empty (no blank 16px row)", async () => {
    const { el } = await mountHomeStage(model({ guideText: "" }));

    expect(el.shadowRoot!.querySelector(".guide")).toBeNull();
    expect(el.shadowRoot!.querySelector(".status")).not.toBeNull();
  });

  it("defaults to the serif guide copy when no model property is supplied at all", async () => {
    const container = document.createElement("div");
    document.body.append(container);
    render(html`<metre-home-stage></metre-home-stage>`, container);
    const el = container.querySelector("metre-home-stage") as MetreHomeStage;
    await el.updateComplete;

    expect(el.shadowRoot!.querySelector(".guide")!.textContent).toBe("把一件事，按拍子做完。");
  });
});

describe("metre-home-stage bottom concert-hall stage", () => {
  it("renders the stage backdrop node, hidden from assistive tech, at the documented minimum height", async () => {
    const { el } = await mountHomeStage(model());

    const stage = el.shadowRoot!.querySelector(".stage");
    expect(stage).not.toBeNull();
    expect(stage!.getAttribute("aria-hidden")).toBe("true");
    expect((stage as HTMLElement).style.minHeight).toBe(`${STAGE_MIN_HEIGHT_PX}px`);
  });

  it("mounts the real pixel concert-hall skyline and black cat inside the stage backdrop", async () => {
    const { el } = await mountHomeStage(model());

    const stage = el.shadowRoot!.querySelector(".stage")!;
    expect(stage.querySelector("metre-concert-skyline")).not.toBeNull();
    expect(stage.querySelector("metre-concert-cat")).not.toBeNull();
  });

  it("also renders a standalone resting pixel-cat strip alongside the status pill", async () => {
    const { el } = await mountHomeStage(model());

    const rest = el.shadowRoot!.querySelector(".cat-rest");
    expect(rest).not.toBeNull();
    expect(rest!.querySelector("metre-concert-cat")).not.toBeNull();
  });
});

describe("metre-home-stage brand hygiene", () => {
  it("never emits the priority flag in its stylesheet", () => {
    const styles = String((metreHomeStageCtor()).styles);
    expect(styles).not.toContain(["!", "important"].join(""));
  });

  it("never mentions a third-party brand name anywhere in its rendered output", async () => {
    const { el } = await mountHomeStage(model({ guideText: "随便聊聊", catStatus: "think" }));

    const text = el.shadowRoot!.textContent ?? "";
    for (const brand of ["Claude", "OpenAI", "ChatGPT", "Anthropic", "Gemini"]) {
      expect(text).not.toContain(brand);
    }
  });
});

function metreHomeStageCtor(): { styles: unknown } {
  return customElements.get("metre-home-stage") as unknown as { styles: unknown };
}
