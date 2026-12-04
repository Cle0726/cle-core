/* @vitest-environment jsdom */
import { render } from "lit";
import { expect, it, vi } from "vitest";
import { renderSideBySideComposer, renderSideBySideEntryPicker } from "./side-by-side-composer.ts";

it("renders the toggle and model selectors with validation", () => {
  const host = document.createElement("div");
  const toggle = vi.fn();
  const select = vi.fn();
  render(
    renderSideBySideComposer({
      sessionKey: "key",
      armed: true,
      comparing: false,
      running: false,
      mode: "default",
      pick: ["a", "a"],
      models: [
        { value: "a", label: "A" },
        { value: "b", label: "B" },
      ],
      onToggle: toggle,
      onSelect: select,
    }),
    host,
  );
  expect(host.querySelector(".pinkie-sbs-toggle")?.getAttribute("aria-pressed")).toBe("true");
  expect(host.querySelector(".pinkie-sbs-models")?.classList.contains("is-invalid")).toBe(true);
  const right = host.querySelectorAll("select")[1];
  right.value = "b";
  right.dispatchEvent(new Event("change"));
  expect(select).toHaveBeenCalledWith(1, "b");
  (host.querySelector("button") as HTMLButtonElement).click();
  expect(toggle).toHaveBeenCalledOnce();
});

it("keeps select values synced with pick across re-renders after user interaction", () => {
  const host = document.createElement("div");
  const models = [
    { value: "p/a", label: "Model A" },
    { value: "p/b", label: "Model B" },
    { value: "p/c", label: "Model C" },
  ];
  render(
    renderSideBySideComposer({
      sessionKey: "s1",
      armed: true,
      comparing: false,
      running: false,
      mode: "default",
      pick: ["p/a", "p/b"],
      models,
      onToggle: vi.fn(),
      onSelect: vi.fn(),
    }),
    host,
  );
  const right = host.querySelectorAll("select")[1];
  right.value = "p/c";
  right.dispatchEvent(new Event("change"));
  expect(right.value).toBe("p/c");

  render(
    renderSideBySideComposer({
      sessionKey: "s2",
      armed: true,
      comparing: false,
      running: false,
      mode: "default",
      pick: ["p/a", ""],
      models,
      onToggle: vi.fn(),
      onSelect: vi.fn(),
    }),
    host,
  );
  expect(host.querySelectorAll("select")[1].value).toBe("");
});

it("renders the entry picker with start guard and cancel callback", () => {
  const host = document.createElement("div");
  const onStart = vi.fn();
  const onCancel = vi.fn();
  const models = [
    { value: "p/a", label: "Model A" },
    { value: "p/b", label: "Model B" },
  ];
  render(
    renderSideBySideEntryPicker({
      sessionKey: "key",
      mode: "metre",
      pick: ["p/a", ""],
      models,
      onSelect: vi.fn(),
      onStart,
      onCancel,
    }),
    host,
  );
  expect(host.querySelector(".pinkie-sbs")?.classList.contains("pinkie-sbs--metre")).toBe(true);
  expect((host.querySelector(".pinkie-sbs__go") as HTMLButtonElement).disabled).toBe(true);
  (host.querySelector(".pinkie-sbs__btn:not(.pinkie-sbs__go)") as HTMLButtonElement).click();
  expect(onCancel).toHaveBeenCalledOnce();

  render(
    renderSideBySideEntryPicker({
      sessionKey: "key",
      mode: "metre",
      pick: ["p/a", "p/b"],
      models,
      onSelect: vi.fn(),
      onStart,
      onCancel,
    }),
    host,
  );
  const start = host.querySelector(".pinkie-sbs__go") as HTMLButtonElement;
  expect(start.disabled).toBe(false);
  start.click();
  expect(onStart).toHaveBeenCalledOnce();
});
