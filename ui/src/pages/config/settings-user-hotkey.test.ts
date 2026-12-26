/* @vitest-environment jsdom */
import { afterEach, expect, it, vi } from "vitest";
import { mountSettingsUserCards } from "./settings-user-cards.ts";

let dispose: (() => void) | undefined;
afterEach(() => {
  dispose?.();
  dispose = undefined;
  document.body.replaceChildren();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

async function mount() {
  const native = vi.fn(async () => ({ ok: true, accelerator: "Ctrl+K" }));
  const savePrefs = vi.fn(async () => ({ hotkey: "Ctrl+K" }));
  vi.stubGlobal("__pinkieNativeBridge", { pinkieNative: native, savePrefs });
  const root = document.createElement("div");
  document.body.append(root);
  dispose = mountSettingsUserCards(
    root,
    vi.fn(async (method: string) => (method === "pinkie.prefs.get" ? { hotkey: "Alt+Space" } : {})),
  );
  window.dispatchEvent(new Event("load"));
  await vi.waitFor(() => expect(root.querySelector("kbd")?.textContent).toBe("Alt+Space"));
  const button = (title: string) =>
    Array.from(root.querySelectorAll<HTMLButtonElement>("button")).find(
      (node) => node.textContent === title,
    )!;
  const edit = button("修改");
  const close = button("关闭");
  const status = edit.closest("section")!.querySelector<HTMLElement>('[aria-live="polite"]')!;
  return { root, native, savePrefs, edit, close, status };
}

function press(key: string, options: KeyboardEventInit = {}) {
  const event = new KeyboardEvent("keydown", { key, cancelable: true, ...options });
  window.dispatchEvent(event);
  return event;
}

it("restores the hotkey recorder when Escape cancels capture without stealing moved focus", async () => {
  const { edit, close, native, savePrefs, root } = await mount();
  edit.focus();
  edit.click();
  expect(edit.disabled).toBe(true);
  // jsdom does not model Chromium's focus loss when a button becomes disabled.
  document.body.tabIndex = -1;
  document.body.focus();
  document.body.removeAttribute("tabindex");
  expect(document.activeElement).toBe(document.body);
  expect(press("Escape").defaultPrevented).toBe(true);
  expect(edit.disabled).toBe(false);
  expect(document.activeElement).toBe(edit);
  expect(root.querySelector("kbd")?.textContent).toBe("Alt+Space");
  expect(native).not.toHaveBeenCalled();
  expect(savePrefs).not.toHaveBeenCalled();
  expect(press("Escape").defaultPrevented).toBe(false);

  edit.click();
  close.focus();
  press("Escape");
  expect(document.activeElement).toBe(close);
  expect(native).not.toHaveBeenCalled();
});

it("renders localized rejection, marks an error, warns with a diagnostic and clears the error on recovery", async () => {
  const { edit, close, native, savePrefs, status } = await mount();
  const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
  native.mockRejectedValueOnce(new Error("synthetic hotkey rejected"));
  edit.click();
  press("k", { code: "KeyK", ctrlKey: true });
  await vi.waitFor(() =>
    expect(status.textContent).toBe("快捷键没改成：操作没有完成，请到高级设置查看原因。"),
  );
  expect(status.dataset.state).toBe("error");
  expect(warn).toHaveBeenCalledWith("[pinkie] 设置操作没完成", "synthetic hotkey rejected");
  expect(savePrefs).not.toHaveBeenCalled();

  close.click();
  await vi.waitFor(() => expect(status.textContent).toBe("快捷键改成 Ctrl+K"));
  expect(status.dataset.state).toBe("success");
  expect(native).toHaveBeenLastCalledWith({ type: "setHotkey", accelerator: null });
  expect(savePrefs).toHaveBeenCalledTimes(1);
});

it.each([
  ["hash conflict", "设置刚刚有变化，请重新打开后再试。"],
  ["invalid accelerator", "这项设置不符合当前要求，请检查高级设置。"],
  ["forbidden token=fixture-secret-123456", "当前连接没有修改权限。"],
  ["network disconnected", "连接暂时中断，请恢复连接后重试。"],
])("keeps hotkey guidance safe for %s", async (diagnostic, message) => {
  const { close, native, status, savePrefs } = await mount();
  const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
  native.mockRejectedValueOnce(new Error(diagnostic));
  close.click();
  await vi.waitFor(() => expect(status.textContent).toBe("快捷键没改成：" + message));
  expect(status.dataset.state).toBe("error");
  expect(warn).toHaveBeenCalledTimes(1);
  expect(JSON.stringify(warn.mock.calls)).not.toContain("fixture-secret-123456");
  expect(status.textContent).not.toContain("fixture-secret");
  expect(savePrefs).not.toHaveBeenCalled();
});
