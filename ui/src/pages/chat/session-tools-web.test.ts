import { afterEach, describe, expect, it, vi } from "vitest";
import { createComposerChips } from "./session-tools-chips.ts";
import { createSessionToolsKit, type SessionToolsTarget } from "./session-tools-kit.ts";
import { createWebSources, sourcesFromResult, turnSources } from "./session-tools-web.ts";

const host = window as unknown as SessionToolsTarget;
const SIDEBAR = "__laolaoSidebar";
const ACTIONS = "__pinkieMessageActions";
const TOAST = "__laolaoToast";

const flush = async () => {
  for (let i = 0; i < 6; i++) {
    await new Promise((resolve) => {
      setTimeout(resolve, 0);
    });
  }
};

const search = (content: string) => ({ role: "toolResult", toolName: "web_search", content });

describe("C4 sources", () => {
  afterEach(() => {
    delete host[ACTIONS];
    delete host[SIDEBAR];
    delete host[TOAST];
    document.body.replaceChildren();
    window.history.replaceState(null, "", "/");
  });

  it("reads URLs from JSON results and bare text, deduped, http(s) only", () => {
    const json = search(
      JSON.stringify({
        results: [
          { url: "https://www.a.com/x", title: " A 站 " },
          { link: "https://www.a.com/x" },
          { nested: { href: "http://b.org" } },
          { url: "ftp://c.net" },
        ],
      }),
    );
    expect(sourcesFromResult(json)).toEqual([
      { url: "https://www.a.com/x", title: "A 站", host: "a.com" },
      { url: "http://b.org/", title: "", host: "b.org" },
    ]);
    expect(
      sourcesFromResult(search("见 https://d.io/p) 和 https://e.io")).map((s) => s.host),
    ).toEqual(["d.io", "e.io"]);
  });

  it("collects only this turn's web results, back to the last real question", () => {
    const history = [
      { role: "user", content: "旧问题" },
      search('{"url":"https://old.com"}'),
      { role: "user", content: "新问题" },
      search('{"url":"https://one.com"}'),
      { role: "toolResult", toolName: "exec", content: "https://skip.com" },
      search('{"url":"https://two.com"}'),
      { role: "assistant", content: "答 [1][2]" },
    ];
    expect(turnSources(history, 6).map((s) => s.host)).toEqual(["one.com", "two.com"]);
  });

  it("turns [n] into cite badges and adds a 来源 row above the footer", () => {
    window.history.replaceState(null, "", "/chat?session=agent:main:main");
    const history = [
      { role: "user", content: "问" },
      search('[{"url":"https://one.com","title":"一"},{"url":"https://two.com"}]'),
      { role: "assistant", content: "答", id: "m1" },
    ];
    host[ACTIONS] = {
      historyItem: (id: string, list: Array<{ id?: string }>) => list.find((m) => m.id === id),
    };
    const pane = document.createElement("openclaw-chat-pane") as HTMLElement & { state?: unknown };
    pane.state = { chatMessages: history };
    const group = document.createElement("div");
    group.className = "chat-group assistant";
    group.innerHTML =
      '<div class="chat-bubble" data-message-id="m1">见 [1] 和 [2]，<code>[1]</code> 不动 [9]</div><div class="chat-group-footer"></div>';
    pane.append(group);
    document.body.append(pane);

    const web = createWebSources(createSessionToolsKit(host));
    web.paintSources();
    const cites = [...group.querySelectorAll<HTMLAnchorElement>(".pinkie-cite")];
    expect(cites.map((c) => c.textContent)).toEqual(["1", "2"]);
    expect(cites[0].href).toBe("https://one.com/");
    expect(cites[0].dataset.pinkieTooltip).toBe("一 · one.com");
    expect(group.querySelector("code")?.textContent).toBe("[1]");
    expect(group.querySelector(".chat-bubble")?.textContent).toContain("[9]");
    const row = group.querySelector(".pinkie-sources");
    expect(row?.textContent).toBe("来源：[1] one.com · [2] two.com");
    expect(row?.nextElementSibling?.className).toBe("chat-group-footer");

    web.paintSources();
    expect(group.querySelectorAll(".pinkie-sources")).toHaveLength(1);
    expect(group.querySelectorAll(".pinkie-cite")).toHaveLength(2);
  });

  it("adds the 联网 switch to the chip row and toggles it", async () => {
    window.history.replaceState(null, "", "/chat?session=agent:main:main");
    let prefs: Record<string, unknown> = { ok: true, style: "default", web: true };
    host[SIDEBAR] = {
      gwRequest: vi.fn(async (method: string, params: Record<string, unknown>) => {
        if (method === "pinkie.session.prefs.set") {
          const { key: _k, ...patch } = params;
          prefs = { ...prefs, ...patch };
        }
        return { ...prefs };
      }),
    };
    const toast = vi.fn();
    host[TOAST] = toast;
    const pane = document.createElement("openclaw-chat-pane") as HTMLElement & { state?: unknown };
    pane.state = { sessionKey: "agent:main:main" };
    const controls = document.createElement("div");
    controls.className = "agent-chat__composer-controls";
    pane.append(controls);
    document.body.append(pane);

    const kit = createSessionToolsKit(host);
    const chips = createComposerChips(kit, [createWebSources(kit).webChip]);
    await chips.paintChips();
    const order = [...controls.querySelectorAll(".pinkie-composer-chips > .pinkie-chip")].map(
      (c) => c.className,
    );
    expect(order).toEqual(["pinkie-chip pinkie-chip--style", "pinkie-chip pinkie-chip--web"]);
    const web = () => controls.querySelector<HTMLButtonElement>(".pinkie-chip--web");
    expect(web()?.getAttribute("aria-pressed")).toBe("true");
    expect(web()?.textContent).toBe("联网");
    web()?.click();
    await flush();
    expect(toast).toHaveBeenCalledWith("这个会话不再联网搜索");
    expect(web()?.getAttribute("aria-pressed")).toBe("false");
  });
});
