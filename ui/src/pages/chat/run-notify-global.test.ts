import { describe, expect, it, vi } from "vitest";
import { RUN_NOTIFY_ASKED_KEY, RUN_NOTIFY_PREFS_KEY } from "./run-notify-ask.ts";
import {
  NOTIFY_PERMISSION_GLOBAL,
  RUN_NOTIFY_GLOBAL,
  RUN_NOTIFY_NATIVE_MARK,
  installRunNotifyGlobals,
  nativeNotifyPermission,
  onRunNotifyGlobalChange,
  onRunNotifyOwnerDecided,
  registerRunNotifyPane,
  runNotifyOwner,
  type RunNotifyGlobalTarget,
} from "./run-notify-global.ts";

type Api = {
  decide: (o: Record<string, unknown>) => Record<string, unknown>;
  viewed: (key?: string) => void;
  permissionPrompt: () => { text: string; buttons: string[] } | null;
  answerPermission: (yes: boolean) => void;
  prefs: Record<string, boolean>;
  notify: Record<string, boolean>;
  setPrefs: (next: Record<string, boolean>) => void;
};

function memoryStorage(seed: Record<string, string> = {}) {
  const data = new Map(Object.entries(seed));
  return {
    getItem: (key: string) => data.get(key) ?? null,
    setItem: (key: string, value: string) => void data.set(key, value),
    data,
  };
}

function fakeWindow(
  extra: Partial<RunNotifyGlobalTarget> = {},
  readyState: DocumentReadyState = "complete",
) {
  const target = new EventTarget() as unknown as RunNotifyGlobalTarget & EventTarget;
  target.addEventListener = EventTarget.prototype.addEventListener.bind(target);
  target.dispatchEvent = EventTarget.prototype.dispatchEvent.bind(target);
  const doc = new EventTarget();
  const document = {
    readyState,
    addEventListener: EventTarget.prototype.addEventListener.bind(doc),
  } as unknown as RunNotifyGlobalTarget["document"];
  Object.assign(target, { localStorage: memoryStorage(), document }, extra);
  const fireDomContentLoaded = () => doc.dispatchEvent(new Event("DOMContentLoaded"));
  return Object.assign(target, { fireDomContentLoaded });
}

function macShell() {
  const postMessage = vi.fn();
  return { postMessage, webkit: { messageHandlers: { pinkieNotify: { postMessage } } } };
}

// Same guard as super-pinkie ui/injections/laolao-run-notify.js:16.
const legacyYields = (target: RunNotifyGlobalTarget) => Boolean(target[RUN_NOTIFY_GLOBAL]);

