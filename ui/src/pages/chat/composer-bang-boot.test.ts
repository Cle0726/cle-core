/* @vitest-environment jsdom */

// K6 composer-bang boot: native replacement for laolao-composer-bang.js.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  installComposerBang,
  startComposerBang,
  type ComposerBangBoot,
  type ComposerBangTarget,
} from "./composer-bang-boot.ts";

type Call = { method: string; params: Record<string, unknown> };

let boot: ComposerBangBoot | null = null;
let calls: Call[] = [];
let enabled = false;
let runReplies: Array<unknown> = [];
let toasts: string[] = [];

function gwRequest(method: string, params: Record<string, unknown>): Promise<unknown> {
  calls.push({ method, params });
  if (method === "pinkie.shell.config.get") {
    return Promise.resolve({ enabled });
  }
  if (method === "pinkie.shell.config.set") {
    enabled = params.enabled === true;
    return Promise.resolve({ enabled });
  }
  if (method === "pinkie.shell.run") {
    const next = runReplies.shift();
    return next instanceof Error ? Promise.reject(next) : Promise.resolve(next);
  }
  return Promise.reject(new Error(`unexpected ${method}`));
}

function makeTarget(extra: Record<string, unknown> = {}): ComposerBangTarget {
  const events = new EventTarget();
  return {
    document,
    addEventListener: events.addEventListener.bind(events),
    removeEventListener: events.removeEventListener.bind(events),
    dispatchEvent: events.dispatchEvent.bind(events),
    Pinkie: {},
    __laolaoSidebar: { gwRequest },
    __laolaoToast: (text: string) => toasts.push(text),
    ...extra,
  };
}

const flush = () =>
  new Promise((resolve) => {
    setTimeout(resolve, 0);
  });
const textarea = () =>
  document.querySelector<HTMLTextAreaElement>(".agent-chat__composer-combobox textarea")!;
const combo = () => document.querySelector<HTMLElement>(".agent-chat__composer-combobox")!;

function typeInto(value: string) {
  textarea().value = value;
  textarea().dispatchEvent(new Event("input", { bubbles: true }));
}

async function startEnabled(): Promise<ComposerBangBoot> {
  enabled = true;
  boot = startComposerBang(makeTarget());
  await flush();
  return boot!;
}

function sendRequest(message: string) {
  return { id: "r1", params: { sessionKey: "s1", message, idempotencyKey: "idem-1" } };
}

beforeEach(() => {
  document.body.innerHTML =
    '<div class="agent-chat__composer-combobox"><textarea></textarea></div>';
  calls = [];
  enabled = false;
  runReplies = [];
  toasts = [];
});

afterEach(() => {
  boot?.dispose();
  boot = null;
  document.body.innerHTML = "";
});

describe("installing", () => {
  it("stays inert when the legacy injection already owns Pinkie.composerBang", () => {
    const legacy = { intercept: vi.fn() };
    const target = makeTarget({ Pinkie: { composerBang: legacy } });
    boot = startComposerBang(target);

    expect(boot).toBeNull();
    expect((target.Pinkie as { composerBang: unknown }).composerBang).toBe(legacy);
    expect(calls).toEqual([]);
  });

  it("waits for DOMContentLoaded while the document is still loading", () => {
    let onReady: (() => void) | undefined;
    const loadingDoc = {
      readyState: "loading",
      addEventListener: (type: string, listener: () => void) => {
        if (type === "DOMContentLoaded") {
          onReady = listener;
        }
      },
    };
    const target = makeTarget({ document: loadingDoc as unknown as Document });
    installComposerBang(target);

    expect(Object.hasOwn(target.Pinkie as object, "composerBang")).toBe(false);
    expect(onReady).toBeTypeOf("function");
  });

  it("publishes the bridge and ignores a late legacy assignment", async () => {
    const target = makeTarget();
    boot = startComposerBang(target);
    await flush();
    const pinkie = target.Pinkie as Record<string, unknown>;

    expect(pinkie.composerBang).toBe(boot!.bridge);
    expect(() => {
      "use strict";
      pinkie.composerBang = { intercept: () => false };
    }).not.toThrow();
    expect(pinkie.composerBang).toBe(boot!.bridge);
    expect(boot!.bridge.parseBang("!ls -la")).toEqual({ kind: "command", command: "ls -la" });
  });
});

