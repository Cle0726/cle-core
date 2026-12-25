import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createSessionToolsKit, type SessionToolsTarget } from "./session-tools-kit.ts";
import { pasteAttachment } from "./session-tools-long-paste.ts";
import { createMentions, jsonSafe } from "./session-tools-mention-ui.ts";

const host = window as unknown as SessionToolsTarget;
const SIDEBAR = "__laolaoSidebar";

const flush = async () => {
  for (let i = 0; i < 6; i++) {
    await new Promise((resolve) => {
      setTimeout(resolve, 0);
    });
  }
};

function composer() {
  const pane = document.createElement("openclaw-chat-pane") as HTMLElement & {
    state?: Record<string, unknown>;
  };
  const handleSendChat = vi.fn(async () => {});
  pane.state = { sessionKey: "agent:main:main", chatAttachments: [], handleSendChat };
  const input = document.createElement("div");
  input.className = "agent-chat__input";
  const row = document.createElement("div");
  row.className = "agent-chat__composer-input-row";
  const combo = document.createElement("div");
  combo.className = "agent-chat__composer-combobox";
  const ta = document.createElement("textarea");
  combo.append(ta);
  row.append(combo);
  input.append(row);
  pane.append(input);
  document.body.append(pane);
  ta.focus();
  return { pane, input, ta, handleSendChat };
}

function type(ta: HTMLTextAreaElement, value: string) {
  ta.value = value;
  ta.setSelectionRange(value.length, value.length);
  ta.dispatchEvent(new Event("input", { bubbles: true }));
}
const key = (ta: HTMLTextAreaElement, k: string) => {
  const event = new KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true });
  ta.dispatchEvent(event);
  return event;
};