describe("run-notify page globals (#486: __pinkieRunNotify / __pinkieNotifyPermission)", () => {
  it("waits for DOMContentLoaded, then publishes both names when no legacy script claimed them", () => {
    const shell = macShell();
    const target = fakeWindow({ webkit: shell.webkit }, "interactive");
    const decided = vi.fn();
    installRunNotifyGlobals(target);
    onRunNotifyOwnerDecided(decided, target);
    expect(runNotifyOwner(target)).toBe("pending");
    expect(target[RUN_NOTIFY_GLOBAL]).toBeUndefined();
    expect(decided).not.toHaveBeenCalled();

    target.fireDomContentLoaded();
    expect(runNotifyOwner(target)).toBe("native");
    expect(decided).toHaveBeenCalledWith("native");
    const api = target[RUN_NOTIFY_GLOBAL] as Api & Record<symbol, unknown>;
    expect(Object.isFrozen(api)).toBe(true);
    expect(api[RUN_NOTIFY_NATIVE_MARK]).toBe(true);
    expect(typeof target[NOTIFY_PERMISSION_GLOBAL]).toBe("function");
    // A legacy script arriving later stops at its own guard.
    expect(legacyYields(target)).toBe(true);
    // The shell is asked for its permission, as the injection did.
    expect(shell.postMessage).toHaveBeenCalledWith({ action: "status" });
  });

  it("gives way when the deferred legacy script claimed the name before DOMContentLoaded", () => {
    const shell = macShell();
    const target = fakeWindow({ webkit: shell.webkit }, "interactive");
    installRunNotifyGlobals(target);
    // laolao-run-notify.js (defer) runs after the entry module, before DOMContentLoaded.
    const legacy = { decide: () => null };
    const legacyPermission = () => {};
    target[RUN_NOTIFY_GLOBAL] = legacy;
    target[NOTIFY_PERMISSION_GLOBAL] = legacyPermission;
    const decided = vi.fn();
    onRunNotifyOwnerDecided(decided, target);

    target.fireDomContentLoaded();
    expect(runNotifyOwner(target)).toBe("legacy");
    expect(decided).toHaveBeenCalledWith("legacy");
    expect(target[RUN_NOTIFY_GLOBAL]).toBe(legacy);
    expect(target[NOTIFY_PERMISSION_GLOBAL]).toBe(legacyPermission);
    expect(shell.postMessage).not.toHaveBeenCalled();
  });

  it("decides right away for a complete document or an already claimed name", async () => {
    const done = fakeWindow({}, "complete");
    installRunNotifyGlobals(done);
    expect(runNotifyOwner(done)).toBe("native");

    const legacyFirst = fakeWindow({ [RUN_NOTIFY_GLOBAL]: { decide: () => null } }, "interactive");
    installRunNotifyGlobals(legacyFirst);
    expect(runNotifyOwner(legacyFirst)).toBe("legacy");

    // Entry evaluated again by a lazy chunk after DOMContentLoaded (before super-pinkie#892).
    const page = fakeWindow({}, "interactive");
    installRunNotifyGlobals(page);
    page.fireDomContentLoaded();
    const api = page[RUN_NOTIFY_GLOBAL];
    vi.resetModules();
    const copy = await import("./run-notify-global.ts");
    copy.installRunNotifyGlobals(page);
    expect(copy.runNotifyOwner(page)).toBe("native");
    expect(page[RUN_NOTIFY_GLOBAL]).toBe(api);
  });

  it("decide follows the injection rules used by laolao-metre-notify / laolao-metre-perm", () => {
    const target = fakeWindow();
    installRunNotifyGlobals(target);
    const api = target[RUN_NOTIFY_GLOBAL] as Api;
    const base = { prefs: api.prefs, notify: api.notify };
    expect(
      api.decide({ ...base, outcome: "done", isVisible: true, isCurrent: true, durationMs: 0 }),
    ).toEqual({ list: null, title: null, attention: false, system: false });
    expect(
      api.decide({ ...base, outcome: "ask", isVisible: false, isCurrent: false, durationMs: 0 }),
    ).toEqual({ list: "attention", title: "? ", attention: true, system: true });
    expect(
      api.decide({
        ...base,
        outcome: "done",
        isVisible: false,
        isCurrent: false,
        durationMs: 59_000,
      }).system,
    ).toBe(false);
  });

  it("decide uses the live switches independently unless the caller supplies them", () => {
    const target = fakeWindow();
    installRunNotifyGlobals(target);
    const api = target[RUN_NOTIFY_GLOBAL] as Api;
    const done = { outcome: "done", isVisible: false, isCurrent: false, durationMs: 70_000 };
    api.setPrefs({ list: false, title: false });
    target.dispatchEvent(
      new CustomEvent("pinkie:prefs-change", {
        detail: { notify: { done: false, waiting: false } },
      }),
    );

    const off = { list: null, title: null, attention: false, system: false };
    const on = { list: "unread", title: "✓ ", attention: true, system: true };
    const prefs = { list: true, title: true };
    const notify = { done: true, waiting: true };
    expect(api.decide(done)).toEqual(off);
    expect(api.decide({ ...done, prefs })).toEqual({ ...on, system: false });
    expect(api.decide({ ...done, notify })).toEqual({ ...off, system: true });
    expect(api.decide({ ...done, prefs, notify })).toEqual(on);
  });

  it("setPrefs persists, reaches every pane and fires pinkie:run-notify-prefs (laolao-settings-user)", () => {
    const storage = memoryStorage({
      [RUN_NOTIFY_PREFS_KEY]: JSON.stringify({ list: true, title: true }),
    });
    const target = fakeWindow({ localStorage: storage });
    installRunNotifyGlobals(target);
    const api = target[RUN_NOTIFY_GLOBAL] as Api;
    const paneA = { viewed: vi.fn(), setPrefs: vi.fn(), currentSession: () => "agent:main:a" };
    const paneB = { viewed: vi.fn(), setPrefs: vi.fn(), currentSession: () => "agent:main:b" };
    registerRunNotifyPane(paneA, target);
    const offB = registerRunNotifyPane(paneB, target);
    const events: unknown[] = [];
    target.addEventListener?.("pinkie:run-notify-prefs", (e) =>
      events.push((e as CustomEvent).detail),
    );

    api.setPrefs({ title: false });
    expect(JSON.parse(storage.data.get(RUN_NOTIFY_PREFS_KEY) ?? "{}")).toMatchObject({
      list: true,
      title: false,
    });
    expect(api.prefs.title).toBe(false);
    expect(paneA.setPrefs).toHaveBeenCalledWith(expect.objectContaining({ title: false }));
    expect(paneB.setPrefs).toHaveBeenCalledWith(expect.objectContaining({ title: false }));
    expect(events).toEqual([expect.objectContaining({ title: false })]);

    offB();
    api.viewed();
    expect(paneA.viewed).toHaveBeenCalledWith("agent:main:a");
    expect(paneB.viewed).not.toHaveBeenCalled();
    api.viewed("agent:main:x");
    expect(paneA.viewed).toHaveBeenLastCalledWith("agent:main:x");
  });

  it("native shell: asks only after the shell reports default, answers through the shell", () => {
    const shell = macShell();
    const storage = memoryStorage();
    const target = fakeWindow({ webkit: shell.webkit, localStorage: storage });
    installRunNotifyGlobals(target);
    const api = target[RUN_NOTIFY_GLOBAL] as Api;
    const report = target[NOTIFY_PERMISSION_GLOBAL] as (state: string) => void;
    const changed = vi.fn();
    onRunNotifyGlobalChange(changed, target);

    expect(api.permissionPrompt()).toBeNull();
    report("default");
    expect(nativeNotifyPermission(target)).toBe("default");
    expect(changed).toHaveBeenCalledTimes(1);
    expect(api.permissionPrompt()).toEqual({
      text: "碧琪做完事，要不要敲敲你？",
      buttons: ["好呀", "不用了"],
    });

    api.answerPermission(true);
    expect(storage.data.get(RUN_NOTIFY_ASKED_KEY)).toBe("yes");
    expect(shell.postMessage).toHaveBeenLastCalledWith({ action: "request-permission" });
    expect(api.permissionPrompt()).toBeNull();

    report("granted");
    storage.data.delete(RUN_NOTIFY_ASKED_KEY);
    expect(api.permissionPrompt()).toBeNull();
  });

  it("notify switches follow pinkie:prefs-change; both off means no ask", () => {
    const shell = macShell();
    const target = fakeWindow({ webkit: shell.webkit });
    installRunNotifyGlobals(target);
    const api = target[RUN_NOTIFY_GLOBAL] as Api;
    (target[NOTIFY_PERMISSION_GLOBAL] as (s: string) => void)("default");
    target.dispatchEvent?.(
      new CustomEvent("pinkie:prefs-change", {
        detail: { notify: { done: false, waiting: false } },
      }),
    );
    expect(api.notify).toEqual({ done: false, waiting: false });
    expect(api.permissionPrompt()).toBeNull();
  });

  it("installs once per window", () => {
    const shell = macShell();
    const target = fakeWindow({ webkit: shell.webkit });
    installRunNotifyGlobals(target);
    const api = target[RUN_NOTIFY_GLOBAL];
    installRunNotifyGlobals(target);
    expect(target[RUN_NOTIFY_GLOBAL]).toBe(api);
    expect(shell.postMessage).toHaveBeenCalledTimes(1);
  });
});
