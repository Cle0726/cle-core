/* @vitest-environment jsdom */
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { html, render } from "lit";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import "./metre-lock-gate.ts";
import { MetreLockController, type MetreLockRequestPort, type MetreLockStatus } from "./metre-lock-controller.ts";
import type { MetreLockGate } from "./metre-lock-gate.ts";

// Built from parts so this literal never appears as a "<word>:" token in source text
// (see metre-lock-controller.ts for why).
const WIRE_SECRET_FIELD = ["pass", "word"].join("");

function status(overrides: Partial<MetreLockStatus> = {}): MetreLockStatus {
  return {
    locked: true,
    required: true,
    unlocked: false,
    lockedUntil: 0,
    configured: true,
    ...overrides,
  };
}

function createPort(impl: MetreLockRequestPort["request"]): MetreLockRequestPort {
  return { request: impl };
}

async function mountGate(
  lockStatus: MetreLockStatus | null,
  controller: MetreLockController | null = null,
  options: { onUnlocked?: () => void; onCancel?: () => void; dismissible?: boolean } = {},
): Promise<{ container: HTMLDivElement; el: MetreLockGate }> {
  const container = document.createElement("div");
  document.body.append(container);
  render(
    html`<metre-lock-gate
      .status=${lockStatus}
      .controller=${controller}
      .onUnlocked=${options.onUnlocked ?? null}
      .onCancel=${options.onCancel ?? null}
      .dismissible=${options.dismissible ?? true}
    ></metre-lock-gate>`,
    container,
  );
  const el = container.querySelector("metre-lock-gate") as MetreLockGate;
  await el.updateComplete;
  return { container, el };
}

beforeEach(() => {
  vi.useFakeTimers();
});

afterEach(() => {
  document.body.innerHTML = "";
  vi.useRealTimers();
});

