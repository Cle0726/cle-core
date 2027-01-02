import { afterEach, describe, expect, it, vi } from "vitest";
import { installMetreEngine } from "./metre-engine-boot.ts";
import { createEngineMenu } from "./metre-engine-menu.ts";
import { createEngineStage } from "./metre-engine-stage.ts";
import { createEngineStore, type EngineCatalog } from "./metre-engine-store.ts";

const flush = () => new Promise((resolve) => setTimeout(resolve, 0));

function setupUxHarness() {
  document.documentElement.setAttribute("data-laolao-mode", "metre");
  document.body.innerHTML = '<main class="content"><div class="chat-main"></div></main>';
  const calls: Array<[string, Record<string, unknown>]> = [];
  const catalog: EngineCatalog = {
    enabled: true,
    running: true,
    source: "live",
    levels: [{ id: "full-access", name: "全放手" }],
    accountEngines: [{ id: "antigravity", name: "Antigravity" }],
    engines: [
      {
        id: "antigravity",
        name: "Antigravity",
        state: "ready",
        enabled: true,
        installed: true,
        signedIn: true,
        version: "1.5.20",
        quota: { state: "ok", text: "已用 25%" },
        quotaWindows: [
          {
            id: "gemini",
            label: "Gemini · Weekly",
            scope: "Gemini",
            usedPercent: 25,
            remainingPercent: 75,
          },
          {
            id: "3p",
            label: "Claude & GPT · Weekly",
            scope: "Claude & GPT",
            usedPercent: 100,
            remainingPercent: 0,
            resetAt: "2027-01-01T12:00:00.000Z",
          },
        ],
        models: [
          {
            slug: "gemini-4-neon",
            name: "Gemini Neon",
            isDefault: true,
            reasoning: {
              id: "thought_level",
              label: "Thinking Level",
              defaultValue: "high",
              options: [
                { id: "low", label: "Low" },
                { id: "medium", label: "Medium" },
                { id: "high", label: "High" },
                { id: "xhigh", label: "Extra" },
              ],
            },
          },
        ],
      },
      {
        id: "antigravity-2",
        name: "Antigravity · 账号 2",
        state: "ready",
        enabled: true,
        installed: true,
        signedIn: true,
        version: "1.5.20",
        quota: { state: "ok", text: "已用 10%" },
        quotaWindows: [
          {
            id: "gemini",
            label: "Gemini · Weekly",
            scope: "Gemini",
            usedPercent: 10,
            remainingPercent: 90,
          },
        ],
        models: [{ slug: "gemini-4-neon", name: "Gemini Neon", isDefault: true }],
      },
    ],
  };

  let view: Record<string, unknown> = {
    pref: {
      engine: "antigravity",
      model: "gemini-4-neon",
      level: "full-access",
      threadId: "t1",
    },
    summary: {
      status: "done",
      context: {
        usedTokens: 125418,
        maxTokens: 1048576,
        percent: 12,
        inputTokens: 125000,
        outputTokens: 418,
      },
      items: [
        {
          id: "u1",
          kind: "you",
          text: "看看这个文件",
          attachments: [{ id: "a1", type: "file", name: "spec.txt", sizeBytes: 512 }],
        },
      ],
      changes: [],
    },
  };

  const store = createEngineStore({
    sessionKey: () => "agent:metre:ux",
    toast: vi.fn(),
    rpc: async (method, params = {}) => {
      calls.push([method, params]);
      if (method === "pinkie.engines.catalog") return catalog;
      if (method === "pinkie.engines.players") return { players: [] };
      if (method === "pinkie.engines.choose") {
        view = { ...view, pref: { ...(view.pref as Record<string, unknown>), ...params } };
        return view;
      }
      if (method === "pinkie.engines.say") return view;
      return view;
    },
  });
  store.key = "agent:metre:ux";
  store.catalog = catalog;
  store.view = view as typeof store.view;

  let stage!: ReturnType<typeof createEngineStage>;
  const menu = createEngineMenu({
    doc: document,
    win: window,
    store,
    isMetre: () => true,
    repaint: () => stage.paint(),
  });
  stage = createEngineStage({
    doc: document,
    win: window,
    store,
    menu,
    isMetre: () => true,
    navigateSession: vi.fn(),
    repaint: () => stage.paint(),
    schedule: vi.fn(),
  });
  store.onChange(() => stage.paint());
  stage.paint();
  return { store, menu, stage, calls };
}

