import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { rememberGatewayMethods } from "../gateway-methods.ts";
import { installPermModeChip } from "./perm-mode-chip.ts";

const host = window as unknown as Record<string, unknown>;
const cleanup: (() => void)[] = [];

const advertise = (methods: string[]) => rememberGatewayMethods({ hello: { features: { methods } } });

function open(answers: Record<string, unknown>, mode = "project") {
  document.documentElement.dataset.laolaoMode = mode;
  document.body.innerHTML =
    '<div class="chat-main"><div class="agent-chat__composer-controls"></div></div>';
  const gwRequest = vi.fn(async (method: string, params: Record<string, unknown>) =>
    method === "pinkie.perm.set"
      ? { sessionKey: params["sessionKey"], mode: params["mode"] }
      : answers[method],
  );
  host["__laolaoSidebar"] = { gwRequest };
  cleanup.push(installPermModeChip().dispose);
  return gwRequest;
}
const chip = () => document.querySelector<HTMLButtonElement>(".pk-perm-mode__chip");
const items = () => [...document.querySelectorAll<HTMLButtonElement>('[role^="menuitem"]')];
const sent = (gwRequest: ReturnType<typeof open>, name: string) =>
  gwRequest.mock.calls.filter(([method]) => method === name).map(([, params]) => params);
const supported = (mode: string) => ({ "pinkie.perm.get": { supported: true, mode } });

beforeEach(() => {
  history.replaceState({}, "", "?session=agent%3Aproject%3Amain");
  advertise(["pinkie.perm.get", "pinkie.perm.set"]);
});
afterEach(() => {
  cleanup.splice(0).forEach((dispose) => dispose());
  delete host["__laolaoSidebar"];
  delete document.documentElement.dataset.laolaoMode;
  document.body.innerHTML = "";
});

describe("permission level chip", () => {
  it("shows the session's level and changes it only when one is picked", async () => {
    const gwRequest = open(supported("auto"));
    await vi.waitFor(() => expect(chip()?.textContent).toBe("自动"));
    chip()!.click();
    expect(items().map((item) => item.getAttribute("aria-checked"))).toEqual([
      "true",
      "false",
      "false",
    ]);
    expect(sent(gwRequest, "pinkie.perm.set")).toEqual([]);
    items()[1]!.click();
    await vi.waitFor(() => expect(chip()?.textContent).toBe("改前问"));
    expect(sent(gwRequest, "pinkie.perm.set")).toEqual([
      { sessionKey: "agent:project:main", mode: "ask" },
    ]);
    expect(document.querySelector('[role="menu"]')).toBeNull();
  });

  it("can turn an approved plan into work", async () => {
    const gwRequest = open(supported("plan"));
    await vi.waitFor(() => expect(chip()?.textContent).toBe("先出方案"));
    chip()!.click();
    document.querySelector<HTMLButtonElement>(".pk-perm-mode__go")!.click();
    await vi.waitFor(() => expect(sent(gwRequest, "chat.send")).toHaveLength(1));
    expect(sent(gwRequest, "pinkie.perm.set")).toEqual([
      { sessionKey: "agent:project:main", mode: "auto" },
    ]);
    expect(sent(gwRequest, "chat.send")[0]).toMatchObject({ message: "照这个方案做。" });
  });

  it("does not send a plan when the gateway did not confirm this session", async () => {
    const gwRequest = open(supported("plan"));
    await vi.waitFor(() => expect(chip()?.textContent).toBe("先出方案"));
    gwRequest.mockResolvedValueOnce({ sessionKey: "agent:project:other", mode: "auto" });
    chip()!.click();
    document.querySelector<HTMLButtonElement>(".pk-perm-mode__go")!.click();
    await vi.waitFor(() => expect(document.querySelector('[role="alert"]')).not.toBeNull());
    expect(sent(gwRequest, "chat.send")).toEqual([]);
  });

  it("draws nothing outside its modes or without a backend", async () => {
    const chat = open(supported("auto"), "chat");
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(chip()).toBeNull();
    expect(chat.mock.calls).toEqual([]);
    cleanup.splice(0).forEach((dispose) => dispose());
    cleanup.splice(0).forEach((dispose) => dispose());
    advertise([]);
    const old = open(supported("auto"));
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(chip()).toBeNull();
    expect(old.mock.calls).toEqual([]);
  });
});
