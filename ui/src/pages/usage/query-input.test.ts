import { render } from "lit";
import { afterEach, describe, expect, it, vi } from "vitest";
import { renderUsageQueryInput } from "./query-input.ts";

function actions() {
  return { onApplyQuery: vi.fn(), onQueryDraftChange: vi.fn() };
}

function mount(placeholder = "") {
  const host = document.createElement("div");
  document.body.append(host);
  const initial = { draft: "", label: "搜索会话", placeholder, actions: actions() };
  function paint(changes: Partial<typeof initial> = {}) {
    render(renderUsageQueryInput({ ...initial, ...changes }), host);
    return host.querySelector<HTMLInputElement>(".usage-query-input")!;
  }
  return { host, input: paint(), callbacks: initial.actions, paint };
}

function keydown(input: HTMLInputElement, key: string, init: KeyboardEventInit = {}) {
  const event = new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true, ...init });
  input.dispatchEvent(event);
  return event.defaultPrevented;
}

afterEach(() => {
  document.body.replaceChildren();
});

describe("native usage query input", () => {
  it("names the field even when the Metre placeholder must stay empty", () => {
    const { input } = mount();
    expect(input.getAttribute("aria-label")).toBe("搜索会话");
    expect(input.getAttribute("placeholder")).toBe("");
  });

  it("restores the browser's localized example when leaving Metre, without losing focus", () => {
    const { paint } = mount();
    const input = paint({ draft: "abcde" });
    input.focus();
    input.setSelectionRange(1, 3);
    const next = paint({
      draft: "abcde",
      label: "Search sessions",
      placeholder: "Filter sessions (e.g. has:errors)",
    });
    expect(next).toBe(input);
    expect(next.hasAttribute("aria-label")).toBe(false);
    expect(next.placeholder).toBe("Filter sessions (e.g. has:errors)");
    expect(document.activeElement).toBe(input);
    expect([input.selectionStart, input.selectionEnd]).toEqual([1, 3]);

    const back = paint({ draft: "abcde", label: "Search sessions" });
    expect(back).toBe(input);
    expect(back.placeholder).toBe("");
    expect(back.getAttribute("aria-label")).toBe("Search sessions");
    expect(document.activeElement).toBe(input);
    expect([input.selectionStart, input.selectionEnd]).toEqual([1, 3]);
  });

  it("keeps the example as a neighboring field's name with or without a draft", () => {
    const metre = mount();
    const placeholder = "筛选会话（例如 has:errors）";
    const other = mount(placeholder);
    for (const draft of ["", "has:errors", ""]) {
      const input = other.paint({ draft });
      expect(input.placeholder).toBe(placeholder);
      expect(input.hasAttribute("aria-label")).toBe(false);
      expect(metre.input.getAttribute("aria-label")).toBe("搜索会话");
    }
  });

  it("forwards typed drafts and clearing without committing the filter", () => {
    const { input, callbacks } = mount();
    for (const value of ["ab", "合成", ""]) {
      input.value = value;
      input.dispatchEvent(new Event("input", { bubbles: true }));
    }
    expect(callbacks.onQueryDraftChange.mock.calls).toEqual([["ab"], ["合成"], [""]]);
    expect(callbacks.onApplyQuery).not.toHaveBeenCalled();
  });

  it.each([false, true])("applies exactly once for Enter (shift=%s)", (shiftKey) => {
    const { input, callbacks } = mount();
    input.focus();
    expect(keydown(input, "Enter", { shiftKey })).toBe(true);
    expect(callbacks.onApplyQuery).toHaveBeenCalledTimes(1);
    expect(callbacks.onQueryDraftChange).not.toHaveBeenCalled();
    expect(document.activeElement).toBe(input);
  });

  it("does not apply an Enter already claimed in capture", () => {
    const { host, input, callbacks } = mount();
    host.addEventListener("keydown", (e) => e.preventDefault(), true);
    expect(keydown(input, "Enter")).toBe(true);
    expect(callbacks.onApplyQuery).not.toHaveBeenCalled();
  });

  it.each([{ isComposing: true }, { keyCode: 229 }])(
    "leaves Enter to the input method and accepts the next ordinary Enter: %o",
    (init) => {
      const { input, callbacks } = mount();
      input.focus();
      expect(keydown(input, "Enter", init)).toBe(false);
      expect(callbacks.onApplyQuery).not.toHaveBeenCalled();
      expect(document.activeElement).toBe(input);
      expect(keydown(input, "Enter")).toBe(true);
      expect(callbacks.onApplyQuery).toHaveBeenCalledTimes(1);
    },
  );

  it.each(["Escape", "Tab", " ", "ArrowLeft"])("leaves %s alone", (key) => {
    const { input, callbacks } = mount();
    expect(keydown(input, key)).toBe(false);
    expect(callbacks.onApplyQuery).not.toHaveBeenCalled();
    expect(callbacks.onQueryDraftChange).not.toHaveBeenCalled();
  });

  it("routes events only to the latest callbacks of the active field", () => {
    const first = mount();
    const second = mount();
    const latest = actions();
    expect(first.paint({ actions: latest })).toBe(first.input);
    first.input.value = "example";
    first.input.dispatchEvent(new Event("input", { bubbles: true }));
    keydown(first.input, "Enter");
    expect(latest.onQueryDraftChange).toHaveBeenCalledWith("example");
    expect(latest.onApplyQuery).toHaveBeenCalledTimes(1);
    for (const field of [first, second]) {
      expect(field.callbacks.onQueryDraftChange).not.toHaveBeenCalled();
      expect(field.callbacks.onApplyQuery).not.toHaveBeenCalled();
    }
  });
});
