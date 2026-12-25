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

it.each(["light", "dark"])(
  "runs the actual dialog through synthetic native macOS phases in %s",
  async (theme) => {
    const root = document.documentElement;
    const oldMode = root.getAttribute("data-laolao-mode");
    const oldTheme = root.getAttribute("data-theme-mode");
    root.setAttribute("data-laolao-mode", "project");
    root.setAttribute("data-theme-mode", theme);
    const style = document.createElement("style");
    style.textContent = styles;
    document.head.append(style);
    const opener = document.createElement("button");
    opener.textContent = "更新";
    document.body.append(opener);
    opener.focus();
    const messages: { action: string; request: number; route?: string }[] = [];
    const target: UpdateDialogTarget = {
      document,
      localStorage: { getItem: () => "official", setItem() {} },
      __pinkieMacUpdaterV2: true,
      webkit: {
        messageHandlers: { laolaoUpdate: { postMessage: (m) => void messages.push(m as never) } },
      },
    };
    const dialog = installUpdateDialog(target)!;
    const progress = target["__pinkieUpdateProgress"] as (e: unknown) => void;
    const result = target["__pinkieUpdateResult"] as (id: number, e: unknown) => void;
    try {
      dialog.bridge.open();
      expect(messages[0]).toMatchObject({ action: "check", route: "official" });
      result(messages[0].request, { available: true, version: "3.0.0", currentVersion: "2.9.0" });
      await page.getByRole("button", { name: "开始下载" }).click();
      expect(messages[1]).toMatchObject({ action: "prepare", route: "official" });
      progress({
        stage: "download",
        downloaded: 1048576,
        total: 4194304,
        bytesPerSecond: 1048576,
        etaSeconds: 3,
      });
      expect(document.querySelector(".pinkie-upd__track")?.getAttribute("aria-valuenow")).toBe(
        "25",
      );
      progress({ stage: "download", downloaded: 2097152, total: null });
      expect(
        document.querySelector(".pinkie-upd__track")?.getAttribute("aria-valuenow"),
      ).toBeNull();
      await page.getByRole("button", { name: "后台下载" }).click();
      expect(document.querySelector("#pinkie-update-v2")).toBeNull();
      expect(document.activeElement).toBe(opener);
      dialog.bridge.open();
      expect(messages).toHaveLength(2);
      progress({ stage: "verify" });
      progress({ stage: "metadata", version: "3.0.0", notes: "发布说明一\n发布说明二" });
      expect(document.querySelector(".pinkie-upd__summary > span")?.textContent).toBe("发布说明一");
      result(messages[1].request, {
        available: true,
        ready: true,
        version: "3.0.0",
        currentVersion: "2.9.0",
      });
      await page.getByRole("button", { name: "安装并重启" }).click();
      expect(messages[2].action).toBe("apply");
      result(messages[2].request, { started: false, message: "安装暂不可用" });
      await expect.element(page.getByText("安装暂不可用")).toBeVisible();
      expect(messages.map((m) => m.action)).toEqual(["check", "prepare", "apply"]);
      await page.getByRole("button", { name: "关闭更新窗口" }).click();
      expect(document.activeElement).toBe(opener);
      expect(dialog.bridge.showInstalled({ version: "3.0.0", notes: "已装新版\n说明" })).toBe(true);
      expect(document.querySelector("#pinkie-update-v2")?.getAttribute("data-stage")).toBe(
        "installed",
      );
      await page.getByRole("button", { name: "知道了" }).click();
      expect(document.querySelector("#pinkie-update-v2")).toBeNull();
    } finally {
      dialog.dispose();
      style.remove();
      opener.remove();
      if (oldMode === null) {
        root.removeAttribute("data-laolao-mode");
      } else {
        root.setAttribute("data-laolao-mode", oldMode);
      }
      if (oldTheme === null) {
        root.removeAttribute("data-theme-mode");
      } else {
        root.setAttribute("data-theme-mode", oldTheme);
      }
    }
  },
);
