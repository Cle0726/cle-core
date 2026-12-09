/* @vitest-environment jsdom */
import { describe, expect, it, vi } from "vitest";
import { createSafetyLivePort } from "./safety-live-port.js";
import { setApprovalLevel } from "../components/permissions/perm-policy.js";
import "../components/permissions/metre-perm-chips.js";

describe("live safety port", () => {
  it("sends the snapshot hash and retains unrelated configuration", async () => {
    const request = vi.fn(async (method: string, params?: Readonly<Record<string, unknown>>) => {
      if (method === "exec.approvals.set") {
        return { exists: true, hash: "next", file: params?.file };
      }
      return { exists: true, hash: "original", file: { version: 1, agents: { other: { ask: "always" } } } };
    });
    const safety = createSafetyLivePort({ rpc: { request }, getConnectionState: () => "connected" }, () => false);
    await expect(setApprovalLevel(safety.execApprovalsGateway, "ask")).resolves.toBe("ask");
    expect(request).toHaveBeenCalledWith("exec.approvals.set", {
      baseHash: "original",
      file: { version: 1, agents: { other: { ask: "always" }, metre: { security: "allowlist", ask: "on-miss" } } },
    });
  });

  it("blocks locked or disconnected writes before the RPC", async () => {
    const request = vi.fn(async (_method: string, _params?: unknown) => ({ exists: true, hash: "hash", file: { version: 1 } }));
    let locked = true;
    let connected = true;
    const safety = createSafetyLivePort({ rpc: { request }, getConnectionState: () => connected ? "connected" : "disconnected" }, () => locked);
    await expect(setApprovalLevel(safety.execApprovalsGateway, "off")).rejects.toThrow("锁定");
    locked = false;
    connected = false;
    await expect(setApprovalLevel(safety.execApprovalsGateway, "off")).rejects.toThrow();
    expect(request.mock.calls.every(([method]) => method !== "exec.approvals.set")).toBe(true);
  });

  it("refreshes the hash on a concurrent update", async () => {
    let reads = 0;
    const request = vi.fn(async (method: string, params?: Readonly<Record<string, unknown>>) => {
      if (method === "exec.approvals.get") {
        return { exists: true, hash: `hash-${++reads}`, file: { version: 1 } };
      }
      if (params?.baseHash === "hash-1") {
        throw new Error("exec approvals changed since last load");
      }
      return { exists: true, hash: "saved", file: params?.file };
    });
    const safety = createSafetyLivePort({ rpc: { request }, getConnectionState: () => "connected" }, () => false);
    await setApprovalLevel(safety.execApprovalsGateway, "ask");
    expect(request).toHaveBeenLastCalledWith("exec.approvals.set", expect.objectContaining({ baseHash: "hash-2" }));
  });

  it("updates the displayed level after a live write", async () => {
    let file = { version: 1, agents: { metre: { security: "full", ask: "off" } } };
    const request = vi.fn(async (method: string, params?: Readonly<Record<string, unknown>>) => {
      if (method === "exec.approvals.set") {
        file = params?.file as typeof file;
      }
      return { exists: true, hash: "hash", file };
    });
    const safety = createSafetyLivePort({ rpc: { request }, getConnectionState: () => "connected" }, () => false);
    const element = document.createElement("metre-perm-chips");
    element.gateway = safety.execApprovalsGateway;
    document.body.append(element);
    await vi.waitFor(() => expect(element.shadowRoot?.querySelector<HTMLButtonElement>(".pk-perm-chip")?.disabled).toBe(false));
    element.shadowRoot?.querySelector<HTMLButtonElement>(".pk-perm-chip")?.click();
    await element.updateComplete;
    const ask = [...element.shadowRoot!.querySelectorAll<HTMLButtonElement>("[role=menuitemradio]")].find((button) => button.textContent?.includes("问我"));
    ask?.click();
    await vi.waitFor(() => expect(element.shadowRoot?.querySelector(".pk-perm-chip")?.textContent).toContain("问我"));
    expect(request).toHaveBeenCalledWith("exec.approvals.set", expect.objectContaining({ baseHash: "hash" }));
    element.remove();
  });

  it("disables the chip when locked", async () => {
    const element = document.createElement("metre-perm-chips");
    element.disabled = true;
    document.body.append(element);
    await element.updateComplete;
    expect(element.shadowRoot?.querySelector<HTMLButtonElement>(".pk-perm-chip")?.disabled).toBe(true);
    element.remove();
  });
});
