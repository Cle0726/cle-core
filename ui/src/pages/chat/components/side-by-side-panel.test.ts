/* @vitest-environment jsdom */
import { render } from "lit";
import { describe, expect, it, vi } from "vitest";
import { renderSideBySidePanel } from "./side-by-side-panel.ts";

describe("side-by-side panel", () => {
  it("renders the running sides and forwards stop and adoption actions", () => {
    const root = document.createElement("div");
    const abort = vi.fn();
    const adopt = vi.fn();
    render(
      renderSideBySidePanel({
        sessionKey: "agent:main:main",
        mode: "default",
        busy: false,
        view: {
          phase: "running",
          sides: {
            left: { model: "a/one", status: "final" },
            right: { model: "b/two", status: "running" },
          },
          usage: {
            sides: { left: { inputTokens: 100, outputTokens: 10, totalTokens: 110 } },
            total: { totalTokens: 220 },
          },
        },
        texts: { left: "<safe>", right: "stream" },
        onAbort: abort,
        onAdopt: adopt,
        onDiscard: vi.fn(),
        onDismiss: vi.fn(),
      }),
      root,
    );
    expect(root.querySelector('[data-side="left"] .pinkie-sbs__text')?.textContent).toBe("<safe>");
    expect(root.querySelector('[data-side="left"] .pinkie-sbs__text')?.children).toHaveLength(0);
    expect(root.querySelector('[data-side="left"] .pinkie-sbs__usage')?.textContent).toContain(
      "100",
    );
    expect(
      (root.querySelector('[data-side="right"] .pinkie-sbs__adopt') as HTMLButtonElement).disabled,
    ).toBe(true);
    (root.querySelector('[data-side="right"] .pinkie-sbs__stop') as HTMLButtonElement).click();
    (root.querySelector('[data-side="left"] .pinkie-sbs__adopt') as HTMLButtonElement).click();
    (root.querySelector(".pinkie-sbs__stop-all") as HTMLButtonElement).click();
    expect(abort.mock.calls).toEqual([["right"], []]);
    expect(adopt).toHaveBeenCalledWith("left");
  });
  it("shows errors and the lost state", () => {
    const root = document.createElement("div");
    const dismiss = vi.fn();
    const base = {
      sessionKey: "key",
      mode: "metre",
      busy: false,
      texts: { left: "", right: "" },
      onAbort: vi.fn(),
      onAdopt: vi.fn(),
      onDiscard: vi.fn(),
      onDismiss: dismiss,
    };
    render(
      renderSideBySidePanel({
        ...base,
        view: {
          phase: "choosing",
          sides: { left: { status: "error", error: "failed" }, right: { status: "aborted" } },
        },
      }),
      root,
    );
    expect(root.textContent).toContain("\u8fd9\u4e00\u8fb9\u6ca1\u7b54\u5b8c\uff1afailed");
    expect(root.textContent).toContain(
      "\u8fd9\u4e00\u8fb9\u505c\u4e0b\u4e86\uff0c\u6ca1\u7b54\u5b8c",
    );
    render(renderSideBySidePanel({ ...base, view: { phase: "lost", message: "lost" } }), root);
    expect(root.textContent).toContain("lost");
    (root.querySelector("button") as HTMLButtonElement).click();
    expect(dismiss).toHaveBeenCalledOnce();
  });
  it("applies metre copy/class, formats total usage, and disables actions while starting", () => {
    const root = document.createElement("div");
    render(
      renderSideBySidePanel({
        sessionKey: "agent:main:main",
        mode: "metre",
        busy: false,
        question: "Compare two approaches",
        view: {
          phase: "starting",
          models: ["p/a", "p/b"],
          sides: {
            left: { model: "p/a", status: "running" },
            right: { model: "p/b", status: "running" },
          },
          usage: {
            total: { inputTokens: 200, outputTokens: 50, totalTokens: 250 },
          },
        },
        texts: { left: "", right: "" },
        onAbort: vi.fn(),
        onAdopt: vi.fn(),
        onDiscard: vi.fn(),
        onDismiss: vi.fn(),
      }),
      root,
    );
    expect(root.querySelector(".pinkie-sbs")?.classList.contains("pinkie-sbs--metre")).toBe(true);
    expect(root.querySelector(".pinkie-sbs__ask")?.textContent).toBe("Compare two approaches");
    expect(root.querySelector(".pinkie-sbs__total")?.textContent).toContain("250");
    expect(root.querySelector(".pinkie-sbs__stop")).toBeNull();
    expect(root.querySelector(".pinkie-sbs__stop-all")).toBeNull();
    const adopts = [...root.querySelectorAll<HTMLButtonElement>(".pinkie-sbs__adopt")];
    expect(adopts.map((button) => button.textContent?.trim())).toEqual([
      "留下这一边",
      "留下这一边",
    ]);
    expect(adopts.every((button) => button.disabled)).toBe(true);
    const discard = root.querySelector<HTMLButtonElement>(".pinkie-sbs__discard");
    expect(discard?.textContent?.trim()).toBe("都不留，回到刚才");
    expect(discard?.disabled).toBe(true);
  });
});
