// Control UI tests cover the Lit reactive controller bridging i18n subscriptions.
import type { ReactiveController, ReactiveControllerHost } from "lit";
import { describe, expect, it, vi } from "vitest";
import { I18nController } from "../lib/lit-controller.ts";
import { i18n } from "../lib/translate.ts";

function createHost() {
  const controllers: ReactiveController[] = [];
  const host = {
    addController: vi.fn((c: ReactiveController) => controllers.push(c)),
    removeController: vi.fn(),
    requestUpdate: vi.fn(),
    updateComplete: Promise.resolve(true),
  } as unknown as ReactiveControllerHost & { requestUpdate: ReturnType<typeof vi.fn> };
  return { host, controllers };
}

describe("I18nController", () => {
  it("registers itself on the host", () => {
    const { host, controllers } = createHost();
    const controller = new I18nController(host);
    expect(host.addController).toHaveBeenCalledWith(controller);
    expect(controllers).toEqual([controller]);
  });

  it("subscribes on connect and unsubscribes on disconnect", () => {
    const { host } = createHost();
    const unsubscribe = vi.fn(() => true);
    const subscribe = vi.spyOn(i18n, "subscribe").mockReturnValue(unsubscribe);
    const controller = new I18nController(host);
    expect(subscribe).not.toHaveBeenCalled();
    controller.hostConnected();
    expect(subscribe).toHaveBeenCalledTimes(1);
    controller.hostDisconnected();
    expect(unsubscribe).toHaveBeenCalledTimes(1);
    subscribe.mockRestore();
  });

  it("requests a host update when the subscription callback fires", () => {
    const { host } = createHost();
    let callback: (() => void) | undefined;
    const subscribe = vi.spyOn(i18n, "subscribe").mockImplementation((cb) => {
      callback = cb as () => void;
      return () => true;
    });
    new I18nController(host).hostConnected();
    expect(host.requestUpdate).not.toHaveBeenCalled();
    callback?.();
    expect(host.requestUpdate).toHaveBeenCalledTimes(1);
    subscribe.mockRestore();
  });

  it("tolerates disconnect without a prior connect", () => {
    const { host } = createHost();
    const controller = new I18nController(host);
    expect(() => controller.hostDisconnected()).not.toThrow();
  });
});
