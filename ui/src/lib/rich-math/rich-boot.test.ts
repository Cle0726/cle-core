import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { installRich } from "./rich-boot.ts";

type Installed = NonNullable<ReturnType<typeof installRich>>;
type GlobalBag = Record<string, unknown>;

const here = dirname(fileURLToPath(import.meta.url));

const bag = (): GlobalBag => window as unknown as GlobalBag;

let installed: Installed | null = null;

function install(): Installed {
  const result = installRich();
  expect(result).not.toBeNull();
  if (result === null) {
    throw new Error("installRich returned null");
  }
  installed = result;
  return result;
}

function el<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  className = "",
  ...children: Node[]
): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  if (className !== "") {
    node.className = className;
  }
  for (const child of children) {
    node.append(child);
  }
  return node;
}

function codeBlock(lang: string, text: string): HTMLPreElement {
  const code = el("code", `language-${lang}`);
  code.textContent = text;
  return el("pre", "", code);
}

function mountThread(): HTMLDivElement {
  const inner = el("div", "chat-thread-inner");
  document.body.append(el("div", "chat-thread", inner));
  return inner;
}

function addGroup(
  inner: HTMLElement,
  role: "assistant" | "user",
  content: Node,
  streaming = false,
): HTMLDivElement {
  const text = el("div", "chat-text", content);
  const bubble = el("div", streaming ? "chat-bubble streaming" : "chat-bubble", text);
  const group = el("div", `chat-group ${role}`, bubble);
  inner.append(group);
  return group;
}

async function scanNow(api: Installed["publicApi"]): Promise<void> {
  api.scan();
  await Promise.resolve();
}

function buildTable(rows: ReadonlyArray<readonly [string, string]>): HTMLTableElement {
  const headRow = el("tr");
  for (const label of ["Count", "Name"]) {
    const th = el("th");
    th.textContent = label;
    headRow.append(th);
  }
  const body = el("tbody");
  for (const [count, name] of rows) {
    const tr = el("tr");
    for (const value of [count, name]) {
      const td = el("td");
      td.textContent = value;
      tr.append(td);
    }
    body.append(tr);
  }
  return el("table", "", el("thead", "", headRow), body);
}

function column(index: number): string[] {
  const table = document.querySelector(".chat-group.assistant .chat-text table");
  if (table === null) {
    return [];
  }
  return Array.from(table.querySelectorAll("tbody tr")).map(
    (row) => row.children[index]?.textContent?.trim() ?? "",
  );
}

function clickHeader(index: number): void {
  const headers = document.querySelectorAll(".chat-group.assistant .chat-text table thead th");
  const th = headers[index];
  expect(th).toBeInstanceOf(HTMLElement);
  if (!(th instanceof HTMLElement)) {
    return;
  }
  const target = th.querySelector("button") ?? th;
  target.click();
}

beforeEach(() => {
  document.body.innerHTML = "";
});

afterEach(() => {
  installed?.dispose();
  installed = null;
  document.body.innerHTML = "";
  const w = bag();
  delete w["__laolaoRich"];
  delete w["__laolaoRichApi"];
  delete w["Pinkie"];
});

