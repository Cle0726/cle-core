/* @vitest-environment jsdom */
import { html, render } from "lit";
import { afterEach, describe, expect, it, vi } from "vitest";
import "./metre-version-switcher.ts";
import type { MetreVersionSwitcher } from "./metre-version-switcher.ts";
import type { TurnVersion, TurnVersionModel } from "../../state/turn-version-store.ts";

function version(overrides: Partial<TurnVersion> = {}): TurnVersion {
  return {
    id: "v1",
    text: "",
    status: "complete",
    isDraft: true,
    createdAt: 0,
    ...overrides,
  };
}

function model(overrides: Partial<TurnVersionModel> = {}): TurnVersionModel {
  return {
    versions: [version()],
    currentIndex: 0,
    adoptedId: null,
    ...overrides,
  };
}

async function mountSwitcher(initial: TurnVersionModel): Promise<{
  container: HTMLDivElement;
  el: MetreVersionSwitcher;
}> {
  const container = document.createElement("div");
  document.body.append(container);
  render(html`<metre-version-switcher .model=${initial}></metre-version-switcher>`, container);
  const el = container.querySelector("metre-version-switcher") as MetreVersionSwitcher;
  await el.updateComplete;
  return { container, el };
}

afterEach(() => {
  document.body.innerHTML = "";
});

