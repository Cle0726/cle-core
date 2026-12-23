import { afterEach, describe, expect, it, vi } from "vitest";
import { install } from "../../boot/590-rich.ts";
import * as richBoot from "./rich-boot.ts";
import * as openui from "./rich-openui.ts";

const win = window as unknown as Window & Record<string, unknown>;
const source = 'root = Card("计划", [Text("hello")])';
const component = (typeName: string, props: Record<string, unknown>) => ({
  type: "element",
  typeName,
  props,
});
const parser =
  (...body: ReturnType<typeof component>[]): openui.OpenUIParser =>
  () => ({
    root: component("Card", { title: "计划", body }),
    meta: { statementCount: 1, incomplete: false, errors: [], unresolved: [] },
  });

function fixture() {
  const pane = document.createElement("openclaw-chat-pane");
  pane.innerHTML =
    '<div class="chat-thread-inner"><div class="chat-group assistant"><div class="chat-bubble"><div class="chat-text"><pre><code class="language-openui"></code></pre></div></div></div></div><textarea class="chat-input"></textarea>';
  const state = { sessionKey: "parent-a" };
  Object.assign(pane, { state });
  document.body.append(pane);
  const code = pane.querySelector("code")!;
  code.textContent = source;
  return { pane, state, code, textarea: pane.querySelector("textarea")! };
}

afterEach(() => {
  vi.restoreAllMocks();
  document.body.replaceChildren();
  delete win["__laolaoRich"];
  delete win["__laolaoRichApi"];
});

