// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  createMetreWebFlag,
  METRE_WEB_FLAG_STATUS_BACK,
  METRE_WEB_FLAG_STATUS_OFF,
  METRE_WEB_FLAG_STATUS_ON,
  METRE_WEB_FLAG_STATUS_UNKNOWN,
  type MetreWebFlagController,
  type SettingsEnginesHostLike,
} from "./metre-web-flag.ts";

function makeSettingsHost(): SettingsEnginesHostLike {
  const host = document.createElement("div") as SettingsEnginesHostLike;
  host.className = "pinkie-user-settings__engines";
  host.pinkieKit = {
    row(parent) {
      const control = document.createElement("div");
      parent.append(control);
      return { control };
    },
  };
  document.body.append(host);
  return host;
}

describe("K6 metre-web-flag controller", () => {
  let controller: MetreWebFlagController | null = null;
  let previousMode: string | null;

  beforeEach(() => {
    previousMode = document.documentElement.getAttribute("data-laolao-mode");
    document.documentElement.setAttribute("data-laolao-mode", "metre");
    document.body.replaceChildren();
  });

  afterEach(() => {
    controller?.dispose();
    controller = null;
    document.body.replaceChildren();
    if (previousMode === null) {
      document.documentElement.removeAttribute("data-laolao-mode");
    } else {
      document.documentElement.setAttribute("data-laolao-mode", previousMode);
    }
  });

  it("mounts once per host, syncs initial status, enables /metre/ in Metre mode, and rolls back", async () => {
    const navigate = vi.fn();
    let pathname = "/";
    const rpc = vi
      .fn()
      .mockResolvedValueOnce({ ok: true, enabled: false })
      .mockResolvedValueOnce({ ok: true, enabled: true })
      .mockResolvedValueOnce({ ok: true, enabled: false });

    controller = createMetreWebFlag({
      doc: document,
      win: window,
      rpc,
      navigate,
      getPathname: () => pathname,
    });
    controller.attach();

    const host = makeSettingsHost();
    window.dispatchEvent(new CustomEvent("pinkie:settings-engines", { detail: { host } }));
    // Second dispatch on same host must be idempotent
    window.dispatchEvent(new CustomEvent("pinkie:settings-engines", { detail: { host } }));
    expect(host.querySelectorAll("[data-pk-metre-web-controls]").length).toBe(1);

    const status = host.querySelector<HTMLParagraphElement>("[data-pk-metre-web-status]");
    await vi.waitFor(() => {
      expect(rpc).toHaveBeenCalledWith("pinkie.metreWeb.status", {}, 8000);
    });
    expect(status?.textContent).toBe(METRE_WEB_FLAG_STATUS_OFF);

    // Enable -> navigates to /metre/ in Metre mode
    host.querySelector<HTMLButtonElement>('[data-pk-metre-web-action="enable"]')?.click();
    await vi.waitFor(() => {
      expect(status?.textContent).toBe(METRE_WEB_FLAG_STATUS_ON);
    });
    expect(navigate).toHaveBeenCalledWith("/metre/");

    // Rollback from /metre/ -> navigates back to /
    pathname = "/metre/";
    host.querySelector<HTMLButtonElement>('[data-pk-metre-web-action="rollback"]')?.click();
    await vi.waitFor(() => {
      expect(status?.textContent).toBe(METRE_WEB_FLAG_STATUS_BACK);
    });
    expect(navigate).toHaveBeenCalledWith("/");
  });

  it("shows unconfirmed when status RPC fails and surfaces server error messages without navigating", async () => {
    const navigate = vi.fn();
    const rpc = vi
      .fn()
      .mockRejectedValueOnce(new Error("offline"))
      .mockResolvedValueOnce({ ok: false, error: "写入配置失败" });

    controller = createMetreWebFlag({
      doc: document,
      win: window,
      rpc,
      navigate,
    });
    const host = makeSettingsHost();
    controller.attach();

    const status = host.querySelector<HTMLParagraphElement>("[data-pk-metre-web-status]");
    await vi.waitFor(() => {
      expect(status?.textContent).toBe(METRE_WEB_FLAG_STATUS_UNKNOWN);
    });

    host.querySelector<HTMLButtonElement>('[data-pk-metre-web-action="enable"]')?.click();
    await vi.waitFor(() => {
      expect(status?.textContent).toBe("写入配置失败");
    });
    expect(navigate).not.toHaveBeenCalled();
  });

  it.each([true, false])("reconciles a delayed read after write success=%s", async (success) => {
    const initial = Promise.withResolvers<unknown>();
    const rpc = vi
      .fn()
      .mockReturnValueOnce(initial.promise)
      .mockResolvedValueOnce(success ? { enabled: true } : { ok: false, error: "写入失败" });
    controller = createMetreWebFlag({ doc: document, win: window, rpc, navigate: vi.fn() });
    controller.attach();
    const host = makeSettingsHost();
    window.dispatchEvent(new CustomEvent("pinkie:settings-engines", { detail: { host } }));
    const status = host.querySelector("[data-pk-metre-web-status]")!;
    const buttons = [...host.querySelectorAll<HTMLButtonElement>("[data-pk-metre-web-action]")];
    const pressed = () => buttons.map((b) => b.getAttribute("aria-pressed"));
    expect(status.textContent).toBe("正在读取开关状态…");
    expect(pressed()).toEqual(["false", "false"]);
    host.querySelector<HTMLButtonElement>('[data-pk-metre-web-action="enable"]')!.click();
    await vi.waitFor(() =>
      expect(status.textContent).toBe(success ? METRE_WEB_FLAG_STATUS_ON : "写入失败"),
    );
    initial.resolve({ enabled: false });
    await initial.promise;
    expect(status.textContent).toBe(success ? METRE_WEB_FLAG_STATUS_ON : "写入失败");
    expect(pressed()).toEqual(
      buttons.map((b) => String((b.dataset.pkMetreWebAction === "enable") === success)),
    );
  });
});
