import { expect, it, vi } from "vitest";
import { page } from "vitest/browser";
import { installUpdateBackground } from "./update-background-boot.ts";
import { UPDATE_READY_NOTICE_KEY, UPDATE_READY_TOAST_ID } from "./update-background.ts";
import { installUpdateDialog, type UpdateDialogTarget } from "./update-dialog-boot.ts";
import styles from "../../styles/update-dialog.css?inline";

it.each(["light", "dark"])(
  "manual download creates the native ready badge in %s, including closing to background",
  async (theme) => {
    const oldMode = document.documentElement.getAttribute("data-laolao-mode");
    const oldTheme = document.documentElement.getAttribute("data-theme-mode");
    document.documentElement.setAttribute("data-laolao-mode", "chat");
    document.documentElement.setAttribute("data-theme-mode", theme);
    const fixture = document.createElement("section");
    fixture.innerHTML =
      '<div id="pinkie-native-window-controls"><button data-act="update" title="检查更新" aria-label="检查更新">更新</button></div>';
    document.body.append(fixture);
    const sheet = document.createElement("style");
    sheet.textContent = styles;
    document.head.append(sheet);
    const button = fixture.querySelector<HTMLButtonElement>("button")!;
    const values = new Map<string, string>([["pinkie-update-route", "official"]]);
    let resolvePrepare!: (value: unknown) => void;
    const prepared = new Promise<unknown>((resolve) => {
      resolvePrepare = resolve;
    });
    const prepare_update = vi.fn(() => prepared);
    const apply_update = vi.fn();
    const check_for_updates = vi.fn();
    const target: UpdateDialogTarget = {
      document,
      localStorage: {
        getItem: (key) => values.get(key) ?? null,
        setItem: (key, value) => void values.set(key, value),
      },
      pywebview: { api: { check_for_updates, prepare_update, apply_update } },
    };
    const dialog = installUpdateDialog(target)!;
    const background = installUpdateBackground(target, dialog)!;
    try {
      button.focus();
      dialog.bridge.open({ available: true, version: "3.1.0", currentVersion: "3.0.0" });
      await page.getByRole("button", { name: "开始下载" }).click();
      expect(prepare_update).toHaveBeenCalledExactlyOnceWith("official");
      expect(button.classList.contains("has-update")).toBe(false);
      await page.getByRole("button", { name: "后台下载" }).click();
      expect(document.querySelector("#pinkie-update-v2")).toBeNull();
      expect(document.activeElement).toBe(button);
      resolvePrepare({ ready: true });
      await vi.waitFor(() => expect(button.classList.contains("has-update")).toBe(true));
      expect(button.title).toBe("新版 3.1.0 已就绪，点击查看安装选项");
      expect(values.get(UPDATE_READY_NOTICE_KEY)).toBe("3.1.0");
      expect(document.getElementById(UPDATE_READY_TOAST_ID)?.textContent).toContain("3.1.0");
      expect(document.activeElement).toBe(button);
      await page.getByRole("button", { name: /新版 3.1.0 已下载并校验/ }).click();
      expect(document.querySelector("#pinkie-update-v2")?.getAttribute("data-stage")).toBe("ready");
      expect(document.querySelector("#pinkie-update-ready")).toBeNull();
      expect(prepare_update).toHaveBeenCalledTimes(1);
      expect(check_for_updates).not.toHaveBeenCalled();
      expect(apply_update).not.toHaveBeenCalled();
    } finally {
      background.dispose();
      dialog.dispose();
      fixture.remove();
      sheet.remove();
      if (oldMode === null) {
        document.documentElement.removeAttribute("data-laolao-mode");
      } else {
        document.documentElement.setAttribute("data-laolao-mode", oldMode);
      }
      if (oldTheme === null) {
        document.documentElement.removeAttribute("data-theme-mode");
      } else {
        document.documentElement.setAttribute("data-theme-mode", oldTheme);
      }
    }
  },
);