describe("installRich", () => {
  it("returns null and preserves the existing API when another copy is already installed", () => {
    const w = bag();
    const sentinel = Object.freeze({ owner: "other" });
    w["__laolaoRich"] = true;
    w["__laolaoRichApi"] = sentinel;

    expect(installRich()).toBeNull();
    expect(w["__laolaoRich"]).toBe(true);
    expect(w["__laolaoRichApi"]).toBe(sentinel);
  });

  it("returns null on a second install while the first is active", () => {
    install();
    const api = bag()["__laolaoRichApi"];

    expect(installRich()).toBeNull();
    expect(bag()["__laolaoRichApi"]).toBe(api);
  });

  it("sets the flag and a frozen public API, and removes both on dispose", () => {
    const result = install();
    const w = bag();
    const api = w["__laolaoRichApi"];

    expect(w["__laolaoRich"]).toBe(true);
    expect(api).toBe(result.publicApi);
    expect(Object.isFrozen(api)).toBe(true);
    expect(Object.keys(result.publicApi).toSorted()).toEqual([
      "request",
      "scan",
      "send",
      "sessionFor",
    ]);
    expect(typeof result.publicApi.send).toBe("function");
    expect(typeof result.publicApi.scan).toBe("function");
    expect(typeof result.publicApi.request).toBe("function");
    expect(typeof result.publicApi.sessionFor).toBe("function");

    result.dispose();
    installed = null;

    expect("__laolaoRich" in w).toBe(false);
    expect("__laolaoRichApi" in w).toBe(false);
  });

  it("can be reinstalled after dispose", () => {
    install().dispose();
    installed = null;

    install();
    expect(bag()["__laolaoRich"]).toBe(true);
  });
});

describe("send: legacy result contract", () => {
  function mountPane(state: Record<string, unknown>): HTMLElement {
    const pane = document.createElement("openclaw-chat-pane");
    Object.assign(pane, { state });
    document.body.append(pane);
    return pane;
  }

  it.each([
    { chatRunId: "", chatSending: false, queued: false },
    { chatRunId: "running", chatSending: false, queued: true },
    { chatRunId: "", chatSending: true, queued: true },
  ])("returns session identity and pre-submit queue status ($queued)", async (run) => {
    const { publicApi } = install();
    const state = {
      sessionKey: "agent:main:thread",
      connected: true,
      ...run,
      handleSendChat: vi.fn(async () => {
        state.chatRunId = "new-run";
        state.chatSending = true;
      }),
    };
    const pane = mountPane(state);
    await expect(publicApi.send("test message", pane)).resolves.toEqual({
      queued: run.queued,
      sessionKey: "agent:main:thread",
    });
    expect(state.handleSendChat).toHaveBeenCalledExactlyOnceWith("test message", {
      restoreDraft: true,
    });
  });

  it("preserves fallback RPC receiver and returns nonqueued session identity", async () => {
    const { publicApi } = install();
    const pane = mountPane({ sessionKey: "agent:main:thread" });
    const previous = bag()["__laolaoSidebar"];
    const sidebar = {
      gwRequest: vi.fn(function (this: unknown) {
        expect(this).toBe(sidebar);
        return Promise.resolve({});
      }),
    };
    bag()["__laolaoSidebar"] = sidebar;
    try {
      await expect(publicApi.send("test message", pane)).resolves.toEqual({
        queued: false,
        sessionKey: "agent:main:thread",
      });
      expect(sidebar.gwRequest).toHaveBeenCalledExactlyOnceWith(
        "chat.send",
        {
          sessionKey: "agent:main:thread",
          message: "test message",
          deliver: false,
          idempotencyKey: expect.any(String),
        },
        15000,
      );
    } finally {
      if (previous === undefined) {
        delete bag()["__laolaoSidebar"];
      } else {
        bag()["__laolaoSidebar"] = previous;
      }
    }
  });

  it("does not report success when the selected session changes during submission", async () => {
    const { publicApi } = install();
    const state = {
      sessionKey: "agent:main:thread",
      connected: true,
      handleSendChat: vi.fn(async () => {
        state.sessionKey = "agent:main:other";
      }),
    };
    const pane = mountPane(state);
    await expect(publicApi.send("test message", pane)).rejects.toThrow("聊天已经切换");
  });

  it("does not report success when native submission fails", async () => {
    const { publicApi } = install();
    const state = {
      sessionKey: "agent:main:thread",
      connected: true,
      chatError: "",
      handleSendChat: vi.fn(async () => {
        state.chatError = "network unavailable";
      }),
    };
    const pane = mountPane(state);
    await expect(publicApi.send("test message", pane)).rejects.toThrow("network unavailable");
  });
});

