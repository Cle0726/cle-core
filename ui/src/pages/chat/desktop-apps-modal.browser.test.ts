import { afterEach, expect, it, vi } from "vitest";
import { page, userEvent } from "vitest/browser";
import { installDesktopApps, type DesktopAppsBootHandle } from "./desktop-apps-boot.ts";
import "../../styles/sidebar-surface.css";
import "../../styles/settings-user.css";
import "../../styles/chat/artifacts.css";
import "../../styles/chat/desktop-apps.css";

let handle: DesktopAppsBootHandle | null = null;
const roots: HTMLElement[] = [];

afterEach(() => {
  handle?.dispose();
  handle = null;
  for (const root of roots.splice(0)) {
    root.remove();
  }
  document.documentElement.removeAttribute("data-laolao-mode");
  document.documentElement.removeAttribute("data-pinkie-night");
  vi.unstubAllGlobals();
});

async function fixture(width: number, night: boolean) {
  await page.viewport(width, 500);
  document.documentElement.setAttribute("data-laolao-mode", "chat");
  document.documentElement.toggleAttribute("data-pinkie-night", night);
  vi.stubGlobal("Pinkie", {});
  vi.stubGlobal("webkit", { messageHandlers: { pinkieNative: { postMessage: vi.fn() } } });
  const native = vi.fn(async () => ({ ok: true }));
  vi.stubGlobal("pinkieNative", native);
  const rpc = vi.fn(async (method: string) => {
    if (method === "pinkie.apps.list") {
      return { apps: [{ id: "fixture", name: "合成应用" }] };
    }
    return { ok: true };
  });
  vi.stubGlobal("__laolaoSidebar", { gwRequest: rpc });
  const settings = document.createElement("div");
  settings.id = "laolao-user-settings";
  settings.style.inset = "0";
  settings.innerHTML = '<div class="pinkie-user-settings__scroll"><p>合成设置</p></div>';
  document.body.append(settings);
  roots.push(settings);
  handle = installDesktopApps();
  expect(handle).not.toBeNull();
  window.dispatchEvent(new Event("load"));
  handle?.publicApi.mount(settings);
  const uninstall = await vi.waitFor(() => {
    const button = settings.querySelector<HTMLButtonElement>(".pk-apps-uninstall");
    expect(button).not.toBeNull();
    return button!;
  });
  const modal = () => document.querySelector<HTMLElement>(".pk-apps-dialog");
  const cancel = () =>
    modal()?.querySelector<HTMLButtonElement>(
      ".laolao-modal__button:not(.laolao-modal__button--primary)",
    );
  const noMutation = () => {
    expect(native).not.toHaveBeenCalled();
    expect(
      rpc.mock.calls.filter(
        ([method]) => method === "pinkie.apps.remove" || method === "pinkie.apps.install",
      ),
    ).toHaveLength(0);
    expect(uninstall.isConnected).toBe(true);
  };
  return { uninstall, cancel, modal, noMutation };
}

it.each([
  [390, false],
  [820, true],
] as const)(
  "settings %ipx night=%s: Cancel is physically above the scroller and safe to click",
  async (width, night) => {
    const { uninstall, cancel, modal, noMutation } = await fixture(width, night);
    await userEvent.click(uninstall);
    const box = modal()!;
    const button = cancel()!;
    expect(box).not.toBeNull();
    const bounds = button.getBoundingClientRect();
    expect(bounds.width).toBeGreaterThan(0);
    expect(bounds.height).toBeGreaterThan(0);
    expect(
      document.elementFromPoint(bounds.x + bounds.width / 2, bounds.y + bounds.height / 2),
    ).toBe(button);
    expect(document.activeElement).toBe(button);
    expect(box.getAttribute("aria-modal")).toBe("true");
    await userEvent.click(button);
    expect(modal()).toBeNull();
    expect(document.activeElement).toBe(uninstall);
    noMutation();

    await userEvent.click(uninstall);
    await userEvent.keyboard("{Shift>}{Tab}{/Shift}");
    expect(document.activeElement).toBe(modal()!.querySelector(".laolao-modal__button--primary"));
    await userEvent.keyboard("{Tab}");
    expect(document.activeElement).toBe(cancel());
    await userEvent.keyboard("{Escape}");
    expect(modal()).toBeNull();
    expect(document.activeElement).toBe(uninstall);
    noMutation();
  },
);

it("install name prompt stays above the artifact viewer, keeps input focus, and cancels without writing", async () => {
  const { modal, cancel, noMutation } = await fixture(820, true);
  const viewer = document.createElement("div");
  viewer.className = "pinkie-art-viewer";
  const actions = document.createElement("div");
  viewer.append(actions);
  document.body.append(viewer);
  roots.push(viewer);
  window.dispatchEvent(
    new CustomEvent("pinkie:art-viewer", {
      detail: { item: { id: "fixture-source", kind: "html", title: "合成作品" }, actions },
    }),
  );
  const trigger = actions.querySelector<HTMLButtonElement>(".pk-apps-install")!;
  expect(trigger).not.toBeNull();
  await userEvent.click(trigger);
  const name = await vi.waitFor(() => {
    const field = modal()?.querySelector<HTMLInputElement>(".pk-apps-dialog__name");
    expect(field).not.toBeNull();
    expect(field).not.toBeUndefined();
    return field!;
  });
  expect(document.activeElement).toBe(name);
  expect(name.selectionStart).toBe(0);
  expect(name.selectionEnd).toBe(name.value.length);
  const button = cancel()!;
  const bounds = button.getBoundingClientRect();
  expect(document.elementFromPoint(bounds.x + bounds.width / 2, bounds.y + bounds.height / 2)).toBe(
    button,
  );
  await userEvent.click(button);
  expect(modal()).toBeNull();
  expect(document.activeElement).toBe(trigger);
  noMutation();
});