describe("composer tag", () => {
  it("shows 命令 for a !command only while the feature is on", async () => {
    await startEnabled();

    typeInto("!git status");
    expect(combo().querySelector(".laolao-composer-bang__tag")?.textContent).toBe("命令");
    expect(combo().classList.contains("laolao-composer-bang--on")).toBe(true);

    typeInto("! with a space");
    expect(combo().querySelector(".laolao-composer-bang__tag")).toBeNull();
    expect(combo().classList.contains("laolao-composer-bang--on")).toBe(false);
  });

  it("never tags while the feature is off", async () => {
    boot = startComposerBang(makeTarget());
    await flush();

    typeInto("!git status");
    expect(combo().querySelector(".laolao-composer-bang__tag")).toBeNull();
  });
});

describe("chat.send intercept", () => {
  it("lets messages through untouched while the feature is off", async () => {
    boot = startComposerBang(makeTarget());
    await flush();
    const reply = vi.fn();

    expect(await boot!.bridge.intercept("s1", sendRequest("!ls"), reply)).toBe(false);
    expect(reply).not.toHaveBeenCalled();
    expect(calls.some((call) => call.method === "pinkie.shell.run")).toBe(false);
  });

  it("runs a command on the gateway and answers the send itself", async () => {
    const ready = await startEnabled();
    runReplies = [{ status: "ok" }];
    const reply = vi.fn();

    expect(await ready.bridge.intercept("s1", sendRequest("!ls -la"), reply)).toBe(true);
    expect(calls.find((call) => call.method === "pinkie.shell.run")?.params).toEqual({
      sessionKey: "s1",
      command: "ls -la",
    });
    expect(reply).toHaveBeenCalledWith(true, { status: "ok", runId: "idem-1" });
  });

  it("rewrites !! to a plain message that still goes to the model", async () => {
    const ready = await startEnabled();
    const request = sendRequest("!!important");

    expect(await ready.bridge.intercept("s1", request, vi.fn())).toBe("rewrite");
    expect(request.params.message).toBe("!important");
  });

  it("asks before running, then reruns with confirmed", async () => {
    const ready = await startEnabled();
    runReplies = [{ status: "confirm", command: "rm -rf build", cwd: "F:/proj" }, { status: "ok" }];
    const reply = vi.fn();
    const pending = ready.bridge.intercept("s1", sendRequest("!rm -rf build"), reply);
    await flush();

    const dialog = document.querySelector<HTMLElement>(".laolao-composer-bang__dialog")!;
    expect(dialog.getAttribute("role")).toBe("alertdialog");
    expect(dialog.querySelector(".laolao-composer-bang__command")?.textContent).toBe(
      "rm -rf build",
    );
    expect(dialog.querySelector(".laolao-composer-bang__cwd")?.textContent).toBe("文件夹：F:/proj");
    expect(document.activeElement?.textContent).toBe("算了");
    [...dialog.querySelectorAll("button")].find((node) => node.textContent === "跑")!.click();

    expect(await pending).toBe(true);
    expect(document.querySelector(".laolao-composer-bang__mask")).toBeNull();
    const runs = calls.filter((call) => call.method === "pinkie.shell.run");
    expect(runs[1]?.params).toEqual({ sessionKey: "s1", command: "rm -rf build", confirmed: true });
    expect(reply).toHaveBeenCalledWith(true, { status: "ok", runId: "idem-1" });
  });

  it("puts the command back quietly when the dialog is dismissed with Escape", async () => {
    const ready = await startEnabled();
    runReplies = [{ status: "confirm", command: "rm x", cwd: "F:/proj" }];
    const reply = vi.fn();
    textarea().focus();
    const pending = ready.bridge.intercept("s1", sendRequest("!rm x"), reply);
    await flush();
    textarea().value = "";
    expect(document.querySelector('[role="alertdialog"]')?.getAttribute("aria-modal")).toBe("true");
    expect(document.activeElement?.textContent).toBe("算了");
    for (const shiftKey of [true, false]) {
      const tab = new KeyboardEvent("keydown", { key: "Tab", shiftKey, cancelable: true });
      document.dispatchEvent(tab);
      expect(tab.defaultPrevented).toBe(true);
      expect(document.activeElement?.textContent).toBe(shiftKey ? "跑" : "算了");
    }
    document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", cancelable: true }));
    expect(document.activeElement).toBe(textarea());

    expect(await pending).toBe(true);
    await flush();
    expect(reply).toHaveBeenCalledWith(false, "没有跑");
    expect(textarea().value).toBe("!rm x");
    expect(combo().querySelector(".laolao-composer-bang__hint")).toBeNull();
    expect(combo().querySelector(".laolao-composer-bang__tag")?.textContent).toBe("命令");
  });

  it("shows the gateway's refusal above the composer and restores the text", async () => {
    const ready = await startEnabled();
    runReplies = [new Error("这个会话还没绑定文件夹")];
    const reply = vi.fn();

    expect(await ready.bridge.intercept("s1", sendRequest("!ls"), reply)).toBe(true);
    textarea().value = "";
    await flush();

    expect(reply).toHaveBeenCalledWith(false, "这个会话还没绑定文件夹");
    const hint = combo().querySelector(".laolao-composer-bang__hint");
    expect(hint?.textContent).toBe("这个会话还没绑定文件夹");
    expect(hint?.getAttribute("role")).toBe("status");
    expect(textarea().value).toBe("!ls");

    // Typing again clears the hint (trusted input only in the browser; simulate via controller).
    ready.controller.onComposerInput("!ls", true);
    expect(combo().querySelector(".laolao-composer-bang__hint")).toBeNull();
  });

  it("restores only the originating empty draft and never clobbers another session or a newer draft", async () => {
    const sessionA = "agent:project:dashboard:harness0001";
    const sessionB = "agent:project:dashboard:prev01";
    document.body.innerHTML =
      '<openclaw-chat-pane active><form class="agent-chat__composer-combobox"><textarea></textarea></form></openclaw-chat-pane>';
    const pane = document.querySelector("openclaw-chat-pane") as HTMLElement & {
      state: { sessionKey: string; chatMessage: string };
    };
    pane.state = { sessionKey: sessionA, chatMessage: "" };

    const pendingRejects: Array<() => void> = [];
    const deferGwRequest = (method: string, params: Record<string, unknown>) => {
      calls.push({ method, params });
      if (method === "pinkie.shell.config.get") {
        return Promise.resolve({ enabled: true });
      }
      if (method === "pinkie.shell.run") {
        return new Promise((_, reject) => {
          pendingRejects.push(() => reject(new Error("合成拒绝")));
        });
      }
      return Promise.reject(new Error(`unexpected ${method}`));
    };

    boot = startComposerBang(makeTarget({ __laolaoSidebar: { gwRequest: deferGwRequest } }));
    await flush();

    const command = "!synthetic-never-executes";
    const reply = vi.fn();

    // 1) Run in session A, switch to session B, type draft in B, then A's command rejects.
    textarea().value = "";
    pane.state.chatMessage = "";
    const run1 = boot!.bridge.intercept(
      sessionA,
      { params: { sessionKey: sessionA, message: command } },
      reply,
    );
    await flush();
    expect(pendingRejects).toHaveLength(1);
    pane.state.sessionKey = sessionB;
    pane.state.chatMessage = "合成 B 的草稿";
    textarea().value = "合成 B 的草稿";
    pendingRejects[0]!();
    await run1;
    await flush();
    expect(textarea().value).toBe("合成 B 的草稿");
    expect(pane.state.chatMessage).toBe("合成 B 的草稿");
    expect(combo().querySelector(".laolao-composer-bang__hint")).toBeNull();

    // 2) Switch back to session A, run again, type a newer draft in A, then reject.
    pane.state.sessionKey = sessionA;
    pane.state.chatMessage = "";
    textarea().value = "";
    const run2 = boot!.bridge.intercept(
      sessionA,
      { params: { sessionKey: sessionA, message: command } },
      reply,
    );
    await flush();
    expect(pendingRejects).toHaveLength(2);
    pane.state.chatMessage = "合成 A 的新草稿";
    textarea().value = "合成 A 的新草稿";
    pendingRejects[1]!();
    await run2;
    await flush();
    expect(textarea().value).toBe("合成 A 的新草稿");
    expect(pane.state.chatMessage).toBe("合成 A 的新草稿");

    // 3) Run again in session A while draft stays empty: refusal restores command.
    pane.state.chatMessage = "";
    textarea().value = "";
    const run3 = boot!.bridge.intercept(
      sessionA,
      { params: { sessionKey: sessionA, message: command } },
      reply,
    );
    await flush();
    expect(pendingRejects).toHaveLength(3);
    pendingRejects[2]!();
    await run3;
    await flush();
    expect(textarea().value).toBe(command);
    expect(pane.state.chatMessage).toBe(command);
    expect(combo().querySelector(".laolao-composer-bang__hint")?.textContent).toBe("合成拒绝");
  });
});

