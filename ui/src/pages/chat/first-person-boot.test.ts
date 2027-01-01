/* @vitest-environment jsdom */

// K6-15 first-person boot: DOM side of laolao-first-person.js.
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  firstPersonScopeOf,
  installFirstPerson,
  type FirstPersonBoot,
} from "./first-person-boot.ts";

const LEGACY_KEY = "__pinkieFirstPerson";
let boot: FirstPersonBoot | null = null;

type Observed = { callback: MutationCallback; watched: Node[] };

function makeTarget(extra: Record<string, unknown> = {}) {
  const observers: Observed[] = [];
  const listeners = new Map<string, Array<() => void>>();
  const target: Record<string, unknown> = {
    document,
    Pinkie: {
      domWatch: {
        createObserver: (callback: MutationCallback) => {
          const entry: Observed = { callback, watched: [] };
          observers.push(entry);
          return { watch: (node: Node) => entry.watched.push(node) };
        },
      },
    },
    addEventListener: (type: string, fn: () => void) =>
      listeners.set(type, [...(listeners.get(type) ?? []), fn]),
    setInterval: vi.fn(() => 7),
    clearInterval: vi.fn(),
    ...extra,
  };
  return { target, observers, listeners };
}

function mount(html: string): HTMLElement {
  const app = document.createElement("openclaw-app");
  app.innerHTML = html;
  document.body.append(app);
  return app;
}

afterEach(() => {
  boot?.dispose();
  boot = null;
  document.body.innerHTML = "";
  document.documentElement.removeAttribute("data-laolao-mode");
});

describe("firstPersonScopeOf", () => {
  it("reports ancestry facts for a text node", () => {
    const app = mount(
      `<div class="chat-group assistant"><p id="a">我在</p><pre id="b">我</pre><a id="c" href="#">a/b.txt</a><hr><p id="d">稿</p><hr></div><div class="chat-group tool"><span id="e">我</span></div>`,
    );
    const text = (id: string) => app.querySelector(`#${id}`)?.firstChild as Node;
    expect(firstPersonScopeOf(text("a"), "chat")).toMatchObject({
      inSpeech: true,
      inSkippedElement: false,
      betweenRules: false,
    });
    expect(firstPersonScopeOf(text("b"), "chat").inSkippedElement).toBe(true);
    expect(firstPersonScopeOf(text("c"), "chat").pathLikeLink).toBe(true);
    expect(firstPersonScopeOf(text("d"), "chat").betweenRules).toBe(true);
    expect(firstPersonScopeOf(text("e"), "chat")).toMatchObject({
      inSpeech: false,
      inToolGroupWithoutTextRow: true,
    });
    expect(firstPersonScopeOf(document.createTextNode("我"), undefined).inSpeech).toBe(false);
  });
});

