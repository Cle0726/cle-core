/* @vitest-environment jsdom */
import { afterEach, expect, it, vi } from "vitest";
import { mountSettingsUserCards } from "./settings-user-cards.ts";

let dispose: (() => void) | undefined;
afterEach(() => {
  dispose?.();
  dispose = undefined;
  document.body.replaceChildren();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

const ready = { available: true, agentId: "project", projectRoot: "/tmp/fixture-project" };
const account = {
  accountId: "fixture-account",
  enabled: true,
  configured: true,
  routeReady: true,
  connected: true,
  paired: true,
};
const button = (root: HTMLElement, text: string) => {
  const node = [...root.querySelectorAll("button")].find((b) => b.textContent === text);
  if (!node) {
    throw new Error(`Missing button: ${text}`);
  }
  return node;
};
const mount = (request: (method: string, params: Record<string, unknown>) => Promise<unknown>) => {
  const root = document.createElement("div");
  document.body.append(root);
  dispose = mountSettingsUserCards(root, request);
  window.dispatchEvent(new Event("load"));
  return root;
};

it("shows the QQ pairing guide, binds accounts, and disconnects only the selected account", async () => {
  const request = vi.fn(async (method: string) => {
    if (method === "pinkie.qq.status") {
      return { ...ready, accounts: [{ ...account, paired: false, needsPairing: true }] };
    }
    if (method === "pinkie.qq.login.start") {
      return { ...ready, job: { id: "fixture-job", state: "pairing" } };
    }
    if (method === "pinkie.qq.login.verify") {
      return { ...ready, accounts: [account] };
    }
    if (method === "pinkie.qq.disconnect") {
      return { ...ready, accounts: [] };
    }
    return {};
  });
  const root = mount(request);
  await vi.waitFor(() => expect(button(root, "连接QQ").disabled).toBe(false));
  const qq = root.querySelector<HTMLElement>('[data-messaging-channel="qq"]')!;
  expect(qq.textContent).toContain("QQ等待配对 · 项目模式");
  expect(qq.textContent).toContain("当前连接的项目：/tmp/fixture-project");
  button(qq, "连接QQ").click();
  await vi.waitFor(() => expect(qq.textContent).toContain("先给 QQ 机器人发一条私信"));
  const code = qq.querySelector<HTMLInputElement>('[aria-label="QQ 配对码"]')!;
  expect(code.autocomplete).toBe("one-time-code");
  code.value = "fixture-pair";
  button(qq, "确认配对").click();
  await vi.waitFor(() => expect(qq.textContent).toContain("QQ已连接 · 项目模式"));
  expect(code.value).toBe("");
  expect(request).toHaveBeenCalledWith("pinkie.qq.login.verify", {
    id: "fixture-job",
    code: "fixture-pair",
    projectRoot: ready.projectRoot,
  });
  button(qq, "断开QQ").click();
  await vi.waitFor(() =>
    expect(qq.querySelectorAll(".pinkie-user-settings__messaging-account")).toHaveLength(0),
  );
  expect(request).toHaveBeenCalledWith("pinkie.qq.disconnect", { accountId: "fixture-account" });
  expect(request.mock.calls.some(([method]) => method === "config.apply")).toBe(false);
});

it("admits only the official QQ HTTPS QR host and clears old links at finishing", async () => {
  let read = 0;
  const request = vi.fn(async (method: string) => {
    if (method === "pinkie.qq.status") {
      const qrUrl = [
        "https://q.qq.com.bad.invalid/",
        "https://q.qq.com:444/",
        "https://q.qq.com/fixture",
        "https://q.qq.com/fixture",
      ][read];
      return {
        ...ready,
        job: { id: "fixture-job", state: read++ === 3 ? "finishing" : "waiting", qrUrl },
      };
    }
    return {};
  });
  vi.useFakeTimers();
  const root = mount(request);
  await vi.advanceTimersByTimeAsync(100);
  const qq = root.querySelector<HTMLElement>('[data-messaging-channel="qq"]')!;
  const link = qq.querySelector<HTMLAnchorElement>("a")!;
  expect(link.hidden).toBe(true);
  expect(link.hasAttribute("href")).toBe(false);
  await vi.advanceTimersByTimeAsync(2500);
  expect(link.hidden).toBe(true);
  expect(link.hasAttribute("href")).toBe(false);
  await vi.advanceTimersByTimeAsync(2500);
  expect(link.hidden).toBe(false);
  expect(link.href).toBe("https://q.qq.com/fixture");
  expect(link.rel).toBe("noopener noreferrer");
  await vi.advanceTimersByTimeAsync(2500);
  expect(link.hidden).toBe(true);
  expect(link.hasAttribute("href")).toBe(false);
  expect(button(qq, "取消连接").disabled).toBe(true);
});

it("submits QQ manual credentials only after project validation, once, and clears secret/error text", async () => {
  let rejectManual!: (reason: unknown) => void;
  const request = vi.fn(async (method: string) => {
    if (method === "pinkie.qq.status") {
      return ready;
    }
    if (method === "pinkie.qq.login.manual") {
      return new Promise((_resolve, reject) => {
        rejectManual = reject;
      });
    }
    return {};
  });
  const root = mount(request);
  await vi.waitFor(() => expect(button(root, "连接QQ").disabled).toBe(false));
  const qq = root.querySelector<HTMLElement>('[data-messaging-channel="qq"]')!;
  const form = qq.querySelector<HTMLFormElement>(".pinkie-user-settings__messaging-form")!;
  const id = form.querySelector<HTMLInputElement>('[aria-label="App ID"]')!;
  const secret = form.querySelector<HTMLInputElement>('[aria-label="App Secret"]')!;
  const project = qq.querySelector<HTMLInputElement>('[aria-label="QQ 绑定的项目"]')!;
  project.value = "relative";
  id.value = "fixture-app";
  secret.value = "fixture-secret";
  form.dispatchEvent(new Event("submit", { cancelable: true }));
  expect(secret.value).toBe("");
  expect(request.mock.calls.filter(([method]) => method === "pinkie.qq.login.manual")).toHaveLength(
    0,
  );
  project.value = ready.projectRoot;
  id.value = "fixture-app";
  secret.value = "fixture-secret";
  form.dispatchEvent(new Event("submit", { cancelable: true }));
  expect(request).toHaveBeenCalledWith("pinkie.qq.login.manual", {
    projectRoot: ready.projectRoot,
    appId: "fixture-app",
    appSecret: "fixture-secret",
  });
  expect(secret.value).toBe("");
  form.dispatchEvent(new Event("submit", { cancelable: true }));
  expect(request.mock.calls.filter(([method]) => method === "pinkie.qq.login.manual")).toHaveLength(
    1,
  );
  rejectManual(new Error("fixture-secret"));
  await vi.waitFor(() => expect(qq.textContent).toContain("连接未完成"));
  expect(qq.textContent).not.toContain("fixture-secret");
});

it("ignores stale status after disconnect and never treats an unbound or unpaired account as connected", async () => {
  vi.useFakeTimers();
  let read = 0;
  let finishOld!: (data: unknown) => void;
  const request = vi.fn(async (method: string) => {
    if (method === "pinkie.qq.status") {
      if (read++ === 0) {
        return { ...ready, projectRoot: "relative", accounts: [account] };
      }
      return new Promise((resolve) => {
        finishOld = resolve;
      });
    }
    if (method === "pinkie.qq.disconnect") {
      return { ...ready, accounts: [] };
    }
    return {};
  });
  const root = mount(request);
  await vi.advanceTimersByTimeAsync(100);
  const qq = root.querySelector<HTMLElement>('[data-messaging-channel="qq"]')!;
  expect(qq.textContent).toContain("QQ已保存，尚未接通项目模式");
  expect(qq.textContent).not.toContain("QQ已连接 · 项目模式");
  expect(qq.querySelector<HTMLElement>(".pinkie-user-settings__messaging-bound")?.hidden).toBe(
    true,
  );
  await vi.advanceTimersByTimeAsync(2500);
  button(qq, "断开QQ").click();
  await vi.advanceTimersByTimeAsync(0);
  expect(qq.querySelectorAll(".pinkie-user-settings__messaging-account")).toHaveLength(0);
  finishOld({ ...ready, accounts: [account] });
  await vi.advanceTimersByTimeAsync(0);
  expect(qq.querySelectorAll(".pinkie-user-settings__messaging-account")).toHaveLength(0);
  expect(request).toHaveBeenCalledWith("pinkie.qq.disconnect", { accountId: account.accountId });
});

it("stops polling unsupported optional QQ service without enabling an actionable control", async () => {
  vi.useFakeTimers();
  const request = vi.fn(async (method: string) => {
    if (method === "pinkie.qq.status") {
      throw new Error("unknown method: pinkie.qq.status");
    }
    return {};
  });
  const root = mount(request);
  await vi.advanceTimersByTimeAsync(7500);
  const qq = root.querySelector<HTMLElement>('[data-messaging-channel="qq"]')!;
  expect(qq.hidden).toBe(true);
  expect(button(qq, "连接QQ").disabled).toBe(true);
  expect(request.mock.calls.filter(([method]) => method === "pinkie.qq.status")).toHaveLength(1);
});

it("never echoes a credential-bearing status response and ignores responses after dispose", async () => {
  vi.useFakeTimers();
  let finishAfterDispose!: (data: unknown) => void;
  let read = 0;
  const request = vi.fn(async (method: string) => {
    if (method === "pinkie.qq.status") {
      if (read++ === 0) {
        return ready;
      }
      return new Promise((resolve) => {
        finishAfterDispose = resolve;
      });
    }
    if (method === "pinkie.qq.login.manual") {
      return {
        ...ready,
        job: { id: "fixture-job", state: "error", message: "fixture-secret raw provider failure" },
      };
    }
    return {};
  });
  const root = mount(request);
  await vi.advanceTimersByTimeAsync(100);
  const qq = root.querySelector<HTMLElement>('[data-messaging-channel="qq"]')!;
  const form = qq.querySelector<HTMLFormElement>(".pinkie-user-settings__messaging-form")!;
  const id = form.querySelector<HTMLInputElement>('[aria-label="App ID"]')!;
  const secret = form.querySelector<HTMLInputElement>('[aria-label="App Secret"]')!;
  id.value = "fixture-app";
  secret.value = "fixture-secret";
  form.dispatchEvent(new Event("submit", { cancelable: true }));
  await vi.advanceTimersByTimeAsync(0);
  expect(qq.textContent).toContain("连接未完成");
  expect(qq.textContent).not.toContain("fixture-secret");
  expect(qq.textContent).not.toContain("raw provider failure");
  expect(secret.value).toBe("");
  await vi.advanceTimersByTimeAsync(2500);
  dispose?.();
  dispose = undefined;
  finishAfterDispose({ ...ready, accounts: [account] });
  await vi.advanceTimersByTimeAsync(10000);
  expect(root.childElementCount).toBe(0);
  expect(qq.querySelectorAll(".pinkie-user-settings__messaging-account")).toHaveLength(0);
  expect(request.mock.calls.filter(([method]) => method === "pinkie.qq.status")).toHaveLength(2);
});