afterEach(() => {
  document.body.innerHTML = "";
  document.documentElement.removeAttribute("data-laolao-mode");
  document.documentElement.removeAttribute("data-pk-engine");
});

describe("metre-engine UX upgrades", () => {
  it("shows thinking level chip and model-menu effort selector and persists thought_level", async () => {
    const { menu, calls } = setupUxHarness();
    const effortChip = document.querySelector<HTMLButtonElement>(".pk-eng-chip--effort");
    expect(effortChip?.textContent).toContain("思考 · 高");

    effortChip!.click();
    const options = Array.from(
      document.querySelectorAll<HTMLButtonElement>("body > .pk-eng-menu .pk-eng-menu__item"),
    );
    expect(options.map((o) => o.querySelector(".pk-eng-menu__name")?.textContent)).toEqual([
      "低",
      "中",
      "高",
      "极高",
    ]);
    options[3]!.click();
    await flush();

    const chooseCall = calls.find(([m]) => m === "pinkie.engines.choose");
    expect(chooseCall?.[1]).toEqual({
      sessionKey: "agent:metre:ux",
      modelOptions: { thought_level: "xhigh" },
    });
    expect(document.querySelector(".pk-eng-chip--effort")?.textContent).toContain("思考 · 极高");

    // Also verify thinking-level segmented bar inside the models submenu.
    const engineBtn = document.querySelector<HTMLButtonElement>(
      ".pk-eng-controls__left > .pk-eng-chip",
    )!;
    await menu.open(engineBtn, "models", "antigravity");
    const segs = Array.from(
      document.querySelectorAll<HTMLButtonElement>(
        "body > .pk-eng-menu .pk-eng-menu__effort .pk-eng-seg",
      ),
    );
    expect(segs.map((s) => s.textContent)).toEqual(["低", "中", "高", "极高"]);
    expect(segs[3]?.getAttribute("aria-pressed")).toBe("true");
  });

  it("renders all-accounts quota comparison view and switches accounts in one click", async () => {
    const { menu, calls } = setupUxHarness();
    const anchor = document.querySelector<HTMLButtonElement>(
      ".pk-eng-controls__left > .pk-eng-chip",
    )!;
    await menu.openQuotas(anchor);

    const cards = Array.from(document.querySelectorAll(".pk-eng-quota-card"));
    expect(cards).toHaveLength(2);
    expect(cards[0]?.textContent).toContain("Antigravity");
    expect(cards[0]?.textContent).toContain("剩 75%");
    expect(cards[0]?.textContent).toContain("已用完");
    expect(cards[1]?.textContent).toContain("Antigravity · 账号 2");
    expect(cards[1]?.textContent).toContain("剩 90%");

    cards[1]!.querySelector<HTMLButtonElement>("button")!.click();
    await flush();
    expect(
      calls.some(([m, p]) => m === "pinkie.engines.choose" && p.engine === "antigravity-2"),
    ).toBe(true);
  });

  it("displays context window ring and detail popover", () => {
    setupUxHarness();
    const ctxChip = document.querySelector<HTMLButtonElement>(".pk-eng-chip--ctx");
    expect(ctxChip?.textContent).toContain("12%");
    ctxChip!.click();
    const pop = document.querySelector(".pk-eng-ctx-pop");
    expect(pop?.textContent).toContain("125.4k / 1.05M");
    expect(pop?.textContent).toContain("最近输入");
  });

  it("accepts dropped files on the stage, previews them, and sends attachments via pinkie.engines.say", async () => {
    const { calls } = setupUxHarness();
    const stageEl = document.querySelector<HTMLElement>(".pk-eng-stage")!;
    const file = new File(["hello world"], "demo.txt", { type: "text/plain" });
    const dropEvent = new Event("drop", { bubbles: true, cancelable: true }) as DragEvent;
    Object.defineProperty(dropEvent, "dataTransfer", {
      value: { types: ["Files"], files: [file] },
    });
    stageEl.dispatchEvent(dropEvent);

    const chip = document.querySelector(".pk-eng-filechip");
    expect(chip?.textContent).toContain("demo.txt");

    // Existing sent attachment pill also renders in user row.
    expect(document.querySelector(".pk-eng-you .pk-eng-filepill")?.textContent).toContain(
      "spec.txt",
    );

    document.querySelector<HTMLButtonElement>(".pk-eng-send")!.click();
    await flush();
    await new Promise((r) => setTimeout(r, 30));

    const sayCall = calls.find(([m]) => m === "pinkie.engines.say");
    expect(sayCall).toBeTruthy();
    const atts = sayCall?.[1].attachments as Array<{ name: string; dataBase64: string }>;
    expect(atts).toHaveLength(1);
    expect(atts[0]?.name).toBe("demo.txt");
    expect(atob(atts[0]!.dataBase64)).toBe("hello world");
  });
  it("shows one-click 回 Metre button in external stage and reloads native history on switch back", async () => {
    document.body.innerHTML =
      '<div class="chat-main"><openclaw-chat-pane></openclaw-chat-pane><div class="agent-chat__composer-controls"></div></div>';
    document.documentElement.setAttribute("data-laolao-mode", "metre");
    history.replaceState(null, "", "/chat?session=agent:metre:dashboard:s1");
    const pane = document.querySelector("openclaw-chat-pane") as HTMLElement & {
      state?: { sessionKey: string };
    };
    pane.state = { sessionKey: "agent:metre:dashboard:s1" };
    const reloadHistory = vi.fn(async () => {});
    const toasts: string[] = [];
    let currentEngine = "antigravity";
    const target = {
      document,
      location: window.location,
      addEventListener: window.addEventListener.bind(window),
      removeEventListener: window.removeEventListener.bind(window),
      __laolaoToast: (t: string) => toasts.push(t),
      __pinkieMessageActions: { reloadHistory },
      __laolaoSidebar: {
        gwRequest: vi.fn(async (method: string, params?: Record<string, unknown>) => {
          if (method === "pinkie.engines.session") {
            return {
              sessionKey: "agent:metre:dashboard:s1",
              pref: { engine: currentEngine, model: "gemini-4-neon", threadId: "th-ant-1" },
              summary: {
                thread: { id: "th-ant-1", title: "Metre 会话" },
                status: "done",
                items: [],
                changes: [],
              },
            };
          }
          if (method === "pinkie.engines.choose") {
            currentEngine = String(params?.engine || "metre");
            return {
              sessionKey: "agent:metre:dashboard:s1",
              pref: { engine: currentEngine, model: "gemini-4-neon", threadId: "th-ant-1" },
              summary: null,
              handoff: { synced: 4, engine: "antigravity", engineName: "Antigravity" },
            };
          }
          if (method === "pinkie.engines.sessions") return { sessions: {} };
          return { enabled: true, running: true, engines: [], levels: [], source: "live" };
        }),
      },
    } as Record<string, unknown>;

    const boot = installMetreEngine(target)!;
    await boot.refresh();
    const backBtn = document.querySelector<HTMLButtonElement>(".pk-eng-chip--return");
    expect(backBtn?.textContent).toBe("回 Metre");
    backBtn!.click();
    await flush();

    expect(document.querySelector(".pk-eng-stage")).toBeNull();
    expect(reloadHistory).toHaveBeenCalledWith(pane, "agent:metre:dashboard:s1");
    expect(toasts.at(-1)).toBe("已切回Metre，带入 4 条对话继续");
    boot.dispose();
  });
});
