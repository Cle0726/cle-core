import { html, render } from "lit";
import { afterEach, describe, expect, it } from "vitest";
import "./process-status-pill.ts";
import type { ProcessStatusPill, ProcessStatusPillView } from "./process-status-pill.ts";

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
  const el = host.querySelector<ProcessStatusPill>("laolao-process-status");
  await el?.updateComplete;
  return host;
}

describe("laolao-process-status", () => {
  it("renders nothing when view is null", async () => {
    const host = await mount(html`<laolao-process-status .view=${null}></laolao-process-status>`);
    expect(host.querySelector(".pinkie-status-pill")).toBeNull();
  });

  it("renders nothing when state is empty", async () => {
    const view: ProcessStatusPillView = { state: "", phrase: "", time: "" };
    const host = await mount(html`<laolao-process-status .view=${view}></laolao-process-status>`);
    expect(host.querySelector(".pinkie-status-pill")).toBeNull();
  });

  it("renders the sticker, phrase and elapsed time for a live state", async () => {
    const view: ProcessStatusPillView = {
      state: "working",
      phrase: "碧琪在抛气球干活…",
      time: "3s",
    };
    const host = await mount(html`<laolao-process-status .view=${view}></laolao-process-status>`);
    const pill = host.querySelector(".pinkie-status-pill");
    expect(pill?.getAttribute("data-state")).toBe("working");
    expect(pill?.querySelector(".pinkie-status__face img")?.getAttribute("src")).toBe(
      "/laolao-pinkie-status-working.png",
    );
    expect(pill?.querySelector(".pinkie-status__phrase")?.textContent).toBe("碧琪在抛气球干活…");
    expect(pill?.querySelector(".pinkie-status__time")?.textContent).toBe("3s");
  });

  it("shimmers the phrase while busy, not once done or stopped", async () => {
    const busy: ProcessStatusPillView = { state: "thinking", phrase: "...", time: "" };
    const busyHost = await mount(
      html`<laolao-process-status .view=${busy}></laolao-process-status>`,
    );
    expect(busyHost.querySelector(".pinkie-status__phrase")?.classList.contains("is-shimmer")).toBe(
      true,
    );

    const done: ProcessStatusPillView = { state: "done", phrase: "完成啦！", time: "" };
    const doneHost = await mount(
      html`<laolao-process-status .view=${done}></laolao-process-status>`,
    );
    expect(doneHost.querySelector(".pinkie-status__phrase")?.classList.contains("is-shimmer")).toBe(
      false,
    );

    const oops: ProcessStatusPillView = { state: "oops", phrase: "oops", time: "" };
    const oopsHost = await mount(
      html`<laolao-process-status .view=${oops}></laolao-process-status>`,
    );
    expect(oopsHost.querySelector(".pinkie-status__phrase")?.classList.contains("is-shimmer")).toBe(
      false,
    );
  });
});