describe("native OpenUI rich dispatch", () => {
  it("boot 590 yields to the existing rich scanner; a legacy OpenUI module has no global to replace", () => {
    const load = vi.spyOn(openui, "loadOpenUIParser");
    const api = Object.freeze({ scan: vi.fn() });
    win["__laolaoRich"] = true;
    win["__laolaoRichApi"] = api;
    const { code } = fixture();
    install();
    expect(win["__laolaoRichApi"]).toBe(api);
    expect(code.hasAttribute("data-pk-seen")).toBe(false);
    expect(load).not.toHaveBeenCalled();
  });

  it("lazily dispatches only completed assistant blocks, once, and retains the source toggle", async () => {
    const { pane, code } = fixture();
    const load = vi
      .spyOn(openui, "loadOpenUIParser")
      .mockResolvedValue(parser(component("Text", { value: "hello" })));
    // Install through the same boot entry and manually fire its scheduled scan.
    const boot = vi.spyOn(richBoot, "installRich");
    try {
      install();
      install();
      const api = win["__laolaoRichApi"] as richBoot.LaolaoRichApi;
      const group = pane.querySelector(".chat-group")!;
      group.className = "chat-group user";
      api.scan();
      group.className = "chat-group assistant";
      const bubble = pane.querySelector(".chat-bubble")!;
      bubble.classList.add("streaming");
      api.scan();
      expect(load).not.toHaveBeenCalled();
      bubble.classList.remove("streaming");
      api.scan();
      api.scan();
      await vi.waitFor(() =>
        expect(pane.querySelector(".pk-oui__text")?.textContent).toBe("hello"),
      );
      expect(load).toHaveBeenCalledTimes(1);
      expect(pane.querySelectorAll(".pk-oui")).toHaveLength(1);
      expect(code.parentElement?.hasAttribute("data-pk-hidden")).toBe(true);
      pane.querySelector<HTMLButtonElement>(".pk-rich__src")!.click();
      expect(code.parentElement?.hasAttribute("data-pk-hidden")).toBe(false);
    } finally {
      boot.mock.results[0]?.value?.dispose();
    }
  });

  it.each(["load", "syntax", "incomplete"] as const)(
    "restores the readable source on %s failure",
    async (failure) => {
      const { pane, code } = fixture();
      const load = vi.spyOn(openui, "loadOpenUIParser");
      const parse = vi.fn(parser(component("Text", { value: "hello" })));
      if (failure === "load") {
        load.mockRejectedValue(new Error("missing local asset"));
      } else if (failure === "syntax") {
        code.textContent = "root = Other()";
        load.mockResolvedValue(parse);
      } else {
        load.mockResolvedValue(() => ({
          root: null,
          meta: { statementCount: 1, incomplete: true, errors: [], unresolved: [] },
        }));
      }
      vi.spyOn(console, "warn").mockImplementation(() => {});
      const boot = richBoot.installRich()!;
      try {
        boot.publicApi.scan();
        await vi.waitFor(() => expect(pane.querySelector(".pk-rich__error")).not.toBeNull());
        expect(code.parentElement?.hasAttribute("data-pk-hidden")).toBe(false);
        expect(pane.querySelector(".pk-oui")).toBeNull();
        if (failure === "syntax") {
          expect(parse).not.toHaveBeenCalled();
        }
      } finally {
        boot.dispose();
      }
    },
  );

  it("rejects a cross-origin vendor location before importing it", async () => {
    const resolve = vi.fn(() => "https://outside.invalid/parser.js");
    const target = { location: window.location, __pinkieAsset: resolve } as unknown as typeof win;
    await expect(openui.loadOpenUIParser(target, document)).rejects.toThrow("local asset");
    expect(resolve).toHaveBeenCalledWith("./vendor/openui/lang-core.js");
  });

  it("resolves the pinned parser at the Control UI mount from trailing and nested chat routes", () => {
    const target = {
      location: new URL("https://fixture.invalid/mount/chat/"),
    } as unknown as typeof win;
    const doc = document.implementation.createHTMLDocument();
    expect(openui.resolveOpenUIParserUrl(target, doc).href).toBe(
      "https://fixture.invalid/mount/vendor/openui/lang-core.js",
    );
    const resolve = vi.fn(() => "./vendor/openui/lang-core.js?v=fixture-hash");
    target["__pinkieAsset"] = resolve;
    expect(openui.resolveOpenUIParserUrl(target, doc).href).toBe(
      "https://fixture.invalid/mount/vendor/openui/lang-core.js?v=fixture-hash",
    );
    expect(resolve).toHaveBeenCalledWith("./vendor/openui/lang-core.js");
    const next = {
      location: new URL("https://fixture.invalid/mount/chat"),
      __pinkieAsset: resolve,
    } as unknown as typeof win;
    doc.documentElement.setAttribute("data-openclaw-control-ui-base-path", "/mount");
    expect(openui.resolveOpenUIParserUrl(next, doc).pathname).toBe(
      "/mount/vendor/openui/lang-core.js",
    );
  });

  it("rejects a different same-origin module instead of importing it as a parser", async () => {
    const target = {
      location: new URL("https://fixture.invalid/mount/chat"),
      __pinkieAsset: () => "https://fixture.invalid/mount/vendor/other.js",
    } as unknown as typeof win;
    await expect(
      openui.loadOpenUIParser(target, document.implementation.createHTMLDocument()),
    ).rejects.toThrow("local asset");
  });

  it.each([
    ["empty choices", component("Choices", { label: "选择", items: [] })],
    ["malformed row", component("Table", { label: "表", columns: ["一", "二"], rows: [[1]] })],
    [
      "non-finite bars",
      component("Bars", { label: "图", unit: "个", labels: ["一"], values: [Infinity] }),
    ],
    ["oversized text", component("Text", { value: "a".repeat(601) })],
    ["dynamic props", { ...component("Text", { value: "字" }), hasDynamicProps: true }],
  ] as const)("leaves no partial card on %s", (_name, item) => {
    const box = document.createElement("div");
    expect(() =>
      openui.renderOpenUI(
        box,
        source,
        parser(component("Text", { value: "前言" }), item),
        () => null,
      ),
    ).toThrow();
    expect(box.childNodes).toHaveLength(0);
  });

  it("drops a late parse after its history node is replaced", async () => {
    const { code, pane } = fixture();
    const parse = vi.fn(parser(component("Text", { value: "stale" })));
    let resolve!: (fn: openui.OpenUIParser) => void;
    vi.spyOn(openui, "loadOpenUIParser").mockReturnValue(
      new Promise((r) => {
        resolve = r;
      }),
    );
    const boot = richBoot.installRich()!;
    try {
      boot.publicApi.scan();
      code.parentElement!.remove();
      resolve(parse);
      await Promise.resolve();
      expect(parse).not.toHaveBeenCalled();
      expect(pane.querySelector(".pk-oui")).toBeNull();
    } finally {
      boot.dispose();
    }
  });

  it("choices replace only their own last line and never send or edit another session", async () => {
    const { pane, state, textarea } = fixture();
    const input = vi.fn();
    const send = vi.fn();
    Object.assign(state, { handleSendChat: send });
    textarea.value = "existing";
    textarea.addEventListener("input", input);
    vi.spyOn(openui, "loadOpenUIParser").mockResolvedValue(
      parser(component("Choices", { label: "选择？", items: ["甲", "乙"] })),
    );
    const boot = richBoot.installRich()!;
    try {
      boot.publicApi.scan();
      await vi.waitFor(() =>
        expect(pane.querySelectorAll(".pk-oui__choices button")).toHaveLength(2),
      );
      const [a, b] = pane.querySelectorAll<HTMLButtonElement>(".pk-oui__choices button");
      a!.click();
      b!.click();
      expect(textarea.value).toBe("existing\n选择：乙");
      expect(document.activeElement).toBe(textarea);
      expect(b!.getAttribute("aria-pressed")).toBe("true");
      state.sessionKey = "parent-b";
      a!.click();
      expect(input).toHaveBeenCalledTimes(2);
      expect(textarea.value).toBe("existing\n选择：乙");
      expect(pane.querySelector('[role="status"]')?.textContent).toContain("原对话");
      expect(send).not.toHaveBeenCalled();
    } finally {
      boot.dispose();
    }
  });

  it("renders a sortable table, switchable chart and live checklist with keyboard focus", () => {
    const { pane } = fixture();
    const box = document.createElement("div");
    pane.append(box);
    openui.renderOpenUI(
      box,
      source,
      parser(
        component("Table", {
          label: "表",
          columns: ["项", "数"],
          rows: [
            ["甲", 2],
            ["乙", 1],
          ],
        }),
        component("Bars", { label: "图", unit: "个", labels: ["甲", "乙"], values: [2, 1] }),
        component("Checklist", { label: "确认", items: ["第一项", "第二项"] }),
      ),
      () => pane,
    );
    const table = box.querySelector<HTMLElement>('[data-component="Table"]')!;
    const bars = box.querySelector<HTMLElement>('[data-component="Bars"]')!;
    expect(table.hidden).toBe(true);
    bars.querySelectorAll("button")[1]!.click();
    expect(bars.querySelector(".pk-oui__value")?.textContent).toBe("66.7%");
    bars.querySelector("button")!.click();
    expect(table.hidden).toBe(false);
    expect(bars.hidden).toBe(true);
    expect(document.activeElement).toBe(table.querySelector("button"));
    table
      .querySelectorAll("th")[1]!
      .dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
    expect(table.querySelector("tbody tr")?.textContent).toBe("乙1");
    box.querySelector("details input")!.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    expect(box.querySelector("progress")?.value).toBe(1);
    expect(box.querySelector('[role="status"]')?.textContent).toBe("1 / 2");
  });
});