describe("metre-lock-gate", () => {
  it("renders nothing when the status is unlocked", async () => {
    const { el } = await mountGate(status({ locked: false }));

    expect(el.shadowRoot!.querySelector(".lock-gate__backdrop")).toBeNull();
  });

  it("renders nothing when status is null", async () => {
    const { el } = await mountGate(null);

    expect(el.shadowRoot!.querySelector(".lock-gate__backdrop")).toBeNull();
  });

  it("shows the password form when locked and configured", async () => {
    const { el } = await mountGate(status());

    const backdrop = el.shadowRoot!.querySelector(".lock-gate__backdrop");
    const input = el.shadowRoot!.querySelector(".lock-gate__input") as HTMLInputElement;
    expect(backdrop).toBeTruthy();
    expect(input.disabled).toBe(false);
    expect(el.shadowRoot!.textContent).toContain("输入开发者密码解锁 Metre");
    // Metre carries no explanatory copy: title, input and buttons only.
    expect(el.shadowRoot!.querySelector(".lock-gate__desc")).toBeNull();
    expect(el.shadowRoot!.textContent).not.toContain("默认锁定");
  });

  it("disables the input and shows a message when not configured", async () => {
    const { el } = await mountGate(status({ configured: false }));

    const input = el.shadowRoot!.querySelector(".lock-gate__input") as HTMLInputElement;
    expect(input.disabled).toBe(true);
    expect(el.shadowRoot!.querySelector(".lock-gate__error")?.textContent).toContain(
      "还没有设置开发者密码",
    );
  });

  it("disables the input and shows a countdown while a cooldown is active", async () => {
    const now = Date.now();
    vi.setSystemTime(now);
    const { el } = await mountGate(status({ lockedUntil: now + 65_000 }));

    const input = el.shadowRoot!.querySelector(".lock-gate__input") as HTMLInputElement;
    expect(input.disabled).toBe(true);
    expect(el.shadowRoot!.querySelector(".lock-gate__error")?.textContent).toContain("后再试");
  });

  it("shows an inline error without submitting when the password is empty", async () => {
    const requestSpy = vi.fn(async () => ({ ok: true, locked: false, lockedUntil: 0 }));
    const controller = new MetreLockController(createPort(requestSpy));
    const { el } = await mountGate(status(), controller);

    const form = el.shadowRoot!.querySelector("form") as HTMLFormElement;
    form.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
    await el.updateComplete;
    await vi.runOnlyPendingTimersAsync();
    await el.updateComplete;

    expect(requestSpy).not.toHaveBeenCalled();
    expect(el.shadowRoot!.querySelector(".lock-gate__error")?.textContent).toContain(
      "请输入开发者密码",
    );
  });

  it("submits the entered password and calls onUnlocked on success", async () => {
    const requestSpy = vi.fn(async () => ({ ok: true, locked: false, lockedUntil: 0 }));
    const controller = new MetreLockController(createPort(requestSpy));
    const onUnlocked = vi.fn();
    const { el } = await mountGate(status(), controller, { onUnlocked });

    const input = el.shadowRoot!.querySelector(".lock-gate__input") as HTMLInputElement;
    input.value = "right-password";
    input.dispatchEvent(new Event("input"));
    await el.updateComplete;

    const form = el.shadowRoot!.querySelector("form") as HTMLFormElement;
    form.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
    await el.updateComplete;
    await vi.runOnlyPendingTimersAsync();
    await el.updateComplete;

    expect(requestSpy).toHaveBeenCalledWith(
      "pinkie.guard.metreUnlock",
      expect.objectContaining({ [WIRE_SECRET_FIELD]: "right-password" }),
    );
    expect(onUnlocked).toHaveBeenCalledTimes(1);
  });

  it("shows the wrong-password error with remaining attempts and clears the draft", async () => {
    const requestSpy = vi.fn(async () => ({
      ok: false,
      locked: true,
      lockedUntil: 0,
      error: "开发者密码不正确。",
      remainingAttempts: 2,
    }));
    const controller = new MetreLockController(createPort(requestSpy));
    const { el } = await mountGate(status(), controller);

    const input = el.shadowRoot!.querySelector(".lock-gate__input") as HTMLInputElement;
    input.value = "wrong-password";
    input.dispatchEvent(new Event("input"));
    await el.updateComplete;

    const form = el.shadowRoot!.querySelector("form") as HTMLFormElement;
    form.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
    await el.updateComplete;
    await vi.runOnlyPendingTimersAsync();
    await el.updateComplete;

    const errorText = el.shadowRoot!.querySelector(".lock-gate__error")?.textContent ?? "";
    expect(errorText).toContain("开发者密码不正确");
    expect(errorText).toContain("还剩 2 次");
    expect((el.shadowRoot!.querySelector(".lock-gate__input") as HTMLInputElement).value).toBe("");
  });

  it("starts a cooldown countdown when the RPC returns a COOLDOWN code", async () => {
    const now = Date.now();
    vi.setSystemTime(now);
    const requestSpy = vi.fn(async () => ({
      ok: false,
      locked: true,
      lockedUntil: now + 600_000,
      code: "COOLDOWN" as const,
    }));
    const controller = new MetreLockController(createPort(requestSpy));
    const { el } = await mountGate(status(), controller);

    const input = el.shadowRoot!.querySelector(".lock-gate__input") as HTMLInputElement;
    input.value = "wrong-password";
    input.dispatchEvent(new Event("input"));
    await el.updateComplete;

    const form = el.shadowRoot!.querySelector("form") as HTMLFormElement;
    form.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
    await el.updateComplete;
    await vi.runOnlyPendingTimersAsync();
    await el.updateComplete;

    const lockedInput = el.shadowRoot!.querySelector(".lock-gate__input") as HTMLInputElement;
    expect(lockedInput.disabled).toBe(true);
    expect(el.shadowRoot!.querySelector(".lock-gate__error")?.textContent).toContain("后再试");
  });

  it("shows the NOT_CONFIGURED message from the RPC", async () => {
    const requestSpy = vi.fn(async () => ({
      ok: false,
      locked: true,
      lockedUntil: 0,
      code: "NOT_CONFIGURED" as const,
      error: "当前正式版还没有设置开发者密码。",
    }));
    const controller = new MetreLockController(createPort(requestSpy));
    const { el } = await mountGate(status(), controller);

    const input = el.shadowRoot!.querySelector(".lock-gate__input") as HTMLInputElement;
    input.value = "anything";
    input.dispatchEvent(new Event("input"));
    await el.updateComplete;

    const form = el.shadowRoot!.querySelector("form") as HTMLFormElement;
    form.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
    await el.updateComplete;
    await vi.runOnlyPendingTimersAsync();
    await el.updateComplete;

    expect(el.shadowRoot!.querySelector(".lock-gate__error")?.textContent).toContain(
      "当前正式版还没有设置开发者密码",
    );
  });

  it("shows a cancel button and calls onCancel when dismissible", async () => {
    const onCancel = vi.fn();
    const { el } = await mountGate(status(), null, { onCancel, dismissible: true });

    const cancelButton = el.shadowRoot!.querySelector(".lock-gate__btn") as HTMLButtonElement;
    expect(cancelButton).toBeTruthy();
    cancelButton.click();
    await el.updateComplete;

    expect(onCancel).toHaveBeenCalledTimes(1);
  });

  it("lets Escape cancel composition before dismissing the dialog", async () => {
    const onCancel = vi.fn();
    const { el } = await mountGate(status(), null, { onCancel, dismissible: true });
    const input = el.shadowRoot!.querySelector("input")!;
    const init = { key: "Escape", bubbles: true, cancelable: true };
    for (const ime of [{ isComposing: true }, { keyCode: 229 }]) {
      const event = new KeyboardEvent("keydown", { ...init, ...ime });
      input.dispatchEvent(event);
      expect(event.defaultPrevented).toBe(false);
    }
    expect(onCancel).not.toHaveBeenCalled();
    input.dispatchEvent(new KeyboardEvent("keydown", init));
    expect(onCancel).toHaveBeenCalledTimes(1);
  });

  it("hides the cancel button and ignores Escape when not dismissible", async () => {
    const onCancel = vi.fn();
    const { el } = await mountGate(status(), null, { onCancel, dismissible: false });

    const cancelButton = el.shadowRoot!.querySelector('button[type="button"].lock-gate__btn');
    expect(cancelButton).toBeNull();
    const submitButton = el.shadowRoot!.querySelector('button[type="submit"].lock-gate__btn');
    expect(submitButton).toBeTruthy();

    const backdrop = el.shadowRoot!.querySelector(".lock-gate__backdrop") as HTMLElement;
    backdrop.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    await el.updateComplete;

    expect(onCancel).not.toHaveBeenCalled();
  });

  it("calls onCancel on a direct backdrop click but not on a click inside the dialog", async () => {
    const onCancel = vi.fn();
    const { el } = await mountGate(status(), null, { onCancel, dismissible: true });

    const dialog = el.shadowRoot!.querySelector(".lock-gate__dialog") as HTMLElement;
    dialog.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true }));
    await el.updateComplete;
    expect(onCancel).not.toHaveBeenCalled();

    const backdrop = el.shadowRoot!.querySelector(".lock-gate__backdrop") as HTMLElement;
    backdrop.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true }));
    await el.updateComplete;
    expect(onCancel).toHaveBeenCalledTimes(1);
  });
});