describe("settings switch card", () => {
  function settingsRoot(): HTMLElement {
    const root = document.createElement("div");
    root.className = "pinkie-user-settings__scroll";
    root.innerHTML = '<div class="pinkie-user-settings__footer"></div>';
    document.body.append(root);
    return root;
  }

  it("mounts once before the footer when the settings panel opens", async () => {
    const target = makeTarget();
    boot = startComposerBang(target);
    const root = settingsRoot();
    (target.dispatchEvent as (event: Event) => boolean)(
      new CustomEvent("pinkie:settings-ready", { detail: root }),
    );
    boot!.mountSettingsCard(root);
    await flush();

    const cards = root.querySelectorAll(".pk-shell-card");
    expect(cards).toHaveLength(1);
    expect(cards[0]?.nextElementSibling?.className).toBe("pinkie-user-settings__footer");
    expect(cards[0]?.querySelector(".pinkie-user-settings__card-title")?.textContent).toBe(
      "聊天里用 ! 直接跑命令",
    );
    const icon = cards[0]?.querySelector(".pinkie-user-settings__icon");
    expect(icon?.textContent).toBe("");
    const svg = icon?.querySelector("svg.pinkie-page-mark");
    expect(svg?.getAttribute("viewBox")).toBe("0 0 24 24");
    expect(svg?.querySelector("path")?.getAttribute("d")).toBe(
      "M4 5h16q2 0 2 2v10q0 2-2 2H4q-2 0-2-2V7q0-2 2-2Zm3 4 3 3-3 3m6 0h4",
    );
    const sw = cards[0]!.querySelector<HTMLButtonElement>('[role="switch"]')!;
    expect(sw.getAttribute("aria-checked")).toBe("false");
    // Metre: title + switch only, no standing explanatory copy.
    expect(cards[0]!.querySelector(".pinkie-user-settings__hint")).toBeNull();
    expect(cards[0]!.textContent).not.toContain("模型看不到");
  });

  it("delegates the settings card icon to Pinkie.pageTools.putIcon when present", async () => {
    const putIcon = vi.fn((host: Element, name: string) => {
      host.setAttribute("data-icon-name", name);
    });
    const target = makeTarget({ Pinkie: { pageTools: { putIcon } } });
    boot = startComposerBang(target);
    const root = settingsRoot();
    boot!.mountSettingsCard(root);
    await flush();
    const icon = root.querySelector(".pk-shell-card .pinkie-user-settings__icon");
    expect(putIcon).toHaveBeenCalledWith(icon, "terminal");
    expect(icon?.getAttribute("data-icon-name")).toBe("terminal");
  });

  it("flips the gateway flag from the switch", async () => {
    boot = startComposerBang(makeTarget());
    const root = settingsRoot();
    boot!.mountSettingsCard(root);
    await flush();
    const sw = root.querySelector<HTMLButtonElement>('[role="switch"]')!;

    sw.click();
    await flush();

    expect(calls.find((call) => call.method === "pinkie.shell.config.set")?.params).toEqual({
      enabled: true,
    });
    expect(sw.getAttribute("aria-checked")).toBe("true");
    expect(sw.disabled).toBe(false);
    expect(boot!.bridge.isEnabled()).toBe(true);
  });

  it("reverts the switch and toasts when the gateway refuses", async () => {
    const failing = (method: string, params: Record<string, unknown>) =>
      method === "pinkie.shell.config.set"
        ? Promise.reject(new Error("网关忙"))
        : gwRequest(method, params);
    boot = startComposerBang(makeTarget({ __laolaoSidebar: { gwRequest: failing } }));
    const root = settingsRoot();
    boot!.mountSettingsCard(root);
    await flush();
    const sw = root.querySelector<HTMLButtonElement>('[role="switch"]')!;

    sw.click();
    await flush();

    expect(sw.getAttribute("aria-checked")).toBe("false");
    expect(toasts).toEqual(["没改成：网关忙"]);
  });
});
