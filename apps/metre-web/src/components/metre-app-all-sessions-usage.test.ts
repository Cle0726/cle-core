/* @vitest-environment jsdom */
import { afterEach, expect, it, vi } from "vitest";
import "./metre-app.js";

const key = "agent:main:example";
const payload = {
  sessions: [
    { key: "other", usage: { input: 999, output: 999, totalTokens: 1998 } },
    { key, usage: { input: 11, output: 22, cacheRead: 4, totalTokens: 37, totalCost: 0.12 } },
  ],
};

afterEach(() => document.body.replaceChildren());

async function mount(read: () => Promise<unknown>, onExpandAllSessionsUsage?: (key: string) => void) {
  const app = document.createElement("metre-app");
  const request = vi.fn(async (method: string, params: Readonly<Record<string, unknown>>) =>
    method === "sessions.usage" && params.key ? read() : {});
  app.model = {
    ...app.model, rpc: { request }, sessions: [{ key }], selectedKey: key,
    connection: "connected", onExpandAllSessionsUsage,
  };
  document.body.append(app);
  await app.updateComplete;
  app.shadowRoot!.querySelector<HTMLButtonElement>(".sidebar-footer-all-sessions")!.click();
  await app.updateComplete;
  const board = app.shadowRoot!.querySelector("metre-all-sessions-board")!;
  await board.updateComplete;
  const toggle = () => board.shadowRoot!.querySelector<HTMLButtonElement>(".usage-toggle")!.click();
  const text = () => board.shadowRoot!.querySelector(".usage-panel")?.textContent;
  return { app, request, toggle, text };
}

it("loads only the expanded key once while pending and renders gateway usage including cache tokens", async () => {
  let finish!: (data: unknown) => void;
  const read = vi.fn(() => new Promise<unknown>((resolve) => { finish = resolve; }));
  const { toggle, text, request } = await mount(read);
  expect(read).not.toHaveBeenCalled();
  toggle();
  toggle();
  toggle();
  expect(request).toHaveBeenCalledWith("sessions.usage", { key });
  expect(read).toHaveBeenCalledOnce();
  await vi.waitFor(() => expect(text()).toContain("正在读取"));
  finish(payload);
  await vi.waitFor(() => expect(text()).toContain("输入 11"));
  expect(text()).toContain("输出 22");
  expect(text()).toContain("合计 37");
  expect(text()).toContain("0.12");
  toggle();
  toggle();
  expect(read).toHaveBeenCalledOnce();
});

it("shows a safe error and retries on reopen without inventing totals from other sessions", async () => {
  const read = vi.fn(async () => ({ sessions: [payload.sessions[0]] })).mockRejectedValueOnce(new Error("private"));
  const { toggle, text } = await mount(read);
  toggle();
  await vi.waitFor(() => expect(text()).toContain("失败"));
  expect(text()).not.toContain("private");
  toggle();
  toggle();
  await vi.waitFor(() => expect(text()).toContain("暂无用量数据"));
  expect(read).toHaveBeenCalledTimes(2);
});

it.each(["lock", "replace", "disconnect"])("discards a pending row response after %s", async (change) => {
  let finish!: (data: unknown) => void;
  const { app, toggle, text } = await mount(() => new Promise((resolve) => { finish = resolve; }));
  toggle();
  await vi.waitFor(() => expect(text()).toContain("正在读取"));
  const original = app.model;
  if (change === "lock") {
    app.model = { ...original, locked: true };
  } else if (change === "disconnect") {
    app.model = { ...original, connection: "reconnecting" };
  } else {
    app.model = { ...original, rpc: { request: async () => ({}) } };
  }
  await app.updateComplete;
  app.model = original;
  await app.updateComplete;
  finish(payload);
  await new Promise((resolve) => { setTimeout(resolve, 0); });
  expect(text()).not.toContain("输入 11");
});

it("does not display incomplete token counts as zero", async () => {
  const { toggle, text } = await mount(async () => ({ sessions: [{ key, usage: { input: 25 } }] }));
  toggle();
  await vi.waitFor(() => expect(text()).toContain("失败"));
  expect(text()).not.toContain("输出 0");
});

it("leaves explicitly hosted usage reads to the caller", async () => {
  const read = vi.fn(async () => payload);
  const expand = vi.fn();
  const { toggle } = await mount(read, expand);
  toggle();
  expect(expand).toHaveBeenCalledWith(key);
  expect(read).not.toHaveBeenCalled();
});
