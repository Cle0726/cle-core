/* @vitest-environment jsdom */
import { html, render } from "lit";
import { afterEach, describe, expect, it, vi } from "vitest";
import "./metre-ask-card.ts";
import type { AskAnswerDetail } from "./metre-ask-card.ts";
import type { MetreAskCard } from "./metre-ask-card.ts";

async function mountCard(
  question: string,
  options: readonly string[] = [],
  busy = false,
): Promise<{ container: HTMLDivElement; el: MetreAskCard }> {
  const container = document.createElement("div");
  document.body.append(container);
  render(
    html`<metre-ask-card .question=${question} .options=${options} .busy=${busy}></metre-ask-card>`,
    container,
  );
  const el = container.querySelector("metre-ask-card") as MetreAskCard;
  await el.updateComplete;
  return { container, el };
}

afterEach(() => {
  document.body.innerHTML = "";
});

describe("metre-ask-card", () => {
  it("keeps the draft and ignores answers and skip while busy before repaint", async () => {
    const { el } = await mountCard("继续吗？", ["是"]);
    const root = el.shadowRoot!;
    const input = root.querySelector("input")!;
    input.value = "稍后";
    input.dispatchEvent(new Event("input"));
    await el.updateComplete;
    const answer = vi.fn();
    const skip = vi.fn();
    el.addEventListener("ask-answer", answer);
    el.addEventListener("ask-skip", skip);
    el.busy = true;
    input.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter" }));
    root.querySelectorAll("button").forEach((button) => button.click());
    await el.updateComplete;
    expect(answer).not.toHaveBeenCalled();
    expect(skip).not.toHaveBeenCalled();
    expect(input.value).toBe("稍后");
    el.busy = false;
    await el.updateComplete;
    input.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter" }));
    expect(answer).toHaveBeenCalledTimes(1);
  });

  it("renders the question text and one button per option", async () => {
    const { el } = await mountCard("继续吗？", ["是", "否"]);

    expect(el.shadowRoot!.querySelector(".ask-card__question")?.textContent).toBe("继续吗？");
    const buttons = el.shadowRoot!.querySelectorAll(".ask-card__option");
    expect(buttons.length).toBe(2);
    expect(buttons[0]?.textContent?.trim()).toBe("是");
    expect(buttons[1]?.textContent?.trim()).toBe("否");
  });

  it("keeps focusable answer choices as native buttons in a named group", async () => {
    const { el } = await mountCard("选颜色", ["红色", "蓝色"]);
    const root = el.shadowRoot!;
    const options = root.querySelector(".ask-card__options")!;
    const choices = [...options.querySelectorAll<HTMLButtonElement>("button")];
    const answered = vi.fn();
    el.addEventListener("ask-answer", answered);

    expect(choices.map((choice) => choice.textContent?.trim())).toEqual(["红色", "蓝色"]);
    for (const choice of choices) {
      choice.focus();
      expect(root.activeElement).toBe(choice);
    }
    expect(answered).not.toHaveBeenCalled();
    expect({
      containerRole: options.getAttribute("role"),
      groupName: options.getAttribute("aria-label"),
      buttonRoleOverrides: choices.map((choice) => choice.getAttribute("role")),
    }).toEqual({
      containerRole: "group",
      groupName: "可选答案",
      buttonRoleOverrides: [null, null],
    });
  });

  it("renders no options list when options is empty, free text stays available", async () => {
    const { el } = await mountCard("请说明原因", []);

    expect(el.shadowRoot!.querySelector(".ask-card__options")).toBeNull();
    expect(el.shadowRoot!.querySelector(".ask-card__freetext-input")).toBeTruthy();
  });

  it("emits ask-answer with the clicked option's exact text", async () => {
    const { el } = await mountCard("选一个", ["选项 A", "选项 B"]);
    const handler = vi.fn();
    el.addEventListener("ask-answer", (event) => handler((event as CustomEvent<AskAnswerDetail>).detail));

    const button = el.shadowRoot!.querySelectorAll(".ask-card__option")[1] as HTMLButtonElement;
    button.click();

    expect(handler).toHaveBeenCalledWith({ answer: "选项 B" });
  });

  it("emits ask-answer with the trimmed free-text draft on submit click", async () => {
    const { el } = await mountCard("自由回答");
    const handler = vi.fn();
    el.addEventListener("ask-answer", (event) => handler((event as CustomEvent<AskAnswerDetail>).detail));

    const input = el.shadowRoot!.querySelector(".ask-card__freetext-input") as HTMLInputElement;
    input.value = "  我的答案  ";
    input.dispatchEvent(new Event("input"));
    await el.updateComplete;

    const submit = el.shadowRoot!.querySelector(".ask-card__btn--primary") as HTMLButtonElement;
    expect(submit.disabled).toBe(false);
    submit.click();

    expect(handler).toHaveBeenCalledWith({ answer: "我的答案" });
    await el.updateComplete;
    expect(input.value).toBe("");
  });

  it("disables the submit button while the free-text draft is blank", async () => {
    const { el } = await mountCard("自由回答");

    const submit = el.shadowRoot!.querySelector(".ask-card__btn--primary") as HTMLButtonElement;
    expect(submit.disabled).toBe(true);
  });

  it("submits the free-text draft on Enter, trimmed", async () => {
    const { el } = await mountCard("自由回答");
    const handler = vi.fn();
    el.addEventListener("ask-answer", (event) => handler((event as CustomEvent<AskAnswerDetail>).detail));

    const input = el.shadowRoot!.querySelector(".ask-card__freetext-input") as HTMLInputElement;
    input.value = " 回车答案 ";
    input.dispatchEvent(new Event("input"));
    await el.updateComplete;
    input.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter" }));

    expect(handler).toHaveBeenCalledWith({ answer: "回车答案" });
  });

  it.each([
    { isComposing: true, keyCode: 13 },
    { isComposing: false, keyCode: 229 },
  ])("leaves IME candidate confirmation to the input ($isComposing, $keyCode)", async (ime) => {
    const { el } = await mountCard("自由回答");
    const answer = vi.fn();
    el.addEventListener("ask-answer", (event) => answer((event as CustomEvent<AskAnswerDetail>).detail));
    const input = el.shadowRoot!.querySelector<HTMLInputElement>(".ask-card__freetext-input")!;

    input.value = "ni";
    input.dispatchEvent(new Event("input"));
    const candidateEnter = new KeyboardEvent("keydown", { key: "Enter", cancelable: true, ...ime });
    input.dispatchEvent(candidateEnter);
    await el.updateComplete;

    expect(answer).not.toHaveBeenCalled();
    expect(candidateEnter.defaultPrevented).toBe(false);
    expect(input.value).toBe("ni");

    input.value = "你";
    input.dispatchEvent(new Event("input"));
    input.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter" }));
    expect(answer).toHaveBeenCalledTimes(1);
    expect(answer).toHaveBeenCalledWith({ answer: "你" });
  });

  it("emits ask-skip when 跳过 is clicked", async () => {
    const { el } = await mountCard("跳过测试", ["A"]);
    const handler = vi.fn();
    el.addEventListener("ask-skip", handler);

    const skipButton = [...el.shadowRoot!.querySelectorAll(".ask-card__btn")].find(
      (button) => button.textContent?.trim() === "跳过",
    ) as HTMLButtonElement;
    skipButton.click();

    expect(handler).toHaveBeenCalledTimes(1);
  });

  it("disables all interactive controls while busy", async () => {
    const { el } = await mountCard("忙碌测试", ["A"], true);

    const optionButton = el.shadowRoot!.querySelector(".ask-card__option") as HTMLButtonElement;
    const input = el.shadowRoot!.querySelector(".ask-card__freetext-input") as HTMLInputElement;
    const skipButton = [...el.shadowRoot!.querySelectorAll(".ask-card__btn")].find(
      (button) => button.textContent?.trim() === "跳过",
    ) as HTMLButtonElement;

    expect(optionButton.disabled).toBe(true);
    expect(input.disabled).toBe(true);
    expect(skipButton.disabled).toBe(true);
  });
});

it.each(["claimed", "repeat"])("preserves a typed answer on %s Enter", async (mode) => {
  const { el } = await mountCard("继续吗？");
  const input = el.shadowRoot!.querySelector("input")!;
  const answer = vi.fn();
  el.addEventListener("ask-answer", answer);
  input.value = "稍后";
  input.dispatchEvent(new Event("input"));
  const key = new KeyboardEvent("keydown", { key: "Enter", repeat: mode === "repeat", cancelable: true });
  if (mode === "claimed") {
    key.preventDefault();
  }
  input.dispatchEvent(key);
  await el.updateComplete;
  expect(answer).not.toHaveBeenCalled();
  expect(input.value).toBe("稍后");
  input.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter" }));
  expect(answer).toHaveBeenCalledTimes(1);
});
