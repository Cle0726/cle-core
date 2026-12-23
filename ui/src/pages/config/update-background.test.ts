import { afterEach, describe, expect, it, vi } from "vitest";
import { installUpdateBackground, hasLegacyUpdateDialog } from "./update-background-boot.ts";
import {
  UPDATE_READY_NOTICE_KEY,
  UPDATE_READY_TOAST_ID,
  type UpdateBackgroundController,
} from "./update-background.ts";
import { installUpdateDialog, type UpdateDialogTarget } from "./update-dialog-boot.ts";

const offer = { available: true, version: "3.1.0", currentVersion: "3.0.0" };
const verified = { ...offer, ready: true };
const handles: Array<{ dispose(): void }> = [];

function track<T extends { dispose(): void }>(handle: T | null): T {
  if (!handle) {
    throw new Error("fixture failed to install");
  }
  handles.push(handle);
  return handle;
}

function fixture() {
  document.documentElement.dataset.laolaoMode = "chat";
  document.body.innerHTML =
    '<div id="pinkie-native-window-controls"><button data-act="update" title="检查更新" aria-label="主动拉取更新"></button></div>';
  const values = new Map<string, string>([["pinkie-update-route", "official"]]);
  const localStorage = {
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => {
      values.set(key, value);
    },
  };
  const target: UpdateDialogTarget = { document, localStorage };
  const button = document.querySelector<HTMLButtonElement>('[data-act="update"]')!;
  const toast = () => document.getElementById(UPDATE_READY_TOAST_ID);
  return { target, values, button, toast };
}

function addScript(name: string, type = "") {
  const script = document.createElement("script");
  script.src = "/" + name;
  script.type = type;
  document.head.append(script);
  return script;
}

afterEach(() => {
  for (const h of handles.splice(0).toReversed()) {
    h.dispose();
  }
  document.querySelectorAll('script[src*="laolao-update-"]').forEach((script) => script.remove());
  document.body.replaceChildren();
  delete document.documentElement.dataset.laolaoMode;
  vi.useRealTimers();
});