describe("installFirstPerson", () => {
  it("rewrites assistant speech on start and leaves user text, code and tool rows alone", () => {
    const app = mount(
      `<div class="chat-group user"><p id="u">我想要</p></div><div class="chat-group assistant"><p id="a">我觉得可以</p><code id="c">我</code></div><div class="chat-group tool"><div class="chat-timeline-text-row"><span id="t">我先看看</span></div><span id="o">我输出</span></div>`,
    );
    const { target, observers } = makeTarget();
    boot = installFirstPerson(target as never);
    expect(app.querySelector("#u")?.textContent).toBe("我想要");
    expect(app.querySelector("#a")?.textContent).toBe("碧琪觉得可以");
    expect(app.querySelector("#c")?.textContent).toBe("我");
    expect(app.querySelector("#t")?.textContent).toBe("碧琪先看看");
    expect(app.querySelector("#o")?.textContent).toBe("我输出");
    expect(app.dataset.pinkieFirstPersonWatch).toBe("1");
    expect(observers[0].watched).toEqual([app]);
  });

  it("renders added subtrees and characterData mutations delivered by domWatch", () => {
    const app = mount(`<div class="chat-group assistant"><p id="a">x</p></div>`);
    const { target, observers } = makeTarget();
    boot = installFirstPerson(target as never);
    const added = document.createElement("p");
    added.textContent = "我来帮你";
    app.querySelector(".chat-group")?.append(added);
    const textNode = app.querySelector("#a")?.firstChild as Text;
    textNode.nodeValue = "我知道";
    observers[0].callback(
      [
        { type: "childList", addedNodes: [added] },
        { type: "characterData", target: textNode, addedNodes: [] },
      ] as unknown as MutationRecord[],
      {} as MutationObserver,
    );
    expect(added.textContent).toBe("碧琪来帮你");
    expect(textNode.nodeValue).toBe("碧琪知道");
  });

  it("restores the original text entering metre and rewrites again leaving it", () => {
    const app = mount(
      `<div class="chat-group assistant"><p id="a">我觉得可以</p><p id="b">我马上删掉</p></div>`,
    );
    const { target, listeners } = makeTarget();
    boot = installFirstPerson(target as never);
    expect(app.querySelector("#a")?.textContent).toBe("碧琪觉得可以");
    expect(app.querySelector("#b")?.textContent).toBe("碧琪马上删掉");
    // Detached nodes are released via WeakMap and never block live restoration.
    app.querySelector("#b")?.remove();
    document.documentElement.setAttribute("data-laolao-mode", "metre");
    for (const fn of listeners.get("laolao:modechange") ?? []) {
      fn();
    }
    expect(app.querySelector("#a")?.textContent).toBe("我觉得可以");
    // External subtrees on document.body (outside openclaw-app) also restore on metre switch.
    document.documentElement.removeAttribute("data-laolao-mode");
    const external = document.createElement("div");
    external.innerHTML = `<div class="chat-group assistant"><span>我来帮你</span></div>`;
    document.body.append(external);
    boot?.bridge.renderTree(external);
    expect(external.querySelector("span")?.textContent).toBe("碧琪来帮你");
    document.documentElement.setAttribute("data-laolao-mode", "metre");
    for (const fn of listeners.get("laolao:modechange") ?? []) {
      fn();
    }
    boot?.bridge.renderTree(external);
    expect(external.querySelector("span")?.textContent).toBe("我来帮你");
    external.remove();
    document.documentElement.setAttribute("data-laolao-mode", "metre");
    document.documentElement.setAttribute("data-laolao-mode", "metre");
    listeners.get("laolao:modechange")?.forEach((fn) => fn());
    expect(app.querySelector("#a")?.textContent).toBe("我觉得可以");
    document.documentElement.setAttribute("data-laolao-mode", "chat");
    listeners.get("laolao:modechange")?.forEach((fn) => fn());
    expect(app.querySelector("#a")?.textContent).toBe("碧琪觉得可以");
  });

  it("only resolves candidate text on mode refresh and still restores every Metre round trip", () => {
    const app = mount(
      '<div class="chat-group user">我要看</div><div class="chat-group assistant">' +
        "<p>旧段落</p>".repeat(160) +
        "<p>我先读。<code>我</code></p></div>",
    );
    const { target, listeners } = makeTarget();
    boot = installFirstPerson(target);
    const mode = (value: string) => {
      document.documentElement.setAttribute("data-laolao-mode", value);
      listeners.get("laolao:modechange")!.forEach((fn) => fn());
    };
    const last = app.querySelector("p:last-child")!;
    const stable = vi.spyOn(app.querySelector("p")!, "closest");
    try {
      for (const next of ["project", "thinking", "chat"]) {
        mode("metre");
        expect(last.textContent).toBe("我先读。我");
        mode(next);
        expect(last.textContent).toBe("碧琪先读。我");
      }
      expect(app.querySelector(".user")!.textContent).toBe("我要看");
      expect(stable).not.toHaveBeenCalled();
    } finally {
      stable.mockRestore();
    }
  });

  it("polls until openclaw-app exists, then watches once and stops polling", () => {
    const { target, observers } = makeTarget();
    boot = installFirstPerson(target as never);
    expect(target.setInterval).toHaveBeenCalledTimes(1);
    expect(observers).toHaveLength(0);
    mount(`<div class="chat-group assistant"><p>我在</p></div>`);
    expect(boot?.tryWatch()).toBe(true);
    expect(boot?.tryWatch()).toBe(false);
    expect(observers).toHaveLength(1);
    expect(target.clearInterval).toHaveBeenCalledWith(7);
  });

  it("renders the study desk chat on its rendered event", () => {
    const desk = document.createElement("div");
    desk.id = "pinkie-desk-chat";
    desk.innerHTML = `<div class="chat-group assistant"><p>我在这</p></div>`;
    document.body.append(desk);
    const { target, listeners } = makeTarget();
    boot = installFirstPerson(target as never);
    expect(desk.textContent).toBe("碧琪在这");
    desk.querySelector("p")!.textContent = "我又来";
    listeners.get("pinkie:desk-conversation-rendered")?.forEach((fn) => fn());
    expect(desk.textContent).toBe("碧琪又来");
  });

  it("publishes the bridge and is inert when legacy owns it", () => {
    const { target } = makeTarget();
    boot = installFirstPerson(target as never);
    expect(target[LEGACY_KEY]).toBe(boot?.bridge);
    expect(boot?.bridge.render("我好")).toBe("碧琪好");
    expect(boot?.bridge.render(5)).toBe(5);
    expect((target.Pinkie as { firstPerson: unknown }).firstPerson).toBe(boot?.bridge);
    const legacy = makeTarget();
    legacy.target[LEGACY_KEY] = {};
    expect(installFirstPerson(legacy.target as never)).toBeNull();
    expect(installFirstPerson({})).toBeNull();
  });
});

