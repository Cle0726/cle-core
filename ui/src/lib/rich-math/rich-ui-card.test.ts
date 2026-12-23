import { afterEach, expect, it, vi } from "vitest";
import { createRichShell, renderRichUI } from "./rich-ui-card.ts";

function host() {
  const box = document.createElement("div");
  document.body.append(box);
  const send = vi.fn(async (_text: string, _origin?: Element | null) => {});
  const deps = { win: window, doc: document, send };
  return { box, send, deps };
}

afterEach(() => {
  document.body.replaceChildren();
  for (const key of ["ui:test-form", "check:test-form", "ui:test-action", "check:test-action"]) {
    localStorage.removeItem("laolao:rich:" + key);
  }
});

it("keeps form validation, field values, selection, checklist persistence and synthetic submit receipt", async () => {
  const { box, send, deps } = host();
  const spec = {
    title: "计划",
    fields: [
      { id: "title", type: "text", label: "名称", required: true, long: true },
      { id: "choice", type: "choice", label: "选择", options: ["甲", "乙"], value: "甲" },
      { id: "multi", type: "multi", label: "多选", options: ["一", "二"], value: ["一"] },
      { id: "range", type: "slider", label: "进度", min: 0, max: 10, value: 4, unit: "分" },
      { id: "check", type: "check", label: "确认", value: false },
      { id: "number", type: "number", label: "数量", min: 1, max: 2, value: 4 },
    ],
    checklist: ["自查"],
  };
  renderRichUI(deps, box, spec, "test-form");
  const submit = box.querySelector<HTMLButtonElement>(".pk-ui__submit button")!;
  submit.click();
  expect(box.querySelector('[role="alert"]')?.textContent).toContain("名称");
  expect(send).not.toHaveBeenCalled();
  const input = box.querySelector<HTMLTextAreaElement>("textarea")!;
  input.value = "演示";
  input.dispatchEvent(new Event("input", { bubbles: true }));
  submit.click();
  expect(send).not.toHaveBeenCalled(); // Native max constraint is still enforced.
  const number = box.querySelector<HTMLInputElement>('input[type="number"]')!;
  number.value = "2";
  number.dispatchEvent(new Event("input", { bubbles: true }));
  box.querySelectorAll<HTMLButtonElement>(".pk-field--choice button")[1]!.click();
  box.querySelectorAll<HTMLButtonElement>(".pk-field--multi button")[1]!.click();
  const slider = box.querySelector<HTMLInputElement>('input[type="range"]')!;
  slider.value = "6";
  slider.dispatchEvent(new Event("input", { bubbles: true }));
  box.querySelector<HTMLInputElement>(".pk-field--check input")!.click();
  box.querySelector<HTMLInputElement>(".pk-todo__box")!.click();
  expect(box.querySelector(".pk-ui__count")?.textContent).toBe("1 / 1");
  expect(send).not.toHaveBeenCalled(); // Personal checklist is local only.
  submit.click();
  await vi.waitFor(() => expect(submit.disabled).toBe(true));
  expect(send).toHaveBeenCalledExactlyOnceWith(
    "「计划」\n名称：演示\n选择：乙\n多选：一、二\n进度：6 分\n确认：是\n数量：2",
    box,
  );
  expect(box.querySelector(".pk-ui__sent")?.textContent).toContain("已提交");
  expect(box.querySelector<HTMLInputElement>(".pk-todo__box")?.disabled).toBe(false);

  box.replaceChildren();
  renderRichUI(deps, box, spec, "test-form");
  expect(box.querySelector<HTMLButtonElement>(".pk-ui__submit button")?.disabled).toBe(true);
  expect(box.querySelector<HTMLInputElement>(".pk-todo__box")?.checked).toBe(true);
  expect(send).toHaveBeenCalledTimes(1);
});

it("keeps synthetic action busy/retry guards and source toggling", async () => {
  const { box, send, deps } = host();
  let resolve!: () => void;
  const pending = new Promise<void>((done) => {
    resolve = done;
  });
  send
    .mockRejectedValueOnce(new Error("fixture temporarily unavailable"))
    .mockReturnValueOnce(pending);
  const source = document.createElement("pre");
  source.textContent = '{"buttons":["甲"]}';
  source.setAttribute("data-pk-hidden", "");
  box.append(source);
  const shell = createRichShell(document, "ui", source);
  box.append(shell);
  renderRichUI(
    deps,
    shell,
    { buttons: [{ label: "甲", send: "synthetic selection" }] },
    "test-action",
  );
  const toggle = shell.querySelector<HTMLButtonElement>(".pk-rich__src")!;
  toggle.click();
  expect(source.hasAttribute("data-pk-hidden")).toBe(false);
  expect(toggle.getAttribute("aria-pressed")).toBe("true");
  toggle.click();
  expect(source.hasAttribute("data-pk-hidden")).toBe(true);
  const action = shell.querySelector<HTMLButtonElement>(".pk-chip")!;
  action.click();
  await vi.waitFor(() =>
    expect(shell.querySelector('[role="alert"]')?.textContent).toBe(
      "fixture temporarily unavailable",
    ),
  );
  expect(action.disabled).toBe(false);
  action.click();
  action.click();
  expect(shell.querySelector(".pk-ui")?.getAttribute("aria-busy")).toBe("true");
  expect(send).toHaveBeenCalledTimes(2);
  resolve();
  await vi.waitFor(() => expect(action.disabled).toBe(true));
  expect(action.classList.contains("is-chosen")).toBe(true);
});
