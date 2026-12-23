import { afterEach, expect, it, vi } from "vitest";
import { page } from "vitest/browser";
import { loadKatex, renderMarkdownMath } from "./render-markdown-math.ts";
import { createRichShell, renderRichUI } from "./rich-ui-card.ts";

let fixture: HTMLElement | undefined;
afterEach(() => {
  fixture?.remove();
  localStorage.removeItem("laolao:rich:ui:browser-form");
  localStorage.removeItem("laolao:rich:check:browser-form");
});

it("uses real browser field validation and keeps checklist local with a synthetic submit", async () => {
  fixture = document.createElement("div");
  document.body.append(fixture);
  const source = document.createElement("pre");
  source.setAttribute("data-pk-hidden", "");
  const shell = createRichShell(document, "ui", source);
  fixture.append(source, shell);
  const send = vi.fn(async (_text: string, _origin?: Element | null) => {});
  renderRichUI(
    { win: window, doc: document, send },
    shell,
    {
      title: "Browser form",
      fields: [
        { id: "count", label: "数量", type: "number", min: 1, max: 2, value: 4, required: true },
        { id: "choice", label: "选择", type: "choice", options: ["甲", "乙"], required: true },
      ],
      checklist: ["自查"],
    },
    "browser-form",
  );
  const submit = shell.querySelector<HTMLButtonElement>(".pk-ui__submit button")!;
  const count = shell.querySelector<HTMLInputElement>('input[type="number"]')!;
  expect(count.validity.rangeOverflow).toBe(true);
  submit.click();
  expect(send).not.toHaveBeenCalled();
  shell.querySelectorAll<HTMLButtonElement>(".pk-field--choice button")[1]!.click();
  await page.getByRole("spinbutton", { name: "数量" }).fill("2");
  expect(count.value).toBe("2");
  expect(count.validity.valid).toBe(true);
  shell.querySelector<HTMLInputElement>(".pk-todo__box")!.click();
  expect(send).not.toHaveBeenCalled();
  submit.click();
  await expect.poll(() => submit.disabled).toBe(true);
  expect(send).toHaveBeenCalledExactlyOnceWith("「Browser form」\n数量：2\n选择：乙", shell);
  expect(shell.querySelector<HTMLInputElement>(".pk-todo__box")?.disabled).toBe(false);
});

it("loads the actual KaTeX/mhchem bundle, renders math and chemistry, and leaves no executable link", async () => {
  fixture = document.createElement("div");
  document.body.append(fixture);
  const formulas = ["x^2", "\\ce{H2O}", "\\href{javascript:alert(1)}{click}"];
  for (const form of formulas) {
    const span = document.createElement("span");
    span.className = "pk-math";
    span.textContent = form;
    fixture.append(span);
  }
  await loadKatex();
  renderMarkdownMath(fixture);
  expect(fixture.querySelectorAll("[data-pk-done]")).toHaveLength(3);
  const nodes = [...fixture.children];
  expect(nodes[0]?.querySelector(".katex")).not.toBeNull();
  expect(nodes[1]?.querySelector(".katex")).not.toBeNull();
  expect(nodes[1]?.classList.contains("is-error")).toBe(false);
  expect(nodes[2]?.querySelector("[href], [src], a")).toBeNull();
});
