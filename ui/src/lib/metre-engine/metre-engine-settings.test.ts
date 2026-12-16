// @vitest-environment jsdom
import { afterEach, expect, it, vi } from "vitest";
import { mountEngineSettings, type SettingsHost } from "./metre-engine-settings.ts";
import { createEngineStore } from "./metre-engine-store.ts";

afterEach(() => document.body.replaceChildren());

async function setup() {
  let resolve!: (value: unknown) => void;
  const pending = new Promise<unknown>((done) => {
    resolve = done;
  });
  const disable = vi.fn().mockReturnValueOnce(pending).mockResolvedValue({ enabled: false });
  const toast = vi.fn();
  const store = createEngineStore({
    rpc: async (method) => (method === "pinkie.engines.enable" ? disable() : { enabled: true }),
    toast,
    sessionKey: () => "session",
  });
  const host: SettingsHost = document.body.appendChild(document.createElement("div"));
  host.pinkieKit = { row: () => ({ control: host }) };
  mountEngineSettings(host, { doc: document, store, repaint: vi.fn() });
  const [on, off] = host.querySelectorAll("button");
  await vi.waitFor(() => expect(off.disabled).toBe(false));
  off.click();
  expect(disable).not.toHaveBeenCalled();
  off.click();
  return { resolve, disable, toast, host, on, off };
}

it("submits only one disable while waiting for confirmation from the service", async () => {
  const { resolve, disable, toast, on, off } = await setup();
  off.click();
  off.click();
  expect(disable).toHaveBeenCalledTimes(1);
  expect(on.disabled && off.disabled).toBe(true);
  resolve({ enabled: false });
  await vi.waitFor(() => expect(toast).toHaveBeenCalledWith("外部引擎已经关掉"));
  expect(on.disabled || off.disabled).toBe(false);
});

it.each([{ enabled: true }, null])(
  "never announces an unconfirmed shutdown (%j)",
  async (status) => {
    const { resolve, disable, toast, host, off } = await setup();
    resolve(status);
    await vi.waitFor(() => expect(host.querySelector("p")?.textContent).toMatch(/没能关掉|已关闭/));
    expect(toast).not.toHaveBeenCalled();
    expect(host.querySelector("p")?.textContent).toContain("没能关掉");
    off.click();
    expect(disable).toHaveBeenCalledTimes(1);
    off.click();
    await vi.waitFor(() => expect(disable).toHaveBeenCalledTimes(2));
  },
);

it("restores the controls and requires fresh confirmation after a rejected request", async () => {
  const { resolve, disable, toast, host, on, off } = await setup();
  resolve(Promise.reject(new Error("offline")));
  await vi.waitFor(() => expect(host.querySelector("p")?.textContent).toContain("offline"));
  expect(toast).not.toHaveBeenCalled();
  expect(on.disabled || off.disabled).toBe(false);
  off.click();
  expect(disable).toHaveBeenCalledTimes(1);
  off.click();
  await vi.waitFor(() => expect(toast).toHaveBeenCalledWith("外部引擎已经关掉"));
});