describe("first-person reads a whole message block", () => {
  const speech = (body: string) =>
    `<div class="chat-group assistant"><div class="chat-bubble"><div class="chat-text">${body}</div></div></div>`;

  it("sees quotes around bold text and drafts spread over paragraphs", () => {
    const app = mount(
      speech("<p>你说「<strong>我</strong>爱你」，我听到了</p>") +
        speech("<p><strong>我</strong>们走，我带路</p>") +
        speech("<p>帮你写好了：</p><p>王老师：</p><p>我想请一天假。</p><p>此致</p>") +
        speech("<p>改好了</p><hr><p>我想辞职</p><hr><p>我写得直接了点</p>") +
        speech("<ul><li>我先备份</li><li>我再升级</li></ul>"),
    );
    const { target } = makeTarget();
    boot = installFirstPerson(target as never);
    expect([...app.querySelectorAll(".chat-text")].map((node) => node.textContent)).toEqual([
      "你说「我爱你」，碧琪听到了",
      "我们走，碧琪带路",
      "帮你写好了：王老师：我想请一天假。此致",
      "改好了我想辞职碧琪写得直接了点",
      "碧琪先备份碧琪再升级",
    ]);
  });

  it("does not recheck stable paragraphs when the streamed tail changes", () => {
    const app = mount(speech("<p>已完成的一段。</p>".repeat(100) + "<p>继续</p>"));
    const tail = app.querySelector("p:last-child")!.firstChild as Text;
    const { target, observers } = makeTarget();
    boot = installFirstPerson(target);
    const push = (value: string) => {
      tail.data = value;
      observers[0]!.callback(
        [{ type: "characterData", target: tail }] as unknown as MutationRecord[],
        {} as MutationObserver,
      );
    };
    const stable = app.querySelector("p")!;
    const read = vi.spyOn(stable, "childNodes", "get");
    const closest = vi.spyOn(stable, "closest");
    try {
      push("继续写");
      push("继续写下去");
      expect(read).not.toHaveBeenCalled();
      push("我来收尾");
      expect(tail.data).toBe("碧琪来收尾");
      expect(closest).not.toHaveBeenCalled();
    } finally {
      closest.mockRestore();
      read.mockRestore();
    }
  });

  it("rechecks a rewritten prefix when the next text completes 我们", () => {
    const app = mount(speech("<p><b>我</b><span>在</span>这里</p>"));
    const tail = app.querySelector("span")!.firstChild as Text;
    const { target, observers } = makeTarget();
    boot = installFirstPerson(target);
    expect(app.textContent).toBe("碧琪在这里");
    tail.data = "们在";
    observers[0]!.callback(
      [{ type: "characterData", target: tail }] as unknown as MutationRecord[],
      {} as MutationObserver,
    );
    expect(app.textContent).toBe("我们在这里");
  });

  it("indexes long sibling lists once and forgets the HR boundaries on the next update", () => {
    const app = mount(
      speech("<p>我先说</p><hr>" + "<p>我写信</p>".repeat(36) + "<hr><p>我回来</p>"),
    );
    const block = app.querySelector(".chat-text")!;
    const { target, observers } = makeTarget();
    const query = vi.spyOn(block, "querySelectorAll");
    try {
      boot = installFirstPerson(target);
      expect(query.mock.calls.filter(([s]) => s === ":scope > hr")).toHaveLength(1);
    } finally {
      query.mockRestore();
    }
    expect(block.querySelector("p")!.textContent).toBe("碧琪先说");
    expect(block.querySelector("hr + p")!.textContent).toBe("我写信");
    expect(block.lastElementChild!.textContent).toBe("碧琪回来");
    block.querySelector("hr")!.remove();
    const text = block.lastElementChild!.firstChild as Text;
    text.data = "我已经回来";
    observers[0]!.callback(
      [{ type: "characterData", target: text }] as unknown as MutationRecord[],
      {} as MutationObserver,
    );
    expect(block.querySelectorAll("p")[1]!.textContent).toBe("碧琪写信");
  });

  it("decides again when a streamed node grows", () => {
    const app = mount(speech("<p>我执</p>"));
    const node = app.querySelector("p")!.firstChild as Text;
    const { target, observers } = makeTarget();
    boot = installFirstPerson(target as never);
    node.data = "我执行一下";
    observers[0]!.callback(
      [{ type: "characterData", target: node }] as unknown as MutationRecord[],
      {} as MutationObserver,
    );
    expect(node.data).toBe("碧琪执行一下");
  });
});

