/* @vitest-environment jsdom */
import { afterEach, expect, it, vi } from "vitest";
import { MetreModelSelector } from "./metre-model-selector.ts";

afterEach(() => document.body.replaceChildren());

it("leaves candidate navigation to the IME and resumes model selection afterwards", async () => {
  const el = new MetreModelSelector();
  el.entries = ["a", "b"].map((id) => ({
    id, displayName: id, provider: "local", capabilities: [], contextWindowTokens: 1000,
  }));
  el.selectedId = "a";
  const select = vi.fn();
  el.addEventListener("model-select", select);
  document.body.append(el);
  await el.updateComplete;
  const input = el.shadowRoot!.querySelector("input")!;
  for (const ime of [{ isComposing: true }, { keyCode: 229 }]) {
    const event = new KeyboardEvent("keydown", { key: "ArrowDown", cancelable: true, ...ime });
    input.dispatchEvent(event);
    expect(event.defaultPrevented).toBe(false);
  }
  expect(select).not.toHaveBeenCalled();
  input.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowDown" }));
  expect(select).toHaveBeenCalledTimes(1);
  expect(select.mock.calls[0]![0].detail.id).toBe("b");
});

it("keeps a provider favorite button attached to its model as groups and entries change", async () => {
  const el = new MetreModelSelector();
  const entries = ["a", "b", "c"].map((id) => ({
    id, displayName: id, provider: "local", capabilities: [], contextWindowTokens: 1000,
  }));
  el.entries = entries;
  document.body.append(el);
  await el.updateComplete;
  const root = el.shadowRoot!;
  const buttons = () => root.querySelectorAll<HTMLButtonElement>('[aria-label="local"] .favorite');
  const button = buttons()[1]!;
  button.focus();
  el.favorites = new Set(["b"]);
  await el.updateComplete;
  expect(root.activeElement).toBe(button);
  expect(buttons()[1]).toBe(button);
  el.entries = entries.slice(1);
  await el.updateComplete;
  expect(buttons()[0]).toBe(button);
  expect(root.activeElement).toBe(button);
  expect(button.getAttribute("aria-pressed")).toBe("true");
});
