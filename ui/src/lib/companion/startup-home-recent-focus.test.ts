import { afterEach, describe, expect, it, vi } from "vitest";
import {
  createStartupHomeController,
  type StartupHomeController,
} from "./startup-home-controller.ts";

type Row = { key: string; label: string; updatedAt: number };
type Reply = { sessions: Row[] };

let controller: StartupHomeController | null = null;

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason: Error) => void;
  const promise = new Promise<T>((yes, no) => {
    resolve = yes;
    reject = no;
  });
  return { promise, resolve, reject };
}

const listSelector = ".laolao-startup-home__recent";
const buttonSelector = ".laolao-startup-home__item";
const list = () => document.querySelector<HTMLElement>(listSelector)!;
const buttons = () => Array.from(document.querySelectorAll<HTMLButtonElement>(buttonSelector));

async function fixture(mode = "project") {
  document.documentElement.setAttribute("data-laolao-mode", mode);
  document.body.innerHTML =
    '<button id="before">Before</button><main class="chat-main"></main><button id="after">After</button>';
  const key = (name: string) => `agent:${mode}:dashboard:${name}`;
  const blank = key("blank");
  let href = `http://localhost/chat?session=${blank}`;
  const rows = [
    { key: key("one"), label: "Alpha", updatedAt: 300 },
    { key: key("two"), label: "Beta", updatedAt: 200 },
  ];
  const draft = deferred<Reply>();
  const reads: Array<ReturnType<typeof deferred<Reply>>> = [];
  const createSession = vi.fn(async () => null);
  const navigateSession = vi.fn();
  controller = createStartupHomeController({
    sessionStorage: null,
    localStorage: null,
    getHref: () => href,
    getNavigationType: () => "navigate",
    gwRequest: async (method, params = {}) => {
      if (method === "pinkie.metre.today") {
        return {};
      }
      if (method === "chat.history" && params.sessionKey === blank) {
        return { messages: [] };
      }
      if (method === "sessions.list" && params.includeLastMessage) {
        return draft.promise;
      }
      if (method === "sessions.list" && params.includeDerivedTitles) {
        if (params.agentId !== mode) {
          return { sessions: [{ key: "agent:thinking:other", label: "Alpha", updatedAt: 300 }] };
        }
        const read = deferred<Reply>();
        reads.push(read);
        if (reads.length === 1) {
          read.resolve({ sessions: rows });
        }
        return read.promise;
      }
      throw new Error(`Unexpected fixture request: ${method}`);
    },
    createSession,
    navigateSession,
  });
  controller.start();
  await vi.waitFor(() => expect(buttons()).toHaveLength(2));
  buttons()[0].focus();
  expect(document.activeElement).toBe(buttons()[0]);

  async function pending() {
    draft.resolve({ sessions: [{ key: blank, label: "新会话", updatedAt: 400 }] });
    await vi.waitFor(() => {
      expect(reads).toHaveLength(2);
      expect(buttons()).toHaveLength(0);
    });
    expect(createSession).not.toHaveBeenCalled();
    expect(navigateSession).not.toHaveBeenCalled();
  }
  async function settle(resultRows = rows) {
    reads.at(-1)!.resolve({ sessions: resultRows });
    await vi.waitFor(() => expect(buttons()).toHaveLength(resultRows.length));
    await new Promise<void>((resolve) => {
      requestAnimationFrame(() => requestAnimationFrame(() => resolve()));
    });
  }
  async function refresh() {
    const before = reads.length;
    controller!.refreshRecent();
    await vi.waitFor(() => {
      expect(reads).toHaveLength(before + 1);
      expect(buttons()).toHaveLength(0);
    });
  }
  return {
    pending,
    settle,
    refresh,
    reads,
    rows,
    routeChange: () => {
      href = `http://localhost/chat?session=${key("different")}`;
    },
  };
}

afterEach(() => {
  controller?.destroy();
  controller = null;
  document.body.replaceChildren();
  document.documentElement.removeAttribute("data-laolao-mode");
});

describe("startup-home recent focus handoff", () => {
  it("parks focus while draft refresh removes stale buttons, and restores by exact key", async () => {
    const h = await fixture();
    const stale = buttons()[0];
    await h.pending();
    expect(stale.isConnected).toBe(false);
    expect(document.activeElement).toBe(list());
    expect(list().getAttribute("tabindex")).toBe("-1");
    await h.settle();
    expect(document.activeElement).toBe(buttons()[0]);
    expect(list().hasAttribute("tabindex")).toBe(false);
  });

  it("does not refocus after external focus or Escape/Tab cancellation", async () => {
    const h = await fixture();
    await h.pending();
    expect(document.activeElement).toBe(list());
    const escape = new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true });
    expect(list().dispatchEvent(escape)).toBe(true);
    await h.settle();
    expect(document.activeElement).toBe(list());
    await h.refresh();
    document.querySelector<HTMLButtonElement>("#before")!.focus();
    await h.settle();
    expect(document.activeElement?.id).toBe("before");
    expect(list().hasAttribute("tabindex")).toBe(false);
  });

  it("does not transfer focus to a duplicate title with a different key", async () => {
    const h = await fixture();
    await h.pending();
    await h.settle([{ ...h.rows[0], key: "agent:project:dashboard:other" }, h.rows[1]]);
    expect(document.activeElement).toBe(list());
  });

  it("does not transfer a claim across routes or modes", async () => {
    const h = await fixture();
    await h.pending();
    h.routeChange();
    await h.settle();
    expect(document.activeElement).toBe(list());
    buttons()[0].focus();
    await h.refresh();
    document.documentElement.setAttribute("data-laolao-mode", "thinking");
    window.dispatchEvent(new Event("laolao:modechange"));
    await vi.waitFor(() => expect(buttons()).toHaveLength(1));
    expect(document.activeElement).toBe(list());
  });

  it("authoritative empty and rejected reads revoke claims without stealing focus later", async () => {
    const h = await fixture();
    await h.pending();
    h.reads.at(-1)!.reject(new Error("fixture failure"));
    await new Promise<void>((resolve) => {
      requestAnimationFrame(() => requestAnimationFrame(() => resolve()));
    });
    expect(h.reads).toHaveLength(2);
    expect(document.activeElement).toBe(list());
    await h.refresh();
    await h.settle();
    expect(document.activeElement).toBe(list());
    buttons()[0].focus();
    await h.refresh();
    await h.settle([]);
    expect(document.activeElement).toBe(list());
    await h.refresh();
    await h.settle();
    expect(document.activeElement).toBe(list());
  });

  it("preserves initial Metre focus before clearing rows without a focus handoff", async () => {
    const h = await fixture("metre");
    const initial = buttons()[0];
    controller!.mount();
    expect(buttons()[0]).toBe(initial);
    expect(document.activeElement).toBe(initial);
    expect(initial.title).toBe("Alpha");
    await h.pending();
    expect(document.activeElement).not.toBe(list());
    await h.settle();
    expect(document.activeElement).not.toBe(buttons()[0]);
    expect(list().hasAttribute("tabindex")).toBe(false);
  });
});