describe("metre-version-switcher", () => {
  it("disables both step buttons and shows 1 / 1 for a single version", async () => {
    const { el } = await mountSwitcher(model());

    const prev = el.shadowRoot!.querySelector('button[aria-label="上一版"]') as HTMLButtonElement;
    const next = el.shadowRoot!.querySelector('button[aria-label="下一版"]') as HTMLButtonElement;
    expect(prev.disabled).toBe(true);
    expect(next.disabled).toBe(true);
    expect(el.shadowRoot!.querySelector(".label")!.textContent).toBe("1 / 1");
  });

  it("shows the adopt button enabled for a single complete, not-yet-adopted version", async () => {
    const { el } = await mountSwitcher(model({ versions: [version({ status: "complete" })] }));

    const adopt = el.shadowRoot!.querySelector(".adopt") as HTMLButtonElement;
    expect(adopt.disabled).toBe(false);
    expect(adopt.textContent?.trim()).toBe("采纳此版");
  });

  it("disables the adopt button while the single version is still streaming", async () => {
    const { el } = await mountSwitcher(model({ versions: [version({ status: "streaming" })] }));

    const adopt = el.shadowRoot!.querySelector(".adopt") as HTMLButtonElement;
    expect(adopt.disabled).toBe(true);
  });

  it("paginates across multiple versions and disables the previous button on the first page", async () => {
    const versions = [version({ id: "v1" }), version({ id: "v2" }), version({ id: "v3" })];
    const { el } = await mountSwitcher(model({ versions, currentIndex: 0 }));

    const prev = el.shadowRoot!.querySelector('button[aria-label="上一版"]') as HTMLButtonElement;
    const next = el.shadowRoot!.querySelector('button[aria-label="下一版"]') as HTMLButtonElement;
    expect(prev.disabled).toBe(true);
    expect(next.disabled).toBe(false);
    expect(el.shadowRoot!.querySelector(".label")!.textContent).toBe("1 / 3");
  });

  it("disables the next button on the last page", async () => {
    const versions = [version({ id: "v1" }), version({ id: "v2" }), version({ id: "v3" })];
    const { el } = await mountSwitcher(model({ versions, currentIndex: 2 }));

    const prev = el.shadowRoot!.querySelector('button[aria-label="上一版"]') as HTMLButtonElement;
    const next = el.shadowRoot!.querySelector('button[aria-label="下一版"]') as HTMLButtonElement;
    expect(prev.disabled).toBe(false);
    expect(next.disabled).toBe(true);
    expect(el.shadowRoot!.querySelector(".label")!.textContent).toBe("3 / 3");
  });

  it("enables both step buttons on a middle page", async () => {
    const versions = [version({ id: "v1" }), version({ id: "v2" }), version({ id: "v3" })];
    const { el } = await mountSwitcher(model({ versions, currentIndex: 1 }));

    const prev = el.shadowRoot!.querySelector('button[aria-label="上一版"]') as HTMLButtonElement;
    const next = el.shadowRoot!.querySelector('button[aria-label="下一版"]') as HTMLButtonElement;
    expect(prev.disabled).toBe(false);
    expect(next.disabled).toBe(false);
  });

  it("dispatches version-navigated with the stepped model when clicking next", async () => {
    const versions = [version({ id: "v1" }), version({ id: "v2" })];
    const { el } = await mountSwitcher(model({ versions, currentIndex: 0 }));
    const handler = vi.fn();
    el.addEventListener("version-navigated", handler);

    (el.shadowRoot!.querySelector('button[aria-label="下一版"]') as HTMLButtonElement).click();
    await el.updateComplete;

    expect(handler).toHaveBeenCalledTimes(1);
    const detail = handler.mock.calls[0]![0].detail;
    expect(detail.model.currentIndex).toBe(1);
    expect(el.shadowRoot!.querySelector(".label")!.textContent).toBe("2 / 2");
  });

  it("dispatches version-navigated when clicking previous", async () => {
    const versions = [version({ id: "v1" }), version({ id: "v2" })];
    const { el } = await mountSwitcher(model({ versions, currentIndex: 1 }));
    const handler = vi.fn();
    el.addEventListener("version-navigated", handler);

    (el.shadowRoot!.querySelector('button[aria-label="上一版"]') as HTMLButtonElement).click();
    await el.updateComplete;

    expect(handler).toHaveBeenCalledTimes(1);
    expect(el.shadowRoot!.querySelector(".label")!.textContent).toBe("1 / 2");
  });

  it("does not dispatch version-navigated when clicking a disabled step button", async () => {
    const { el } = await mountSwitcher(model());
    const handler = vi.fn();
    el.addEventListener("version-navigated", handler);

    (el.shadowRoot!.querySelector('button[aria-label="下一版"]') as HTMLButtonElement).click();
    await el.updateComplete;

    expect(handler).not.toHaveBeenCalled();
  });

  it("dispatches version-adopted with the version id when clicking adopt", async () => {
    const versions = [version({ id: "v1", status: "complete" })];
    const { el } = await mountSwitcher(model({ versions }));
    const handler = vi.fn();
    el.addEventListener("version-adopted", handler);

    (el.shadowRoot!.querySelector(".adopt") as HTMLButtonElement).click();
    await el.updateComplete;

    expect(handler).toHaveBeenCalledTimes(1);
    expect(handler.mock.calls[0]![0].detail.versionId).toBe("v1");
    expect(el.shadowRoot!.querySelector(".adopt")!.getAttribute("data-adopted")).toBe("true");
    expect(el.shadowRoot!.querySelector(".adopt")!.textContent).toBe("已采纳此版");
  });

  it("does not dispatch version-adopted when the current version is still streaming", async () => {
    const versions = [version({ id: "v1", status: "streaming" })];
    const { el } = await mountSwitcher(model({ versions }));
    const handler = vi.fn();
    el.addEventListener("version-adopted", handler);

    (el.shadowRoot!.querySelector(".adopt") as HTMLButtonElement).click();
    await el.updateComplete;

    expect(handler).not.toHaveBeenCalled();
  });

  it("shows a status label per version, with the error status styled via data-status", async () => {
    const { el } = await mountSwitcher(model({ versions: [version({ status: "error" })] }));

    const status = el.shadowRoot!.querySelector(".status") as HTMLElement;
    expect(status.textContent).toBe("出错");
    expect(status.getAttribute("data-status")).toBe("error");
  });

  it("shows the streaming status label", async () => {
    const { el } = await mountSwitcher(model({ versions: [version({ status: "streaming" })] }));

    expect(el.shadowRoot!.querySelector(".status")!.textContent).toBe("正在生成…");
  });

  it("supports ArrowRight/ArrowLeft keyboard navigation on the group", async () => {
    const versions = [version({ id: "v1" }), version({ id: "v2" }), version({ id: "v3" })];
    const { el } = await mountSwitcher(model({ versions, currentIndex: 1 }));
    const group = el.shadowRoot!.querySelector('[role="group"]') as HTMLElement;

    group.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowRight", bubbles: true }));
    await el.updateComplete;
    expect(el.shadowRoot!.querySelector(".label")!.textContent).toBe("3 / 3");

    group.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowLeft", bubbles: true }));
    await el.updateComplete;
    expect(el.shadowRoot!.querySelector(".label")!.textContent).toBe("2 / 3");
  });

  it("leaves browser history shortcuts alone", async () => {
    const versions = [version({ id: "v1" }), version({ id: "v2" })];
    const { el } = await mountSwitcher(model({ versions, currentIndex: 0 }));
    const group = el.shadowRoot!.querySelector('[role="group"]')!;
    const event = new KeyboardEvent("keydown", {
      key: "ArrowRight", altKey: true, bubbles: true, cancelable: true,
    });
    group.dispatchEvent(event);
    await el.updateComplete;
    expect(event.defaultPrevented).toBe(false);
    expect(el.shadowRoot!.querySelector(".label")!.textContent).toBe("1 / 2");
  });

  it("ignores unrelated key presses", async () => {
    const versions = [version({ id: "v1" }), version({ id: "v2" })];
    const { el } = await mountSwitcher(model({ versions, currentIndex: 0 }));
    const group = el.shadowRoot!.querySelector('[role="group"]') as HTMLElement;

    group.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
    await el.updateComplete;
    expect(el.shadowRoot!.querySelector(".label")!.textContent).toBe("1 / 2");
  });

  it("jumpTo navigates directly to a version by id and dispatches version-navigated", async () => {
    const versions = [version({ id: "v1" }), version({ id: "v2" }), version({ id: "v3" })];
    const { el } = await mountSwitcher(model({ versions, currentIndex: 0 }));
    const handler = vi.fn();
    el.addEventListener("version-navigated", handler);

    el.jumpTo("v3");
    await el.updateComplete;

    expect(handler).toHaveBeenCalledTimes(1);
    expect(el.shadowRoot!.querySelector(".label")!.textContent).toBe("3 / 3");
  });

  it("jumpTo is a no-op for an unknown id", async () => {
    const versions = [version({ id: "v1" }), version({ id: "v2" })];
    const { el } = await mountSwitcher(model({ versions, currentIndex: 0 }));
    const handler = vi.fn();
    el.addEventListener("version-navigated", handler);

    el.jumpTo("does-not-exist");
    await el.updateComplete;

    expect(handler).not.toHaveBeenCalled();
    expect(el.shadowRoot!.querySelector(".label")!.textContent).toBe("1 / 2");
  });

  it("exposes an aria-live announcer mirroring the current position, with no third-party brand text anywhere", async () => {
    const versions = [version({ id: "v1" }), version({ id: "v2" })];
    const { el } = await mountSwitcher(model({ versions, currentIndex: 0 }));

    const announce = el.shadowRoot!.querySelector(".announce") as HTMLElement;
    expect(announce.getAttribute("aria-live")).toBe("polite");
    expect(announce.textContent).toBe("1 / 2");

    const fullText = el.shadowRoot!.textContent ?? "";
    for (const brand of ["Claude", "OpenAI", "Codex", "Gemini", "GPT", "Anthropic"]) {
      expect(fullText).not.toContain(brand);
    }
  });
});

