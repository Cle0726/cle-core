/* @vitest-environment jsdom */
// Control UI tests cover the native side-by-side composer controls (K6-8d).
import { render } from "lit";
import { describe, expect, it, vi } from "vitest";
import { SIDE_BY_SIDE_COPY, SIDE_BY_SIDE_MESSAGES } from "../side-by-side-helpers.ts";
import { renderSideBySideComposerControls } from "./side-by-side-composer-controls.ts";

function mount(tpl: ReturnType<typeof renderSideBySideComposerControls>): HTMLDivElement {
  const host = document.createElement("div");
  render(tpl, host);
  return host;
}

describe("renderSideBySideComposerControls", () => {
  it("renders the off toggle with no pick row", () => {
    const onToggle = vi.fn();
    const host = mount(
      renderSideBySideComposerControls({
        toggleState: { on: false, why: "", disabled: false, tip: "hint" },
        pickRow: null,
        onToggle,
        onPickChange: vi.fn(),
      }),
    );
    const toggle = host.querySelector<HTMLButtonElement>(".pinkie-sbs-toggle");
    expect(toggle).not.toBeNull();
    expect(toggle?.classList.contains("is-on")).toBe(false);
    expect(toggle?.getAttribute("aria-pressed")).toBe("false");
    expect(host.querySelector(".pinkie-sbs-models")).toBeNull();
    toggle?.click();
    expect(onToggle).toHaveBeenCalledOnce();
  });

  it("keeps the disabled toggle named without rendering explanatory tooltips", () => {
    const host = mount(
      renderSideBySideComposerControls({
        toggleState: {
          on: false,
          why: SIDE_BY_SIDE_COPY.noSession,
          disabled: true,
          tip: SIDE_BY_SIDE_COPY.noSession,
        },
        pickRow: null,
        onToggle: vi.fn(),
        onPickChange: vi.fn(),
      }),
    );
    const toggle = host.querySelector<HTMLButtonElement>(".pinkie-sbs-toggle");
    expect(toggle?.disabled).toBe(true);
    expect(toggle?.getAttribute("aria-label")).toBe(SIDE_BY_SIDE_COPY.title);
    expect(toggle?.textContent?.trim()).toBe(SIDE_BY_SIDE_COPY.title);
    expect(toggle?.hasAttribute("title")).toBe(false);
    expect(toggle?.hasAttribute("data-pinkie-tooltip")).toBe(false);
  });

  it("renders the armed pick row with both selects and the invalid hint", () => {
    const onPickChange = vi.fn();
    const host = mount(
      renderSideBySideComposerControls({
        toggleState: { on: true, why: "", disabled: false, tip: SIDE_BY_SIDE_COPY.armedTip },
        pickRow: {
          pick: ["p/a", "p/a"],
          options: [
            { value: "p/a", label: "模型甲" },
            { value: "p/b", label: "模型乙" },
          ],
        },
        onToggle: vi.fn(),
        onPickChange,
      }),
    );
    expect(host.querySelector(".pinkie-sbs-toggle")?.classList.contains("is-on")).toBe(true);
    const row = host.querySelector(".pinkie-sbs-models");
    expect(row?.classList.contains("is-invalid")).toBe(true);
    const selects = host.querySelectorAll<HTMLSelectElement>(".pinkie-sbs-pick__select");
    expect(selects).toHaveLength(2);
    expect(selects[0]?.value).toBe("p/a");
    expect(selects[1]?.value).toBe("p/a");
    expect(host.querySelector(".pinkie-sbs-models__hint")?.textContent).toBe(
      SIDE_BY_SIDE_MESSAGES.PICK_TWO,
    );
    selects[1]!.value = "p/b";
    selects[1]!.dispatchEvent(new Event("change", { bubbles: true }));
    expect(onPickChange).toHaveBeenCalledWith(1, "p/b");
  });

  it("keeps a picked model not present in the catalog as a synthetic option", () => {
    const host = mount(
      renderSideBySideComposerControls({
        toggleState: { on: true, why: "", disabled: false, tip: "" },
        pickRow: {
          pick: ["p/gone", ""],
          options: [{ value: "p/a", label: "模型甲" }],
          modelNames: new Map([["p/gone", "模型已下架"]]),
        },
        onToggle: vi.fn(),
        onPickChange: vi.fn(),
      }),
    );
    const leftSelect = host.querySelectorAll<HTMLSelectElement>(".pinkie-sbs-pick__select")[0];
    expect(leftSelect?.value).toBe("p/gone");
    const options = [...(leftSelect?.options ?? [])].map((option) => option.textContent?.trim());
    expect(options).toContain("模型已下架");
  });
});