describe("scan: ui blocks", () => {
  const metric = JSON.stringify({
    title: "Weekly revenue",
    text: "Summary for the last seven days",
    cards: [
      { tag: "Orders", title: "1234", text: "Completed orders" },
      { tag: "Refunds", title: "56", text: "Processed refunds" },
    ],
  });

  it("renders an assistant language-ui block as a .pk-rich--ui card", async () => {
    const { publicApi } = install();
    const inner = mountThread();
    const group = addGroup(inner, "assistant", codeBlock("ui", metric));

    await scanNow(publicApi);

    const card = group.querySelector(".pk-rich--ui");
    expect(card).not.toBeNull();
    const text = card?.textContent ?? "";
    expect(text).toContain("Weekly revenue");
    expect(text).toContain("1234");
    expect(text).toContain("56");
  });

  it("skips blocks inside a streaming bubble", async () => {
    const { publicApi } = install();
    const inner = mountThread();
    const group = addGroup(inner, "assistant", codeBlock("ui", metric), true);

    await scanNow(publicApi);

    expect(group.querySelector(".pk-rich--ui")).toBeNull();
    expect(group.querySelector(".chat-bubble.streaming pre > code.language-ui")).not.toBeNull();
  });

  it("ignores ui blocks in user groups", async () => {
    const { publicApi } = install();
    const inner = mountThread();
    const group = addGroup(inner, "user", codeBlock("ui", metric));

    await scanNow(publicApi);

    expect(group.querySelector(".pk-rich--ui")).toBeNull();
  });

  it("does not duplicate cards when scanned twice", async () => {
    const { publicApi } = install();
    const inner = mountThread();
    const group = addGroup(inner, "assistant", codeBlock("ui", metric));

    await scanNow(publicApi);
    const first = group.querySelectorAll(".pk-rich--ui").length;
    await scanNow(publicApi);

    expect(first).toBeGreaterThan(0);
    expect(group.querySelectorAll(".pk-rich--ui").length).toBe(first);
  });
});

describe("scan: followups", () => {
  it("renders language-followups as .pk-follow pills inside .chat-thread-inner", async () => {
    const { publicApi } = install();
    const inner = mountThread();
    addGroup(
      inner,
      "assistant",
      codeBlock("followups", JSON.stringify(["Show details", "Export CSV"])),
    );

    await scanNow(publicApi);

    const pills = inner.querySelectorAll(".pk-follow");
    expect(pills.length).toBeGreaterThan(0);
    const text = Array.from(pills)
      .map((pill) => pill.textContent ?? "")
      .join(" ");
    expect(text).toContain("Show details");
    expect(text).toContain("Export CSV");
  });

  it("keeps followups past a trailing compaction marker and clears them after a user reply", async () => {
    const { publicApi } = install();
    const inner = mountThread();
    addGroup(
      inner,
      "assistant",
      codeBlock("followups", JSON.stringify(["Show details", "Export CSV"])),
    );
    inner.append(el("div", "pinkie-chat-compaction"));

    await scanNow(publicApi);

    expect(inner.querySelectorAll(".pk-follow").length).toBeGreaterThan(0);

    const reply = el("p");
    reply.textContent = "Thanks";
    addGroup(inner, "user", reply);

    await scanNow(publicApi);

    expect(inner.querySelectorAll(".pk-follow")).toHaveLength(0);
  });
});

describe("scan: sortable tables", () => {
  const rows: ReadonlyArray<readonly [string, string]> = [
    ["10", "banana"],
    ["2", "apple"],
    ["33", "cherry"],
  ];

  it("marks assistant tables with data-pk-sort", async () => {
    const { publicApi } = install();
    const inner = mountThread();
    const group = addGroup(inner, "assistant", buildTable(rows));

    await scanNow(publicApi);

    expect(group.querySelector(".chat-text table")?.hasAttribute("data-pk-sort")).toBe(true);
  });

  it("sorts a numeric column numerically, not lexically", async () => {
    const { publicApi } = install();
    const inner = mountThread();
    addGroup(inner, "assistant", buildTable(rows));
    await scanNow(publicApi);

    clickHeader(0);
    const once = column(0);
    expect([
      ["2", "10", "33"],
      ["33", "10", "2"],
    ]).toContainEqual(once);

    clickHeader(0);
    expect(column(0)).toEqual(once.toReversed());
  });

  it("sorts a text column alphabetically", async () => {
    const { publicApi } = install();
    const inner = mountThread();
    addGroup(inner, "assistant", buildTable(rows));
    await scanNow(publicApi);

    clickHeader(1);
    expect([
      ["apple", "banana", "cherry"],
      ["cherry", "banana", "apple"],
    ]).toContainEqual(column(1));
  });
});

