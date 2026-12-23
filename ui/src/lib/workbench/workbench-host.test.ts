import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { install } from "../../boot/562-workbench-shell.ts";

type Api = {
  show(): Promise<boolean>;
  state: { visible: boolean; key: string; root: string; active: string; tabs: { path: string }[] };
  open(path: string): Promise<void>;
  openPage(
    id: string,
    title: string,
    icon: string,
    render: (el: HTMLElement) => void,
  ): Promise<void>;
  refreshPage(id: string): void;
  rel(path: string): string;
  editor: unknown;
  tabActions: Map<string, unknown>;
};
const host = window as unknown as Record<string, unknown>;
const owner = () => host["__pinkieWorkbench"] as Api;
let dispose: ReturnType<typeof install>;
let calls: string[];
const scroll = Object.getOwnPropertyDescriptor(HTMLElement.prototype, "scrollIntoView");
beforeEach(() => {
  Object.defineProperty(HTMLElement.prototype, "scrollIntoView", {
    configurable: true,
    value: vi.fn(),
  });
  localStorage.clear();
  document.documentElement.dataset.laolaoMode = "project";
  document.body.innerHTML =
    '<main class="content content--chat"><div class="chat-workspace-rail"></div></main>';
  history.replaceState(null, "", "/chat?session=agent:project:fixture");
  vi.stubGlobal("CSS", {
    escape: (text: string) => text.replace(/[^a-zA-Z0-9_-]/g, (chr) => "\\" + chr),
  });
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => ({ json: async () => ({}) })),
  );
  calls = [];
  host["__laolaoSidebar"] = {
    async gwRequest(method: string) {
      calls.push(method);
      if (method === "pinkie.fs.status") {
        return { root: "/synthetic", agentId: "project", name: "Synthetic" };
      }
      if (method === "pinkie.fs.list") {
        return { entries: [] };
      }
      if (method === "pinkie.fs.find") {
        return { files: [] };
      }
      if (method === "pinkie.fs.git") {
        return { repo: false, changes: [] };
      }
      if (method === "pinkie.fs.read") {
        return { kind: "binary" };
      }
      if (method === "pinkie.ext.list") {
        return { items: [] };
      }
      return {};
    },
  };
});
afterEach(() => {
  dispose?.();
  dispose = undefined;
  delete host["__laolaoSidebar"];
  delete host["__pinkieWorkbench"];
  delete document.documentElement.dataset.laolaoMode;
  history.replaceState(null, "", "/");
  vi.unstubAllGlobals();
  if (scroll) {
    Object.defineProperty(HTMLElement.prototype, "scrollIntoView", scroll);
  } else {
    Reflect.deleteProperty(HTMLElement.prototype, "scrollIntoView");
  }
  document.body.replaceChildren();
});

describe("boot 562 native workbench mount", () => {
  it("yields to an already mounted legacy host without adding a shell or listeners", () => {
    const existing = Object.freeze({ state: {}, open: vi.fn() });
    host["__pinkieWorkbench"] = existing;
    expect(install()).toBeUndefined();
    expect(owner()).toBe(existing);
    expect(document.querySelector(".pk-wb")).toBeNull();
    expect(calls).toEqual([]);
  });
  it("publishes exactly one application, starts closed, and leaves Monaco unloaded", () => {
    dispose = install();
    expect(install()).toBeUndefined();
    expect(document.querySelectorAll('.pk-wb[role="application"]')).toHaveLength(1);
    expect(document.querySelector<HTMLElement>(".pk-wb")?.hidden).toBe(true);
    expect(owner().editor).toBeNull();
    expect(owner().tabActions).toBeInstanceOf(Map);
    expect(document.querySelector('script[src*="monaco"]')).toBeNull();
    expect(calls).toEqual([]);
  });
  it("opens a synthetic project via the actual opener and uses the original file/page entry points", async () => {
    dispose = install();
    document.querySelector<HTMLButtonElement>(".pk-wb-reopen")!.click();
    await vi.waitFor(() => expect(owner().state.root).toBe("/synthetic"));
    expect(owner().state.visible).toBe(true);
    expect(owner().rel("/synthetic/a.bin")).toBe("a.bin");
    await owner().open("a.bin");
    expect(calls).toContain("pinkie.fs.read");
    expect(owner().state.active).toBe("a.bin");
    expect(document.querySelector(".pk-wb-preview")?.textContent).toContain("二进制");
    const paint = vi.fn((el: HTMLElement) => {
      el.textContent = "example";
    });
    await owner().openPage("sample", "Synthetic", "files", paint);
    expect(owner().state.active).toBe("page:sample");
    expect(document.querySelector(".pk-wb-preview")?.textContent).toBe("example");
    owner().refreshPage("sample");
    expect(paint).toHaveBeenCalledTimes(2);
  });
  it("settles an in-flight show and discards its late session result after disposal", async () => {
    let resolveStatus!: (value: object) => void;
    host["__laolaoSidebar"] = {
      gwRequest: () =>
        new Promise((resolve) => {
          resolveStatus = resolve;
        }),
    };
    dispose = install();
    const previous = owner();
    const showing = previous.show();
    dispose!();
    resolveStatus({ root: "/late", agentId: "project" });
    await expect(showing).resolves.toBe(false);
    expect(previous.state.root).toBe("");
    expect(document.querySelector(".pk-wb")).toBeNull();
  });
  it("disposes resources and permits a clean native reinstall without overwriting a replacement owner", () => {
    dispose = install();
    const first = owner();
    dispose!();
    expect(host["__pinkieWorkbench"]).toBeUndefined();
    expect(document.querySelector(".pk-wb, .pk-wb-reopen, .pk-workspace-header")).toBeNull();
    window.dispatchEvent(new Event("resize"));
    expect(document.querySelector(".pk-wb")).toBeNull();
    dispose = install();
    expect(owner()).not.toBe(first);
    const replacement = Object.freeze({ legacy: true });
    host["__pinkieWorkbench"] = replacement;
    dispose!();
    expect(host["__pinkieWorkbench"]).toBe(replacement);
  });
});