describe("version switcher focus", () => {
  it("keeps keyboard navigation available when either step becomes disabled", async () => {
    const { el } = await mountSwitcher(model({ versions: [version(), version({ id: "v2" })] }));
    const root = el.shadowRoot!;
    const group = root.querySelector<HTMLElement>(".switcher")!;
    for (const step of ["下一版", "上一版"]) {
      const button = root.querySelector<HTMLButtonElement>(`[aria-label="${step}"]`)!;
      button.focus();
      button.click();
      await el.updateComplete;
      expect(button.disabled).toBe(true);
      expect(root.activeElement).toBe(group);
    }
    root.activeElement!.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowRight", bubbles: true }));
    expect(el.model.currentIndex).toBe(1);
  });

  it("keeps focus in the group when adoption replaces the button", async () => {
    const { el } = await mountSwitcher(model());
    const root = el.shadowRoot!;
    const adopt = root.querySelector<HTMLButtonElement>("button.adopt")!;
    adopt.focus();
    adopt.click();
    await el.updateComplete;
    expect(root.activeElement).toBe(root.querySelector(".switcher"));
  });

  it("leaves external focus alone when a model update disables a button", async () => {
    const { el, container } = await mountSwitcher(model({ versions: [version(), version({ id: "v2" })] }));
    const outside = document.createElement("button");
    container.append(outside);
    outside.focus();
    el.jumpTo("v2");
    await el.updateComplete;
    expect(document.activeElement).toBe(outside);
  });
});

it("does not adopt an unseen version from the previous render's button", async () => {
  const { el } = await mountSwitcher(model({ versions: [version(), version({ id: "v2" })] }));
  const adopted = vi.fn();
  el.addEventListener("version-adopted", adopted);
  const button = el.shadowRoot!.querySelector<HTMLButtonElement>("button.adopt")!;
  el.jumpTo("v2");
  button.click();
  expect(adopted).not.toHaveBeenCalled();
  expect(el.model.adoptedId).toBeNull();
  await el.updateComplete;
  el.shadowRoot!.querySelector<HTMLButtonElement>("button.adopt")!.click();
  expect(el.model.adoptedId).toBe("v2");
  expect(adopted).toHaveBeenCalledTimes(1);
});
