/* @vitest-environment jsdom */
import { afterEach, expect, it, vi } from "vitest";
import type { QuickSettingsProps } from "./quick.ts";
import { mountSettingsUserCards } from "./settings-user-cards.ts";
import { authMode, remoteAccessEnabled } from "./user-settings-rules.ts";

let dispose: (() => void) | undefined;
afterEach(() => {
  dispose?.();
  dispose = undefined;
  document.body.replaceChildren();
  document.documentElement.removeAttribute("data-pinkie-native-glass");
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

async function fixture(config: Record<string, unknown> = {}, platform = "Win32") {
  vi.spyOn(window.navigator, "platform", "get").mockReturnValue(platform);
  document.documentElement.dataset.pinkieNativeGlass = "1";
  const prefs: Record<string, unknown> = {
    hotkey: "default",
    menubar: true,
    autoSplit: true,
    notify: { done: true, waiting: true },
  };
  const savePrefs = vi.fn(async (patch: Record<string, unknown>) => {
    Object.assign(
      prefs,
      patch.notify
        ? { ...patch, notify: { ...(prefs.notify as object), ...(patch.notify as object) } }
        : patch,
    );
    return { ...prefs };
  });
  const pinkieNative = vi.fn(async (payload: Record<string, unknown>) => ({
    ok: true,
    accelerator: payload.accelerator,
  }));
  vi.stubGlobal("__pinkieNativeBridge", {
    loadPrefs: vi.fn(async () => ({ ...prefs })),
    savePrefs,
    pinkieNative,
  });
  const onChannelConfigure = vi.fn();
  const onSecurityConfigure = vi.fn();
  const request = vi.fn(async (method: string, params: Record<string, unknown>) => {
    if (method === "config.get") {
      return { hash: "verified", sourceConfig: config };
    }
    if (method === "pinkie.quiet.status") {
      return { pauseChannels: false };
    }
    if (method === "pinkie.quiet.prefs") {
      return { pauseChannels: params.pauseChannels };
    }
    return {};
  });
  const root = document.createElement("div");
  document.body.append(root);
  const props = { onChannelConfigure, onSecurityConfigure } as unknown as QuickSettingsProps;
  dispose = mountSettingsUserCards(root, request, () => props);
  window.dispatchEvent(new Event("load"));
  await vi.waitFor(() =>
    expect(root.querySelector('[aria-label="做完时通知"]')?.getAttribute("aria-checked")).toBe(
      "true",
    ),
  );
  const button = (text: string) =>
    [...root.querySelectorAll("button")].find((node) => node.textContent === text)!;
  const toggle = (label: string) =>
    root.querySelector<HTMLButtonElement>(`[aria-label="${label}"]`)!;
  const notify = toggle("做完时通知").closest("section")!;
  const status = notify.querySelector<HTMLElement>('[aria-live="polite"]')!;
  return {
    root,
    request,
    button,
    toggle,
    status,
    savePrefs,
    pinkieNative,
    onChannelConfigure,
    onSecurityConfigure,
  };
}

it("announces every confirmed notification preference's legacy receipt, and not just a generic success", async () => {
  const { toggle, status, pinkieNative, savePrefs } = await fixture();
  for (const [label, off, on] of [
    ["做完时通知", "做完时不再通知", "做完时会通知你"],
    ["等我回答时通知", "等你回答时不再通知", "等你回答时会通知你"],
    ["显示菜单栏图标", "图标已隐藏", "图标已显示"],
    ["碧琪自己分工", "分头做之前会先问你", "大活会自己分头做"],
  ]) {
    const control = toggle(label);
    control.click();
    await vi.waitFor(() => expect(status.textContent).toBe(off));
    expect(control.getAttribute("aria-checked")).toBe("false");
    control.click();
    await vi.waitFor(() => expect(status.textContent).toBe(on));
    expect(control.getAttribute("aria-checked")).toBe("true");
  }
  expect(pinkieNative.mock.calls).toEqual([
    [{ type: "setMenubar", enabled: false }],
    [{ type: "setMenubar", enabled: true }],
  ]);
  expect(savePrefs).toHaveBeenCalledTimes(8);
});

it("presents normalized platform hotkeys and conflict/disabled receipts only after durable save", async () => {
  const { root, button, status, pinkieNative, savePrefs } = await fixture({}, "MacIntel");
  expect(root.querySelector("kbd")?.textContent).toBe("⌥Space");
  button("修改").click();
  const press = new KeyboardEvent("keydown", {
    key: "k",
    code: "KeyK",
    metaKey: true,
    shiftKey: true,
    cancelable: true,
  });
  pinkieNative.mockResolvedValueOnce({ ok: true, accelerator: "Ctrl+Alt+Space" } as never);
  window.dispatchEvent(press);
  await vi.waitFor(() => expect(status.textContent).toBe("快捷键改成 ⌃⌥Space"));
  expect(root.querySelector("kbd")?.textContent).toBe("⌃⌥Space");
  pinkieNative.mockResolvedValueOnce({
    ok: true,
    accelerator: "Cmd+Shift+K",
    conflict: true,
  } as never);
  button("关闭").click();
  await vi.waitFor(() => expect(status.textContent).toBe("这个快捷键被占用了，已改用 ⌘⇧K"));
  expect(status.dataset.state).toBe("error");
  expect(root.querySelector("kbd")?.textContent).toBe("⌘⇧K");
  pinkieNative.mockResolvedValueOnce({ ok: true, accelerator: null } as never);
  button("关闭").click();
  await vi.waitFor(() => expect(status.textContent).toBe("快捷键已关闭"));
  expect(root.querySelector("kbd")?.textContent).toBe("已关闭");
  expect(status.dataset.state).toBe("success");
  pinkieNative.mockResolvedValueOnce({
    ok: true,
    accelerator: "Alt+Space",
    conflict: true,
  } as never);
  savePrefs.mockRejectedValueOnce(new Error("network unavailable"));
  button("关闭").click();
  await vi.waitFor(() => expect(status.textContent).toMatch(/^没保存上：/));
  expect(status.textContent).not.toContain("已改用");
  expect(root.querySelector("kbd")?.textContent).toBe("已关闭");
});

it("renders the connected disclosure and remote/no-auth warning, without credentials or configuration writes", async () => {
  const { root, request, button, onChannelConfigure, onSecurityConfigure } = await fixture({
    channels: {
      telegram: { enabled: true, token: "fixture-secret" },
      discord: { enabled: false },
      slack: {},
      feishu: { enabled: true },
      qqbot: { enabled: true },
      "openclaw-weixin": { enabled: true },
      novel: { enabled: true },
    },
    gateway: { bind: "lan", auth: { mode: "none" } },
  });
  const disclosure = root.querySelector<HTMLDetailsElement>(".pinkie-user-settings__channels")!;
  await vi.waitFor(() =>
    expect(disclosure?.querySelector(".pinkie-user-settings__count")?.textContent).toBe("2"),
  );
  expect(disclosure.open).toBe(false);
  expect(disclosure.querySelector("summary")?.textContent).toContain("已连接的其他应用");
  expect(
    [...disclosure.querySelectorAll(".pinkie-user-settings__channel-name")].map(
      (el) => el.textContent,
    ),
  ).toEqual(["Telegram", "其他应用"]);
  expect(
    [...disclosure.querySelectorAll(".pinkie-user-settings__channel-state")].map(
      (el) => el.textContent,
    ),
  ).toEqual(["已连接", "已连接"]);
  expect(root.textContent).not.toContain("fixture-secret");
  const warning = root.querySelector<HTMLElement>(".pinkie-user-settings__warning")!;
  expect(warning.hidden).toBe(false);
  expect(warning.querySelector(".pinkie-user-settings__warning-text")?.textContent).toBe(
    "网关可能可以从本机以外连接，但还没有设置访问验证。请到高级设置检查。",
  );
  button("连接更多").click();
  expect(onChannelConfigure).toHaveBeenCalledTimes(1);
  button("去高级设置").click();
  expect(onSecurityConfigure).toHaveBeenCalledTimes(1);
  expect(request.mock.calls.filter(([method]) => method === "config.get")).toHaveLength(1);
  expect(
    request.mock.calls.some(([method]) => method === "config.apply" || method === "config.set"),
  ).toBe(false);
});

it("keeps quiet controls accessible, confirmed and mutually exclusive", async () => {
  const { root, request } = await fixture();
  const on = root.querySelector<HTMLButtonElement>('[aria-label="Metre 模式下暂停消息渠道"]')!;
  const off = root.querySelector<HTMLButtonElement>('[aria-label="Metre 模式下消息渠道照常"]')!;
  await vi.waitFor(() => expect(off?.getAttribute("aria-pressed")).toBe("true"));
  expect(on.getAttribute("aria-pressed")).toBe("false");
  on.click();
  await vi.waitFor(() => expect(on.getAttribute("aria-pressed")).toBe("true"));
  expect(off.getAttribute("aria-pressed")).toBe("false");
  expect(request).toHaveBeenCalledWith("pinkie.quiet.prefs", { pauseChannels: true });
});

it.each([
  [{ gateway: { bind: "loopback" } }, "localhost", false],
  [{ gateway: { bind: "loopback" } }, "127.0.0.1", false],
  [{ gateway: { bind: "custom", customBindHost: "[::1]" } }, "test.localhost", false],
  [{ gateway: { tailscale: { mode: "funnel" } } }, "localhost", true],
  [{ gateway: { bind: "lan" } }, "localhost", true],
  [{ gateway: { bind: "tailnet" } }, "localhost", true],
  [{ gateway: { bind: "0.0.0.0" } }, "localhost", true],
  [{ gateway: { bind: "::" } }, "localhost", true],
  [{ gateway: { bind: "custom", customBindHost: "10.0.0.12" } }, "localhost", true],
  [{ gateway: { bind: "loopback" } }, "10.0.0.12", true],
  [{ gateway: { remote: { url: "https://127.0.0.1:18789" } } }, "localhost", false],
  [{ gateway: { remote: { address: "localhost:18789" } } }, "localhost", false],
  [{ gateway: { remote: { address: "192.0.2.1:18789" } } }, "localhost", true],
  [{ gateway: { remote: { url: "wss://example.test" } } }, "localhost", true],
  [{ mobile: { remoteUrl: "https://example.test" } }, "localhost", true],
  [{ gateway: { mobile: { remoteUrl: "https://example.test" } } }, "localhost", true],
])("detects only external reachability (%j, %s)", (config, host, expected) => {
  expect(remoteAccessEnabled(config, host)).toBe(expected);
});

it.each([
  [{}, "none"],
  [{ mode: " NONE ", token: "fixture" }, "none"],
  [{ mode: "token", password: "fixture" }, "token"],
  [{ password: "fixture", token: "fixture" }, "password"],
  [{ token: "fixture" }, "token"],
  [{ trustedProxy: { userHeader: "fixture" } }, "trusted-proxy"],
])(
  "detects the declared authentication mode without reading/displaying secrets",
  (auth, expected) => {
    expect(authMode({ gateway: { auth } })).toBe(expected);
  },
);

it.each([
  { gateway: { bind: "loopback", auth: { mode: "none" } } },
  { gateway: { bind: "lan", auth: { token: "fixture-secret" } } },
])(
  "hides warning for loopback or authenticated remote connection, and renders empty disclosure",
  async (config) => {
    const { root } = await fixture(config);
    await vi.waitFor(() =>
      expect(root.querySelector(".pinkie-user-settings__empty")?.textContent).toBe(
        "还没有连接其他应用。",
      ),
    );
    expect(root.querySelector<HTMLElement>(".pinkie-user-settings__warning")?.hidden).toBe(true);
    expect(root.querySelector(".pinkie-user-settings__count")?.textContent).toBe("0");
    expect(root.textContent).not.toContain("fixture-secret");
  },
);

it("never reports a successful host hotkey for a denied or malformed host response", async () => {
  const { root, button, status, pinkieNative, savePrefs } = await fixture();
  vi.spyOn(console, "warn").mockImplementation(() => {});
  pinkieNative.mockResolvedValueOnce({
    ok: false,
    error: "forbidden token=fixture-secret-123456",
  } as never);
  button("关闭").click();
  await vi.waitFor(() => expect(status.textContent).toBe("当前连接没有修改权限。"));
  expect(status.dataset.state).toBe("error");
  expect(savePrefs).not.toHaveBeenCalled();
  expect(status.textContent).not.toContain("fixture-secret");
  expect(root.querySelector("kbd")?.textContent).toBe("Ctrl+Alt+Space");
  pinkieNative.mockResolvedValueOnce({ ok: true, accelerator: 123 } as never);
  button("关闭").click();
  await vi.waitFor(() => expect(status.textContent).toMatch(/^快捷键没改成：/));
  expect(status.dataset.state).toBe("error");
  expect(savePrefs).not.toHaveBeenCalled();
});
