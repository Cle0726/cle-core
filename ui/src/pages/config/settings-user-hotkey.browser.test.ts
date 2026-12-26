import { afterEach, expect, it, vi } from "vitest";
import { page, userEvent } from "vitest/browser";
import { defineSettingsUserCards, type SettingsRequest } from "./settings-user-cards.ts";
import settingsCss from "../../styles/settings-user.css?raw";

let fixture: HTMLElement | undefined;
let style: HTMLStyleElement | undefined;
afterEach(() => {
  fixture?.remove();
  style?.remove();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  document.documentElement.removeAttribute("data-pinkie-native-glass");
});

async function mount() {
  defineSettingsUserCards();
  document.documentElement.dataset.pinkieNativeGlass = "1";
  style = document.createElement("style");
  style.textContent = settingsCss;
  document.head.append(style);
  fixture = document.createElement("pinkie-native-user-settings");
  fixture.id = "pinkie-native-user-settings";
  const native = vi.fn(async () => ({ ok: true, accelerator: null }));
  const savePrefs = vi.fn(async () => ({ hotkey: null }));
  vi.stubGlobal("__pinkieNativeBridge", {
    pinkieNative: native,
    savePrefs,
    loadPrefs: vi.fn(async () => ({ hotkey: "Alt+Space" })),
  });
  Object.assign(fixture, { request: vi.fn<SettingsRequest>(async () => ({})) });
  document.body.append(fixture);
  await vi.waitFor(() => expect(fixture?.querySelector("kbd")?.textContent).toBe("Alt+Space"));
  const row = page
    .getByText("快速提问快捷键", { exact: true })
    .element()
    .closest(".pinkie-user-settings__row")!;
  const button = (name: string) =>
    page.elementLocator(row).getByRole("button", { name, exact: true });
  const edit = button("修改");
  const close = button("关闭");
  const editNode = edit.element() as HTMLButtonElement;
  const closeNode = close.element() as HTMLButtonElement;
  const status = editNode.closest("section")!.querySelector<HTMLElement>('[aria-live="polite"]')!;
  return { edit, close, editNode, closeNode, native, savePrefs, status };
}

it.each(["Enter", "Space"])("returns keyboard capture to 修改 after %s and Escape", async (key) => {
  await page.viewport(820, 900);
  const { editNode, closeNode, native, savePrefs } = await mount();
  editNode.focus();
  await userEvent.keyboard(key === "Space" ? " " : "{Enter}");
  expect(editNode.disabled).toBe(true);
  await vi.waitFor(() => expect(document.activeElement).toBe(document.body));
  await userEvent.keyboard("{Escape}");
  expect(editNode.disabled).toBe(false);
  expect(document.activeElement).toBe(editNode);
  expect(fixture?.querySelector("kbd")?.textContent).toBe("Alt+Space");
  await userEvent.tab();
  expect(document.activeElement).toBe(closeNode);
  expect(native).not.toHaveBeenCalled();
  expect(savePrefs).not.toHaveBeenCalled();
});

it("shows the native hotkey rejection as an accessible error and clears its state after saving", async () => {
  await page.viewport(820, 900);
  const { close, native, savePrefs, status } = await mount();
  const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
  native.mockRejectedValueOnce(new Error("synthetic hotkey rejected"));
  await close.click();
  await vi.waitFor(() =>
    expect(status.textContent).toBe("快捷键没改成：操作没有完成，请到高级设置查看原因。"),
  );
  expect(status.getAttribute("aria-live")).toBe("polite");
  expect(status.dataset.state).toBe("error");
  expect(warn).toHaveBeenCalledWith("[pinkie] 设置操作没完成", "synthetic hotkey rejected");
  expect(savePrefs).not.toHaveBeenCalled();

  await close.click();
  await vi.waitFor(() => expect(status.textContent).toBe("快捷键已关闭"));
  expect(status.dataset.state).toBe("success");
  expect(savePrefs).toHaveBeenCalledWith({ hotkey: null });
});
