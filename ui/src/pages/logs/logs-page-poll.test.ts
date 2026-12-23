/* @vitest-environment jsdom */
import { ContextProvider } from "@lit/context";
import type { LitElement } from "lit";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { applicationContext, type ApplicationContext } from "../../app/context.ts";
import "./logs-page.ts";

type Tail = { cursor: number; lines: string[] };
type TailParams = { cursor?: number };

function mount(request: (method: string, params: TailParams) => Promise<Tail>) {
  const host = document.createElement("div");
  const provider = new ContextProvider(host, { context: applicationContext });
  provider.setValue({
    basePath: "",
    gateway: { snapshot: { connected: true, client: { request } }, subscribe: () => () => {} },
  } as unknown as ApplicationContext);
  const page = document.createElement("openclaw-logs-page") as LitElement;
  host.append(page);
  document.body.append(host);
  return page;
}

function rows(page: LitElement) {
  return Array.from(page.querySelectorAll(".log-message"), (row) => row.textContent);
}

beforeEach(() => vi.useFakeTimers());
afterEach(() => {
  document.body.replaceChildren();
  vi.useRealTimers();
});

describe("Logs page polling", () => {
  it.each(["success", "error"])("ignores a late poll %s after Refresh", async (outcome) => {
    const oldPoll = Promise.withResolvers<Tail>();
    const request = vi
      .fn<(method: string, params: TailParams) => Promise<Tail>>()
      .mockResolvedValueOnce({ cursor: 100, lines: ["before"] })
      .mockReturnValueOnce(oldPoll.promise)
      .mockResolvedValueOnce({ cursor: 300, lines: ["fresh"] })
      .mockResolvedValue({ cursor: 400, lines: ["next"] });
    const page = mount(request);
    await vi.advanceTimersByTimeAsync(2000);
    expect(rows(page)).toEqual(["before"]);
    expect(request.mock.calls[1]?.[1].cursor).toBe(100);
    page.querySelector<HTMLButtonElement>(".logs-card button")!.click();
    await vi.advanceTimersByTimeAsync(0);
    expect(rows(page)).toEqual(["fresh"]);
    if (outcome === "success") {
      oldPoll.resolve({ cursor: 200, lines: ["stale"] });
    } else {
      oldPoll.reject(new Error("superseded poll"));
    }
    await vi.advanceTimersByTimeAsync(0);
    expect(rows(page)).toEqual(["fresh"]);
    expect(page.querySelector(".callout.danger")).toBeNull();
    await vi.advanceTimersByTimeAsync(2000);
    expect(request.mock.calls[3]?.[1].cursor).toBe(300);
    expect(rows(page)).toEqual(["fresh", "next"]);
  });

  it("does not fetch the same cursor again while its poll is pending", async () => {
    const slowPoll = Promise.withResolvers<Tail>();
    const request = vi
      .fn<(method: string, params: TailParams) => Promise<Tail>>()
      .mockResolvedValueOnce({ cursor: 100, lines: ["before"] })
      .mockReturnValueOnce(slowPoll.promise)
      .mockResolvedValue({ cursor: 300, lines: ["next"] });
    const page = mount(request);
    await vi.advanceTimersByTimeAsync(6000);
    expect(request).toHaveBeenCalledTimes(2);
    slowPoll.resolve({ cursor: 200, lines: ["slow"] });
    await vi.advanceTimersByTimeAsync(2000);
    expect(request.mock.calls[2]?.[1].cursor).toBe(200);
    expect(rows(page)).toEqual(["before", "slow", "next"]);
  });
});