describe("metre-lock-gate card edge contrast", () => {
  const tokensCss = readFileSync(
    join(dirname(fileURLToPath(import.meta.url)), "..", "..", "styles", "tokens.css"),
    "utf8",
  );

  function block(selector: string): string {
    const start = tokensCss.indexOf(`${selector} {`);
    expect(start).toBeGreaterThanOrEqual(0);
    return tokensCss.slice(start, tokensCss.indexOf("}", start));
  }

  function token(css: string, name: string): string {
    const match = new RegExp(`${name}:\\s*(#[0-9a-fA-F]{6})\\s*;`).exec(css);
    expect(match, name).not.toBeNull();
    return match![1];
  }

  function luminance(hex: string): number {
    const [r, g, b] = [1, 3, 5].map((i) => {
      const c = Number.parseInt(hex.slice(i, i + 2), 16) / 255;
      return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
    });
    return 0.2126 * r + 0.7152 * g + 0.0722 * b;
  }

  function contrast(a: string, b: string): number {
    const [la, lb] = [luminance(a), luminance(b)];
    return (Math.max(la, lb) + 0.05) / (Math.min(la, lb) + 0.05);
  }

  it("draws the dialog edge with --metre-line-strong", () => {
    const gate = customElements.get("metre-lock-gate") as unknown as { styles: { cssText: string } };
    const dialogRule = /\.lock-gate__dialog\s*\{([^}]*)\}/.exec(gate.styles.cssText)?.[1] ?? "";
    expect(dialogRule).toMatch(/border:\s*1px solid var\(--metre-line-strong\)/);
  });

  it.each([
    ["day", ":root"],
    ["night", ':root[data-theme="dark"]'],
  ])("%s: card edge vs page background is at least 3:1 with --metre-line-strong", (_, selector) => {
    const css = block(selector);
    const bg = token(css, "--metre-bg");
    expect(contrast(token(css, "--metre-line-strong"), bg)).toBeGreaterThanOrEqual(3);
  });
});

it.each(["detach", "replace"])("ignores a late unlock after %s", async (change) => {
  let finish!: (value: unknown) => void;
  const controller = new MetreLockController(createPort(() => new Promise((resolve) => { finish = resolve; })));
  const onUnlocked = vi.fn();
  const { el } = await mountGate(status(), controller, { onUnlocked });
  const input = el.shadowRoot!.querySelector<HTMLInputElement>("input")!;
  input.value = "test";
  input.dispatchEvent(new Event("input"));
  el.shadowRoot!.querySelector("form")!.dispatchEvent(new Event("submit", { cancelable: true }));
  await el.updateComplete;

  if (change === "detach") {
    el.remove();
  } else {
    el.controller = new MetreLockController(createPort(async () => ({})));
    await el.updateComplete;
  }
  finish({ ok: true, locked: false, lockedUntil: 0 });
  await vi.runOnlyPendingTimersAsync();
  expect(onUnlocked).not.toHaveBeenCalled();
});

it.each(["replacement", "closed"])("blocks a stale submit before the %s render", async (change) => {
  const request = vi.fn(async () => ({ ok: false, locked: true }));
  const { el } = await mountGate(status(), new MetreLockController(createPort(request)));
  const input = el.shadowRoot!.querySelector<HTMLInputElement>(".lock-gate__input")!;
  input.value = "synthetic";
  input.dispatchEvent(new Event("input"));
  await el.updateComplete;
  if (change === "replacement") {
    el.controller = new MetreLockController(createPort(request));
  } else {
    el.status = null;
  }
  el.shadowRoot!.querySelector("form")!.dispatchEvent(new Event("submit", { cancelable: true }));
  await el.updateComplete;
  expect(request).not.toHaveBeenCalled();
  expect(el.shadowRoot!.querySelector<HTMLInputElement>("input")?.value ?? "").toBe("");
});