describe("app fullscreen height", () => {
  const richCss = readFileSync(resolve(here, "../../styles/chat/rich.css"), "utf8");
  let style: HTMLStyleElement | null = null;
  let hadSidebar = false;
  let prevSidebar: unknown;

  beforeEach(() => {
    const w = bag();
    hadSidebar = "__laolaoSidebar" in w;
    prevSidebar = w["__laolaoSidebar"];
    w["__laolaoSidebar"] = {
      gwRequest: async (method: string) =>
        method === "pinkie.rich.app.put"
          ? { id: "app-1", token: "tok-1", url: "about:blank?x=1" }
          : {},
    };
  });

  afterEach(() => {
    style?.remove();
    style = null;
    const w = bag();
    if (hadSidebar) {
      w["__laolaoSidebar"] = prevSidebar;
    } else {
      delete w["__laolaoSidebar"];
    }
    hadSidebar = false;
    prevSidebar = undefined;
  });

  it("fills the box in fullscreen and restores the last reported height on exit", async () => {
    const { publicApi } = install();
    const inner = mountThread();
    addGroup(inner, "assistant", codeBlock("app", "<title>Demo</title><p>hi</p>"));

    await scanNow(publicApi);

    const frame = await vi.waitFor(() => {
      const found = inner.querySelector<HTMLIFrameElement>(".pk-app__frame");
      if (found === null) {
        throw new Error("app frame not rendered yet");
      }
      return found;
    });

    style = document.createElement("style");
    style.textContent = richCss;
    document.head.append(style);

    const full = inner.querySelector<HTMLElement>("[data-pk-full]");
    expect(full).not.toBeNull();
    if (full === null) {
      throw new Error("fullscreen toggle not rendered");
    }
    let box: HTMLElement | null = frame.parentElement;
    while (box !== null && !box.contains(full)) {
      box = box.parentElement;
    }
    expect(box).not.toBeNull();
    if (box === null) {
      throw new Error("app box not found");
    }

    const sendSize = (height: number): void => {
      window.dispatchEvent(
        new MessageEvent("message", {
          data: { type: "pinkie-app-size", id: "app-1", token: "tok-1", height },
          source: frame.contentWindow,
        }),
      );
    };

    sendSize(360);
    expect(frame.style.height).toBe("360px");

    full.click();
    expect(box.classList.contains("is-full")).toBe(true);
    expect(frame.style.height).toBe("");
    expect(getComputedStyle(frame).height).toBe("100%");

    sendSize(480);
    expect(frame.style.height).toBe("");

    full.click();
    expect(box.classList.contains("is-full")).toBe(false);
    expect(frame.style.height).toBe("480px");
  });
});

describe("stylesheet invariants", () => {
  const richCss = readFileSync(resolve(here, "../../styles/chat/rich.css"), "utf8");
  const stylesCss = readFileSync(resolve(here, "../../styles.css"), "utf8");

  it("styles.css imports ./styles/chat/rich.css", () => {
    expect(stylesCss).toMatch(/@import\s+(?:url\()?["']\.\/styles\/chat\/rich\.css["']/);
  });

  it("rich.css has no !important and no :host-context", () => {
    expect(richCss.match(/!important/g) ?? []).toHaveLength(0);
    expect(richCss.match(/:host-context/g) ?? []).toHaveLength(0);
  });
});