describe("C2 @ mentions", () => {
  let gwRequest: ReturnType<typeof vi.fn>;
  let dispose: (() => void) | null = null;
  let bound = false;

  beforeEach(() => {
    window.history.replaceState(null, "", "/chat?session=agent:main:main");
    bound = false;
    gwRequest = vi.fn(async (method: string) => {
      switch (method) {
        case "sessions.list":
          return {
            sessions: [
              { key: "agent:main:a", derivedTitle: "旅行计划", updatedAt: 2 },
              { key: "agent:main:main", derivedTitle: "本会话", updatedAt: 3 },
              { key: "agent:main:subagent:x", derivedTitle: "子", updatedAt: 4 },
              { key: "agent:main:b", derivedTitle: "读书笔记", updatedAt: 1 },
            ],
          };
        case "pinkie.fs.status":
          return { bound };
        case "pinkie.fs.find":
          return { files: ["docs/readme.md", "src/app/main.ts", "src/main.ts"] };
        case "pinkie.session.digest":
          return { ok: true, title: "旅行计划", excerpt: "去<杭州>" };
        default:
          return { ok: true };
      }
    });
    host[SIDEBAR] = { gwRequest, mode: "chat" };
  });

  afterEach(() => {
    dispose?.();
    dispose = null;
    delete host[SIDEBAR];
    document.body.replaceChildren();
    window.history.replaceState(null, "", "/");
  });

  it("escapes angle brackets in prompt JSON", () => {
    expect(jsonSafe({ a: "<b>" })).toBe('{"a":"\\u003cb\\u003e"}');
  });

  it("opens on @ with recent sessions and inserts the picked one as a tag", async () => {
    const { input, ta } = composer();
    dispose = createMentions(createSessionToolsKit(host), () => false).bind();
    type(ta, "看看 @");
    await flush();
    const labels = [...document.querySelectorAll(".pinkie-mention__label")].map(
      (n) => n.textContent,
    );
    expect(labels).toEqual(["旅行计划", "读书笔记"]);
    key(ta, "ArrowDown");
    expect(document.querySelectorAll('[aria-selected="true"]')[0]?.textContent).toContain(
      "读书笔记",
    );
    key(ta, "ArrowUp");
    expect(key(ta, "Enter").defaultPrevented).toBe(true);
    expect(ta.value).toBe("看看 @「旅行计划」 ");
    expect(document.querySelector(".pinkie-mention")).toBeNull();
    const tag = input.querySelector(".pinkie-mention-tags");
    expect(tag?.textContent).toContain("💬 旅行计划");
    expect(tag?.nextElementSibling?.className).toBe("agent-chat__composer-input-row");
  });

  it("expands mentions and folds pastes into one send", async () => {
    const { pane, ta, handleSendChat } = composer();
    const mentions = createMentions(createSessionToolsKit(host), () => false);
    dispose = mentions.bind();
    type(ta, "@");
    await flush();
    key(ta, "Enter");
    (pane.state as { chatAttachments: unknown[] }).chatAttachments = [
      pasteAttachment("粘贴", "att-paste-1"),
    ];
    type(ta, `${ta.value}比较一下`);
    await flush();
    key(ta, "Enter");
    await flush();
    expect(handleSendChat).toHaveBeenCalledTimes(1);
    const [text, opts] = handleSendChat.mock.calls[0] as unknown as [string, unknown];
    expect(text.startsWith("@「旅行计划」 比较一下")).toBe(true);
    expect(text).toContain("【引用的会话：旅行计划】");
    expect(text).toContain("\\u003c杭州\\u003e");
    expect(text).toContain("【用户粘贴的文字，共 2 字】\n粘贴\n【粘贴结束】");
    expect(opts).toEqual({ restoreDraft: true });
    expect((pane.state as { chatAttachments: unknown[] }).chatAttachments).toHaveLength(0);
    expect(ta.value).toBe("");
  });

  it("waits while Baton / Virtuoso is still saving", async () => {
    const { ta, handleSendChat } = composer();
    const mentions = createMentions(createSessionToolsKit(host), () => true);
    dispose = mentions.bind();
    type(ta, "@");
    await flush();
    key(ta, "Enter");
    await expect(mentions.sendWithMentions(ta)).resolves.toBe(true);
    expect(handleSendChat).not.toHaveBeenCalled();
  });

  it("ranks project files when the session is bound", async () => {
    bound = true;
    composer();
    const mentions = createMentions(createSessionToolsKit(host), () => false);
    const found = await mentions.mentionCandidates("main");
    expect(found.bound).toBe(true);
    expect(found.files.map((f) => f.path)).toEqual(["src/main.ts", "src/app/main.ts"]);
  });

  it("blocks pending Enter before later window capture, but lets Tab leave", async () => {
    const { ta, handleSendChat } = composer();
    let release!: (value: unknown) => void;
    gwRequest.mockImplementation((method: string) =>
      method === "pinkie.session.search"
        ? new Promise((resolve) => {
            release = resolve;
          })
        : Promise.resolve({ bound: false }),
    );
    const mentions = createMentions(createSessionToolsKit(host), () => false);
    dispose = mentions.bind();
    const later = vi.fn();
    window.addEventListener("keydown", later, true);
    try {
      type(ta, "@pending");
      expect(document.querySelector<HTMLElement>(".pinkie-mention")?.hidden).toBe(true);
      expect(key(ta, "Enter").defaultPrevented).toBe(true);
      expect(later).not.toHaveBeenCalled();
      expect(key(ta, "Tab").defaultPrevented).toBe(false);
      ta.blur();
      release({ ok: true, results: [{ key: "agent:main:other", title: "Other" }] });
      await flush();
      expect(document.querySelector(".pinkie-mention")).toBeNull();
      expect(ta.value).toBe("@pending");
      expect(handleSendChat).not.toHaveBeenCalled();
    } finally {
      window.removeEventListener("keydown", later, true);
    }
  });

  it("immediately invalidates old options and ignores stale pointer and A-B-A replies", async () => {
    const { pane, ta } = composer();
    const pending: Array<(value: unknown) => void> = [];
    gwRequest.mockImplementation((method: string) =>
      method === "pinkie.session.search"
        ? new Promise((resolve) => {
            pending.push(resolve);
          })
        : Promise.resolve({ bound: false }),
    );
    dispose = createMentions(createSessionToolsKit(host), () => false).bind();
    const item = (title: string) => ({
      ok: true,
      results: [{ key: `agent:main:${title}`, title }],
    });
    type(ta, "@alpha");
    pending[0](item("alpha"));
    await flush();
    const stale = document.querySelector(".pinkie-mention__item")!;
    type(ta, "@beta");
    expect(document.querySelectorAll(".pinkie-mention__item")).toHaveLength(0);
    stale.dispatchEvent(new Event("pointerdown", { bubbles: true, cancelable: true }));
    expect(ta.value).toBe("@beta");
    for (const sessionKey of ["agent:main:other", "agent:main:main"]) {
      pane.state!.sessionKey = sessionKey;
      window.history.replaceState(null, "", `/chat?session=${sessionKey}`);
      window.dispatchEvent(new CustomEvent("pinkie:session-selected", { detail: { sessionKey } }));
    }
    pending[1](item("beta"));
    await flush();
    expect(document.querySelector(".pinkie-mention")).toBeNull();
    expect(ta.value).toBe("@beta");
  });

  it("does not pick or send on either IME Enter event ordering", async () => {
    const { ta, handleSendChat } = composer();
    dispose = createMentions(createSessionToolsKit(host), () => false).bind();
    type(ta, "@");
    await flush();
    for (const isComposing of [true, false]) {
      const event = new KeyboardEvent("keydown", {
        key: "Enter",
        isComposing,
        keyCode: 229,
        bubbles: true,
        cancelable: true,
      });
      ta.dispatchEvent(event);
      expect(event.defaultPrevented).toBe(false);
      expect(ta.value).toBe("@");
      expect(document.querySelector(".pinkie-mention")).not.toBeNull();
    }
    expect(key(ta, "Enter").defaultPrevented).toBe(true);
    expect(ta.value).toBe("@「旅行计划」 ");
    expect(handleSendChat).not.toHaveBeenCalled();
  });

  it("closes on Escape", async () => {
    const { ta } = composer();
    dispose = createMentions(createSessionToolsKit(host), () => false).bind();
    type(ta, "@");
    await flush();
    expect(document.querySelector(".pinkie-mention")).not.toBeNull();
    key(ta, "Escape");
    expect(document.querySelector(".pinkie-mention")).toBeNull();
  });
});
