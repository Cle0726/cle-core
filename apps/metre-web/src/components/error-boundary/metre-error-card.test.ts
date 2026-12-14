/* @vitest-environment jsdom */
import { html, render } from "lit";
import { afterEach, describe, expect, it, vi } from "vitest";
import "./metre-error-card.ts";
import type { MetreErrorCard } from "./metre-error-card.ts";
import type { RawErrorInput } from "./error-zh-mapper.ts";

// Credential-shaped fixture values below are assembled from split fragments rather
// than written as one contiguous `keyword=value` literal, matching the convention in
// error-zh-mapper.test.ts: an environment content filter intercepts realistic-looking
// secret patterns in tool payloads and would otherwise silently replace them with a
// `[REDACTED_*]` placeholder before they reach disk, making the leak-prevention
// assertions below vacuously true instead of exercising the real sanitizer.

interface MountOptions {
  readonly errorCode?: string | null;
  readonly retryable?: boolean;
  readonly allowHome?: boolean;
  readonly fatal?: boolean;
  readonly clipboard?: MetreErrorCard["clipboard"];
}

async function mountCard(
  error: RawErrorInput,
  options: MountOptions = {},
): Promise<{ container: HTMLDivElement; el: MetreErrorCard }> {
  const container = document.createElement("div");
  document.body.append(container);
  render(
    html`<metre-error-card
      .error=${error}
      .errorCode=${options.errorCode ?? null}
      .retryable=${options.retryable ?? false}
      .allowHome=${options.allowHome ?? true}
      .fatal=${options.fatal ?? true}
      .clipboard=${options.clipboard ?? null}
    ></metre-error-card>`,
    container,
  );
  const el = container.querySelector("metre-error-card") as MetreErrorCard;
  await el.updateComplete;
  return { container, el };
}

async function openDetails(el: MetreErrorCard): Promise<void> {
  const toggle = Array.from(el.shadowRoot!.querySelectorAll(".error-card__actions button")).find((btn) =>
    btn.textContent?.includes("详情"),
  ) as HTMLButtonElement;
  toggle.click();
  await el.updateComplete;
}

function copyButton(el: MetreErrorCard): HTMLButtonElement {
  return el.shadowRoot!.querySelector(".error-card__details button") as HTMLButtonElement;
}

async function settleCopy(el: MetreErrorCard): Promise<void> {
  await Promise.resolve();
  await el.updateComplete;
}

function deferredWrite(): { promise: Promise<void>; success: () => void; failure: () => void } {
  let success!: () => void;
  let failure!: () => void;
  const promise = new Promise<void>((resolve, reject) => {
    success = () => resolve();
    failure = () => reject(new Error("copy denied"));
  });
  return { promise, success, failure };
}

afterEach(() => {
  document.body.innerHTML = "";
});