describe("native background updater, synthetic host only", () => {
  it("checks/prepares once, exposes a badge, and opens the verified offer only on click", async () => {
    const { target, values, button, toast } = fixture();
    const pending = Promise.withResolvers<unknown>();
    const prepare_update = vi.fn(() => pending.promise);
    const check_for_updates = vi.fn(async () => offer);
    const apply_update = vi.fn(async () => ({ started: false }));
    target.pywebview = { api: { check_for_updates, prepare_update, apply_update } };
    const dialog = track(installUpdateDialog(target));
    const open = vi.spyOn(dialog.bridge, "open");
    const { port } = track(installUpdateBackground(target, dialog));
    const done = port!.run(offer);
    await port!.run(offer);
    expect(prepare_update).toHaveBeenCalledTimes(1);
    expect(open).not.toHaveBeenCalled();
    pending.resolve({ ready: true, version: offer.version, notes: "tested mock" });
    await done;
    expect(values.get(UPDATE_READY_NOTICE_KEY)).toBe(offer.version);
    expect(button.classList.contains("has-update")).toBe(true);
    expect(button.title).toContain(offer.version);
    expect(toast()?.textContent).toContain(offer.version);
    expect(open).not.toHaveBeenCalled();
    toast()?.click();
    expect(open).toHaveBeenCalledWith(expect.objectContaining(verified));
    expect(apply_update).not.toHaveBeenCalled();
  });

  it("opens the verified offer instead of a stale queued foreground snapshot", async () => {
    const { target } = fixture();
    const pending = Promise.withResolvers<unknown>();
    const apply_update = vi.fn();
    target.pywebview = {
      api: {
        check_for_updates: vi.fn(async () => offer),
        prepare_update: () => pending.promise,
        apply_update,
      },
    };
    const dialog = track(installUpdateDialog(target));
    const opened = vi.spyOn(dialog.bridge, "open");
    const { port } = track(installUpdateBackground(target, dialog));
    const done = port!.run(offer);
    expect(dialog.bridge.open({ ...offer, version: "3.0.1" })).toBe(true);
    expect(opened).not.toHaveBeenCalled();
    pending.resolve(verified);
    await done;
    expect(opened).toHaveBeenCalledExactlyOnceWith(expect.objectContaining(verified));
    expect(apply_update).not.toHaveBeenCalled();
  });

  it("tries the existing alternate route; nightly/current/malformed offers never prepare", async () => {
    const { target } = fixture();
    target.localStorage?.setItem("pinkie-update-route", "mirror");
    const check_for_updates = vi.fn(async (route?: string) =>
      route === "mirror" ? { temporaryError: true } : offer,
    );
    const prepare_update = vi.fn(async () => ({ ready: true, version: offer.version }));
    const apply_update = vi.fn();
    target.pywebview = { api: { check_for_updates, prepare_update, apply_update } };
    const dialog = track(installUpdateDialog(target));
    const { port } = track(installUpdateBackground(target, dialog));
    await port!.run();
    expect(check_for_updates.mock.calls).toEqual([["mirror"], ["official"]]);
    expect(prepare_update.mock.calls).toEqual([["official"]]);
    for (const version of ["3.0.0", "2.8.0", "nightly", undefined]) {
      check_for_updates.mockResolvedValueOnce({ ...offer, version });
      await port!.run();
    }
    expect(prepare_update).toHaveBeenCalledTimes(1);
    expect(apply_update).not.toHaveBeenCalled();
  });

  it("keeps a valid badge through temporary failures, then restores the original labels when installed", async () => {
    const { target, button, toast } = fixture();
    const check_for_updates = vi.fn();
    const prepare_update = vi.fn();
    target.pywebview = { api: { check_for_updates, prepare_update, apply_update: vi.fn() } };
    const dialog = track(installUpdateDialog(target));
    const { port } = track(installUpdateBackground(target, dialog));
    await port!.run(verified);
    expect(toast()).not.toBeNull();
    check_for_updates.mockResolvedValue({ temporaryError: true });
    await port!.run();
    expect(button.classList.contains("has-update")).toBe(true);
    check_for_updates.mockResolvedValue({ available: false, currentVersion: offer.version });
    await port!.run();
    expect(button.classList.contains("has-update")).toBe(false);
    expect(button.title).toBe("检查更新");
    expect(button.getAttribute("aria-label")).toBe("主动拉取更新");
    expect(toast()).toBeNull();
    expect(prepare_update).not.toHaveBeenCalled();
  });

  it("honors the persistent dedup key and never steals focus, with timer cleanup", async () => {
    vi.useFakeTimers();
    const { target, button, toast } = fixture();
    const handle = track(installUpdateBackground(target));
    target.localStorage?.setItem(UPDATE_READY_NOTICE_KEY, offer.version);
    button.focus();
    handle.port!.ready(verified);
    expect(button.classList.contains("has-update")).toBe(true);
    expect(document.activeElement).toBe(button);
    expect(toast()).toBeNull();
    handle.port!.ready({ ...verified, version: "3.2.0" });
    expect(toast()?.textContent).toContain("3.2.0");
    await vi.advanceTimersByTimeAsync(9_000);
    expect(toast()).toBeNull();
    expect(button.classList.contains("has-update")).toBe(true);
    handle.dispose();
    expect(button.classList.contains("has-update")).toBe(false);
    expect(vi.getTimerCount()).toBe(0);
  });

  it("uses the existing Mac result channel and command schema, and schedules only in that host", async () => {
    vi.useFakeTimers();
    const { target, toast } = fixture();
    target["__pinkieMacUpdaterV2"] = true;
    const messages: { action: string; request: number }[] = [];
    const postMessage = vi.fn((message: unknown) =>
      messages.push(message as (typeof messages)[number]),
    );
    target.webkit = { messageHandlers: { laolaoUpdate: { postMessage } } };
    const dialog = track(installUpdateDialog(target));
    const prev = target["__pinkieUpdateResult"];
    const foreground = vi.fn(prev as (id: number, value: unknown) => void);
    target["__pinkieUpdateResult"] = foreground;
    const handle = track(installUpdateBackground(target, dialog));
    await vi.advanceTimersByTimeAsync(14_999);
    expect(messages).toHaveLength(0);
    await vi.advanceTimersByTimeAsync(1);
    expect(messages.map(({ action }) => action)).toEqual(["check"]);
    const reply = target["__pinkieUpdateResult"] as (id: number, value: unknown) => void;
    expect(messages[0].request).toBeGreaterThan(900_000_000 - 1);
    expect(messages[0].request).toBeLessThan(1_000_000_000);
    reply(1, { available: false });
    expect(foreground).toHaveBeenCalledWith(1, { available: false });
    reply(messages[0].request, offer);
    await vi.advanceTimersByTimeAsync(0);
    expect(messages.map(({ action }) => action)).toEqual(["check", "prepare"]);
    reply(messages[1].request, verified);
    await vi.advanceTimersByTimeAsync(0);
    expect(toast()).not.toBeNull();
    expect(messages.some(({ action }) => action === "apply")).toBe(false);
    handle.dispose();
    expect(target["__pinkieUpdateResult"]).toBe(foreground);
    expect(vi.getTimerCount()).toBe(0);
  });

  it("does not install a second background owner and binds a pending legacy owner to Core", () => {
    const { target } = fixture();
    const script = addScript("laolao-update-background.js");
    const dialog = track(installUpdateDialog(target));
    const handle = track(installUpdateBackground(target, dialog));
    expect(handle.port).toBeUndefined();
    expect(target["Pinkie"]).toBeUndefined();
    const bind = vi.fn();
    const existing = { bind };
    target["Pinkie"] = { updates: existing };
    script.dispatchEvent(new Event("load"));
    expect(bind).toHaveBeenCalledOnce();
    expect(bind.mock.calls[0][0]).toEqual(
      expect.objectContaining({ supported: expect.any(Function) }),
    );
    expect((target["Pinkie"] as { updates: unknown }).updates).toBe(existing);
  });

  it("ignores disabled old tags and exposes the original bind surface to a legacy dialog", async () => {
    const { target, button } = fixture();
    addScript("laolao-update-background.js", "application/x-pinkie-legacy");
    addScript("laolao-update-background.js", "application/json");
    const skipped = addScript("laolao-update-background.js");
    skipped.noModule = true;
    const dialogScript = addScript("laolao-update-dialog.js");
    expect(hasLegacyUpdateDialog(document)).toBe(true);
    dialogScript.type = "application/x-pinkie-legacy";
    expect(hasLegacyUpdateDialog(document)).toBe(false);
    const { port } = track(installUpdateBackground(target));
    const state: UpdateBackgroundController["state"] = {
      stage: "check",
      info: null,
      busy: false,
      route: "official",
      notesOpen: false,
      errorAt: 0,
      errorMessage: "",
      progress: null,
    };
    const prepare_update = vi.fn(async () => verified);
    port!.bind({
      state,
      api: () => ({ check_for_updates: vi.fn(async () => offer), prepare_update }),
      supported: () => true,
      paint: vi.fn(),
      node: () => null,
    });
    await port!.run();
    expect(prepare_update).toHaveBeenCalledOnce();
    expect(state.stage).toBe("ready");
    expect(button.classList.contains("has-update")).toBe(true);
  });
});