describe("first-person display on a reused text node", () => {
  function setup() {
    const app = mount('<div class="chat-group assistant"><p>我先检查甲</p></div>');
    const node = app.querySelector("p")!.firstChild as Text;
    const { target, listeners, observers } = makeTarget();
    boot = installFirstPerson(target);
    expect(node.data).toBe("碧琪先检查甲");
    const notify = () =>
      observers[0]!.callback(
        [{ type: "characterData", target: node }] as unknown as MutationRecord[],
        {} as MutationObserver,
      );
    const mode = (name: "chat" | "metre") => {
      document.documentElement.setAttribute("data-laolao-mode", name);
      listeners.get("laolao:modechange")!.forEach((fn) => fn());
    };
    return { node, notify, mode };
  }

  it("reads only the thought that grew, not every step in the process card", () => {
    const rows = Array.from(
      { length: 60 },
      (_, i) =>
        `<div class="pinkie-thinking"><div class="pinkie-thinking__text">我看第 ${i} 步</div></div><div class="chat-group tool"><span>输出 ${i}</span></div>`,
    ).join("");
    const app = mount(
      `<div class="chat-group assistant chat-group--process"><details open>${rows}<div class="pinkie-thinking__text" id="live">先</div></details></div>`,
    );
    const { target, observers } = makeTarget();
    boot = installFirstPerson(target as never);
    const thoughts = app.querySelectorAll(".pinkie-thinking__text");
    expect(thoughts[7]?.textContent).toBe("碧琪看第 7 步");

    const live = app.querySelector("#live")?.firstChild as Text;
    live.nodeValue = "先看看，我再改";
    const closest = vi.spyOn(Element.prototype, "closest");
    observers[0].callback(
      [{ type: "characterData", target: live, addedNodes: [] } as unknown as MutationRecord],
      {} as MutationObserver,
    );
    const lookups = closest.mock.calls.length;
    closest.mockRestore();
    expect(live.nodeValue).toBe("先看看，碧琪再改");
    expect(lookups).toBeLessThan(12);
    expect(thoughts[7]?.textContent).toBe("碧琪看第 7 步");
  });

  it("restores each latest source, even after observing its own display rewrite", () => {
    const { node, notify, mode } = setup();
    for (const [source, display] of [
      ["我已完成乙", "碧琪已完成乙"],
      ["我看了一下，我觉得可以", "碧琪看了一下，觉得可以"],
      ["我觉得「我」可以", "碧琪觉得「我」可以"],
    ] as const) {
      node.data = source;
      notify();
      notify();
      expect(node.data).toBe(display);
      mode("metre");
      expect(node.data).toBe(source);
      mode("chat");
      expect(node.data).toBe(display);
    }
  });

  it.each(["", "合成文本", "我们一起去"])(
    "forgets ownership after a non-rewrite %j, even if the former display text returns",
    (replacement) => {
      const { node, notify, mode } = setup();
      node.data = replacement;
      notify();
      expect(node.data).toBe(replacement);
      node.data = "碧琪先检查甲";
      notify();
      mode("metre");
      expect(node.data).toBe("碧琪先检查甲");
    },
  );

  it("does not reclaim a literal supplied in Metre after restoring the original", () => {
    const { node, notify, mode } = setup();
    mode("metre");
    expect(node.data).toBe("我先检查甲");
    node.data = "碧琪先检查甲";
    notify();
    mode("chat");
    mode("metre");
    expect(node.data).toBe("碧琪先检查甲");
  });

  it("leaves a replacement alone if the mode changes before mutation delivery", () => {
    const { node, notify, mode } = setup();
    node.data = "我已完成乙";
    mode("metre");
    notify();
    expect(node.data).toBe("我已完成乙");
    mode("chat");
    expect(node.data).toBe("碧琪已完成乙");
    mode("metre");
    expect(node.data).toBe("我已完成乙");
  });
});