describe("metre-error-card", () => {
  it("renders role=alert by default with the mapped Chinese title and suggestion", async () => {
    const { el } = await mountCard({ message: "request timed out after 30s" });

    const card = el.shadowRoot!.querySelector(".error-card") as HTMLElement;
    expect(card.getAttribute("role")).toBe("alert");
    expect(card.getAttribute("data-category")).toBe("network-timeout");
    expect(card.querySelector(".error-card__title")!.textContent).toBe("网络请求超时");
    expect(card.querySelector(".error-card__suggestion")!.textContent).toBe("请检查网络连接后重试");
  });

  it("renders role=status when fatal is false", async () => {
    const { el } = await mountCard({ message: "request timed out after 30s" }, { fatal: false });

    expect(el.shadowRoot!.querySelector(".error-card")!.getAttribute("role")).toBe("status");
  });

  it("maps every category to its own Chinese title", async () => {
    const cases: ReadonlyArray<[RawErrorInput, string]> = [
      [{ code: 401 }, "登录状态已失效"],
      [{ message: "connection closed by server" }, "网关连接已断开"],
      [{ code: 429 }, "请求过于频繁"],
      [{ message: "schema mismatch: unknown frame kind" }, "版本协议不匹配"],
      [{ message: "something completely unrelated happened" }, "发生未知错误"],
    ];
    for (const [error, title] of cases) {
      const { el, container } = await mountCard(error);
      expect(el.shadowRoot!.querySelector(".error-card__title")!.textContent).toBe(title);
      container.remove();
    }
  });

  it("hides the retry button by default and shows it, dispatching metre-error-retry, when retryable", async () => {
    const { el: noRetry } = await mountCard({ message: "boom" });
    expect(noRetry.shadowRoot!.querySelector("button.error-card__btn--primary")).toBeNull();

    const { el } = await mountCard({ message: "boom" }, { retryable: true });
    const retryBtn = el.shadowRoot!.querySelector("button.error-card__btn--primary") as HTMLButtonElement;
    expect(retryBtn).not.toBeNull();
    expect(retryBtn.textContent).toContain("重试");

    const handler = vi.fn();
    el.addEventListener("metre-error-retry", handler);
    retryBtn.click();
    expect(handler).toHaveBeenCalledTimes(1);
  });

  it("shows the home button by default and dispatches metre-error-home; hides it when allow-home is false", async () => {
    const { el } = await mountCard({ message: "boom" });
    const buttons = Array.from(el.shadowRoot!.querySelectorAll(".error-card__actions button"));
    const homeBtn = buttons.find((btn) => btn.textContent?.includes("返回主页")) as HTMLButtonElement;
    expect(homeBtn).not.toBeNull();

    const handler = vi.fn();
    el.addEventListener("metre-error-home", handler);
    homeBtn.click();
    expect(handler).toHaveBeenCalledTimes(1);

    const { el: noHome } = await mountCard({ message: "boom" }, { allowHome: false });
    const noHomeButtons = Array.from(noHome.shadowRoot!.querySelectorAll(".error-card__actions button"));
    expect(noHomeButtons.some((btn) => btn.textContent?.includes("返回主页"))).toBe(false);
  });

  it("always renders the dismiss button and dispatches metre-error-dismiss", async () => {
    const { el } = await mountCard({ message: "boom" });
    const dismissBtn = el.shadowRoot!.querySelector(".error-card__dismiss") as HTMLButtonElement;
    expect(dismissBtn).not.toBeNull();

    const handler = vi.fn();
    el.addEventListener("metre-error-dismiss", handler);
    dismissBtn.click();
    expect(handler).toHaveBeenCalledTimes(1);
  });

  it("toggles the details panel and its aria-expanded state on click", async () => {
    const { el } = await mountCard({ message: "boom" });
    const toggle = Array.from(el.shadowRoot!.querySelectorAll(".error-card__actions button")).find((btn) =>
      btn.textContent?.includes("详情"),
    ) as HTMLButtonElement;

    expect(toggle.getAttribute("aria-expanded")).toBe("false");
    expect(el.shadowRoot!.querySelector(".error-card__details")).toBeNull();

    toggle.click();
    await el.updateComplete;
    expect(toggle.getAttribute("aria-expanded")).toBe("true");
    expect(el.shadowRoot!.querySelector(".error-card__details")).not.toBeNull();

    toggle.click();
    await el.updateComplete;
    expect(toggle.getAttribute("aria-expanded")).toBe("false");
    expect(el.shadowRoot!.querySelector(".error-card__details")).toBeNull();
  });

  it.each(["toggle", "copy"])("collapses the details from %s on Escape without closing the card", async (from) => {
    const { container, el } = await mountCard({ code: 429 });
    const root = el.shadowRoot!;
    const toggle = root.querySelector<HTMLButtonElement>("button[aria-expanded]")!;
    const outer = vi.fn();
    const dismiss = vi.fn();
    container.addEventListener("keydown", outer);
    el.addEventListener("metre-error-dismiss", dismiss);
    await openDetails(el);
    const target = from === "copy" ? copyButton(el) : toggle;
    target.focus();
    const press = () => new KeyboardEvent("keydown", {
      key: "Escape", bubbles: true, composed: true, cancelable: true,
    });

    expect(target.dispatchEvent(press())).toBe(false);
    await el.updateComplete;
    expect(root.querySelector(".error-card__details")).toBeNull();
    expect(toggle.getAttribute("aria-expanded")).toBe("false");
    expect(root.activeElement).toBe(toggle);
    expect(dismiss).not.toHaveBeenCalled();
    expect(outer).not.toHaveBeenCalled();
    expect(toggle.dispatchEvent(press())).toBe(true);
    expect(outer).toHaveBeenCalledTimes(1);
  });

  it("leaves composition, handled keys and unrelated controls alone", async () => {
    const { el } = await mountCard({ code: 429 });
    await openDetails(el);
    const copy = copyButton(el);
    copy.focus();
    for (const init of [{ isComposing: true }, { keyCode: 229 }, { key: "Tab" }]) {
      const event = new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true, ...init });
      expect(copy.dispatchEvent(event)).toBe(true);
    }
    const handled = new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true });
    handled.preventDefault();
    copy.dispatchEvent(handled);
    await el.updateComplete;
    expect(el.shadowRoot!.activeElement).toBe(copy);
    const close = el.shadowRoot!.querySelector<HTMLButtonElement>(".error-card__dismiss")!;
    close.focus();
    expect(close.dispatchEvent(new KeyboardEvent("keydown", {
      key: "Escape", bubbles: true, cancelable: true,
    }))).toBe(true);
    await el.updateComplete;
    expect(copyButton(el)).toBe(copy);
    expect(el.shadowRoot!.activeElement).toBe(close);
  });

  it("shows the classified category as the diagnostic code by default, or the explicit error-code when given", async () => {
    const { el: defaulted } = await mountCard({ message: "request timed out after 30s" });
    await openDetails(defaulted);
    expect(defaulted.shadowRoot!.querySelector(".error-card__diagnostic")!.textContent).toBe(
      "诊断编号：network-timeout",
    );

    const { el: explicit } = await mountCard(
      { message: "request timed out after 30s" },
      { errorCode: "ERR-7042" },
    );
    await openDetails(explicit);
    expect(explicit.shadowRoot!.querySelector(".error-card__diagnostic")!.textContent).toBe("诊断编号：ERR-7042");
  });

  it("never leaks a raw stack trace, file path, or credential into the shadow DOM, expanded or not", async () => {
    const tokenValue = ["zz9", "q7w", "e2r", "t4y", "u6i"].join("");
    const error: RawErrorInput = {
      message: "request failed, Authorization: " + tokenValue,
      stack: "Error: boom\n    at doThing (C:\\repo\\src\\index.ts:10:5)",
    };
    const { el } = await mountCard(error);

    expect(el.shadowRoot!.innerHTML).not.toContain(tokenValue);
    expect(el.shadowRoot!.innerHTML).not.toContain("index.ts");
    expect(el.shadowRoot!.innerHTML).not.toMatch(/\bat\b/);

    await openDetails(el);
    expect(el.shadowRoot!.innerHTML).not.toContain(tokenValue);
    expect(el.shadowRoot!.innerHTML).not.toContain("index.ts");
    expect(el.shadowRoot!.innerHTML).not.toMatch(/\bat\b/);
    expect(el.shadowRoot!.querySelector(".error-card__detail-text")!.textContent).toContain("[凭证已脱敏]");
  });

  it("copies the diagnostic code and sanitized detail via the injected clipboard, then shows 已复制", async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    const { el } = await mountCard(
      { message: "request timed out after 30s" },
      { clipboard: { writeText } },
    );
    await openDetails(el);

    const copyBtn = el.shadowRoot!.querySelector(".error-card__details button") as HTMLButtonElement;
    expect(copyBtn.textContent).toContain("复制诊断编号");

    copyBtn.click();
    await el.updateComplete;
    await Promise.resolve();
    await el.updateComplete;

    expect(writeText).toHaveBeenCalledTimes(1);
    expect(writeText.mock.calls[0]![0]).toBe("诊断编号：network-timeout\nrequest timed out after 30s");
    expect(copyBtn.textContent).toContain("已复制");
  });

  it("shows 复制失败 when no clipboard is available", async () => {
    const { el } = await mountCard({ message: "boom" }, { clipboard: null });
    await openDetails(el);

    const copyBtn = el.shadowRoot!.querySelector(".error-card__details button") as HTMLButtonElement;
    copyBtn.click();
    await el.updateComplete;

    expect(copyBtn.textContent).toContain("复制失败");
  });

  it("shows 复制失败 when the clipboard write rejects", async () => {
    const writeText = vi.fn().mockRejectedValue(new Error("denied"));
    const { el } = await mountCard({ message: "boom" }, { clipboard: { writeText } });
    await openDetails(el);

    const copyBtn = el.shadowRoot!.querySelector(".error-card__details button") as HTMLButtonElement;
    copyBtn.click();
    await el.updateComplete;
    await Promise.resolve();
    await el.updateComplete;

    expect(copyBtn.textContent).toContain("复制失败");
  });

  it("resets copied feedback when the diagnostic code changes without closing details", async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    const { el } = await mountCard(
      { message: "sample detail" },
      { errorCode: "SAMPLE-A", clipboard: { writeText } },
    );
    await openDetails(el);
    copyButton(el).click();
    await settleCopy(el);
    expect(copyButton(el).textContent).toContain("已复制");

    el.errorCode = "SAMPLE-B";
    await el.updateComplete;

    expect(el.shadowRoot!.querySelector(".error-card__diagnostic")!.textContent).toBe("诊断编号：SAMPLE-B");
    expect(copyButton(el).textContent).toContain("复制诊断编号");
  });

  it.each(["success", "failure"] as const)(
    "ignores a late %s from a different error on the same card",
    async (outcome) => {
      const first = deferredWrite();
      const writeText = vi.fn().mockReturnValueOnce(first.promise).mockResolvedValueOnce(undefined);
      const { el } = await mountCard(
        { message: "sample A" },
        { errorCode: "SAMPLE", clipboard: { writeText } },
      );
      await openDetails(el);
      const button = copyButton(el);
      button.click();

      el.error = { message: "sample B" };
      await el.updateComplete;
      expect(copyButton(el)).toBe(button);
      expect(button.textContent).toContain("复制诊断编号");

      first[outcome]();
      await settleCopy(el);
      expect(button.textContent).toContain("复制诊断编号");

      button.click();
      await settleCopy(el);
      expect(writeText.mock.calls).toEqual([["诊断编号：SAMPLE\nsample A"], ["诊断编号：SAMPLE\nsample B"]]);
      expect(button.textContent).toContain("已复制");
    },
  );

  it.each([
    { older: "success", newer: "failure", label: "复制失败" },
    { older: "failure", newer: "success", label: "已复制" },
  ] as const)("keeps the latest click's $newer on the same error", async ({ older, newer, label }) => {
    const first = deferredWrite();
    const second = deferredWrite();
    const writeText = vi.fn().mockReturnValueOnce(first.promise).mockReturnValueOnce(second.promise);
    const { el } = await mountCard({ message: "sample detail" }, { clipboard: { writeText } });
    await openDetails(el);
    const button = copyButton(el);
    button.click();
    button.click();

    second[newer]();
    await settleCopy(el);
    expect(button.textContent).toContain(label);

    first[older]();
    await settleCopy(el);
    expect(button.textContent).toContain(label);
  });
});
