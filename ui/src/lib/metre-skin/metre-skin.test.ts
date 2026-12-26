import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  choosePopSide,
  createMetreSkin,
  cronText,
  isMetreMode,
  levelOf,
  relativeTimeText,
  rewriteTitle,
  rewriteWord,
  showsOwnText,
  tempoOf,
  tempoPeriod,
  type MetreSkinDeps,
} from "./metre-skin.ts";

function createDeps(overrides: Partial<MetreSkinDeps> = {}): MetreSkinDeps {
  return {
    doc: document,
    win: window,
    now: () => Date.now(),
    setTimeout: ((...args: Parameters<typeof setTimeout>) =>
      globalThis.setTimeout(...args)) as typeof setTimeout,
    clearTimeout: ((...args: Parameters<typeof clearTimeout>) =>
      globalThis.clearTimeout(...args)) as typeof clearTimeout,
    requestAnimationFrame: (cb: FrameRequestCallback) => globalThis.requestAnimationFrame(cb),
    ...overrides,
  };
}

function setMetre(on: boolean): void {
  if (on) {
    document.documentElement.setAttribute("data-laolao-mode", "metre");
  } else {
    document.documentElement.removeAttribute("data-laolao-mode");
  }
}

beforeEach(() => {
  document.documentElement.removeAttribute("data-laolao-mode");
  document.title = "";
});

afterEach(() => {
  document.body.innerHTML = "";
  document.head.querySelectorAll("link").forEach((link) => link.remove());
  document.documentElement.removeAttribute("data-laolao-mode");
  document.title = "";
  vi.restoreAllMocks();
});

describe("isMetreMode（纯函数）", () => {
  it("data-laolao-mode=metre 时返回 true", () => {
    setMetre(true);
    expect(isMetreMode(document)).toBe(true);
  });

  it("未设置或为其它模式时返回 false", () => {
    expect(isMetreMode(document)).toBe(false);
    document.documentElement.setAttribute("data-laolao-mode", "chat");
    expect(isMetreMode(document)).toBe(false);
  });
});

describe("choosePopSide（纯函数）", () => {
  it("row 类型：下方空间够放就往下", () => {
    expect(choosePopSide({ kind: "row", height: 100, below: 200, above: 50 })).toBe(true);
  });

  it("row 类型：下方不够但上方够且上方空间不小于下方时往上", () => {
    expect(choosePopSide({ kind: "row", height: 100, below: 50, above: 150 })).toBe(false);
  });

  it("row 类型：下方不够、上方也不够时仍往下（没有更好选择）", () => {
    expect(choosePopSide({ kind: "row", height: 500, below: 50, above: 30 })).toBe(true);
  });

  it("inside 类型：上方放得下就不下沉", () => {
    expect(choosePopSide({ kind: "inside", height: 50, below: 200, above: 80 })).toBe(false);
  });

  it("inside 类型：上方放不下但下方放得下更多时下沉", () => {
    expect(choosePopSide({ kind: "inside", height: 150, below: 200, above: 80 })).toBe(true);
  });
});

describe("levelOf / tempoOf / tempoPeriod（纯函数）", () => {
  it("中文“关闭”映射到 off", () => {
    expect(levelOf("关闭")).toBe("off");
  });

  it("英文等级名大小写不敏感", () => {
    expect(levelOf("HIGH")).toBe("high");
    expect(levelOf(" medium ")).toBe("medium");
  });

  it("未知文本返回空字符串", () => {
    expect(levelOf("不存在的档位")).toBe("");
    expect(levelOf(null)).toBe("");
    expect(levelOf(undefined)).toBe("");
  });

  it("tempoOf 对已知等级返回名称与 BPM", () => {
    expect(tempoOf("high")).toEqual({ level: "high", name: "Andante", bpm: 88 });
  });

  it("tempoOf 对未知文本返回 null", () => {
    expect(tempoOf("???")).toBeNull();
  });

  it("tempoPeriod：off 档位周期为 0s", () => {
    expect(tempoPeriod(tempoOf("off"))).toBe("0s");
  });

  it("tempoPeriod：adaptive（bpm=0）固定返回 1.90s", () => {
    expect(tempoPeriod(tempoOf("adaptive"))).toBe("1.90s");
  });

  it("tempoPeriod：按 bpm 换算并夹在 [0.75, 2.6] 区间", () => {
    expect(tempoPeriod(tempoOf("high"))).toBe(((60 / 88) * 2).toFixed(2) + "s");
    expect(tempoPeriod(tempoOf("ultra"))).toBe("2.60s"); // bpm=40 -> 3.0，夹到上限
  });

  it("tempoPeriod：null 输入返回 0s", () => {
    expect(tempoPeriod(null)).toBe("0s");
  });
});

describe("showsOwnText（纯函数，依赖 DOM 布局）", () => {
  it("未裁剪的 CANVAS 后备文本已显示", () => {
    const canvas = document.createElement("canvas");
    canvas.textContent = "fallback";
    expect(showsOwnText(canvas)).toBe(true);
  });

  it("includes a CANVAS descendant that clips its fallback text, as the legacy helper does", () => {
    const el = document.createElement("button");
    el.textContent = "tempo";
    const canvas = document.createElement("canvas");
    canvas.style.overflowX = "hidden";
    Object.defineProperties(canvas, {
      scrollWidth: { value: 42 },
      clientWidth: { value: 12 },
    });
    el.append(canvas);
    document.body.append(el);
    expect(showsOwnText(el)).toBe(false);
    canvas.style.overflowX = "visible";
    expect(showsOwnText(el)).toBe(true);
  });

  it("空文本元素返回 false", () => {
    const el = document.createElement("span");
    el.textContent = "   ";
    expect(showsOwnText(el)).toBe(false);
  });
});

describe("relativeTimeText（纯函数，/cron 页相对时间文案）", () => {
  it("in <1m 翻译为“不到 1 分钟后”", () => {
    expect(relativeTimeText("in <1m")).toBe("不到 1 分钟后");
  });

  it("just now 翻译为“刚刚”", () => {
    expect(relativeTimeText("just now")).toBe("刚刚");
  });

  it("in Nx 翻译为“N 单位后”", () => {
    expect(relativeTimeText("in 5h")).toBe("5 小时后");
    expect(relativeTimeText("in 30m")).toBe("30 分钟后");
  });

  it("Nx ago 翻译为“N 单位前”", () => {
    expect(relativeTimeText("19h ago")).toBe("19 小时前");
  });

  it("不匹配任何已知格式时返回 null", () => {
    expect(relativeTimeText("next Tuesday")).toBeNull();
  });
});

describe("cronText（纯函数，/cron 页文案）", () => {
  it("Every Nx 翻译为“每 N 单位”", () => {
    expect(cronText("Every 30m")).toBe("每 30 分钟");
  });

  it("裸相对时间按 relativeTimeText 规则翻译", () => {
    expect(cronText("in <1m")).toBe("不到 1 分钟后");
  });

  it("括号内嵌套相对时间时只替换括号内容", () => {
    expect(cronText("Next run (in 12m)")).toBe("Next run (12 分钟后)");
  });

  it("不匹配任何规则时原样返回", () => {
    expect(cronText("Paused")).toBe("Paused");
  });

  it("空字符串/undefined 原样返回", () => {
    expect(cronText("")).toBe("");
  });
});

describe("rewriteWord / rewriteTitle（纯函数，碧琪 -> Metre 文案改写）", () => {
  it("固定链接文案表中的项整句替换", () => {
    expect(rewriteWord("Configure →", false)).toBe("设置 →");
  });

  it("不含“碧琪”或裸 metre模式 时原样返回（非 cron 场景）", () => {
    expect(rewriteWord("普通文本", false)).toBe("普通文本");
  });

  it("含“连接碧琪”且后文带“模式”时按专用规则省去品牌词", () => {
    expect(rewriteWord("连接碧琪模式", false)).toBe("连接模式");
    expect(rewriteWord("她很碧琪", false)).toContain("它");
  });

  it("超级碧琪统一替换为 Metre；裸“超碧琪”未命中专用规则，仅替换品牌词本身", () => {
    expect(rewriteWord("超级碧琪", false)).toBe("Metre");
    expect(rewriteWord("超碧琪", false)).toBe("超Metre");
  });

  it("裸 metre模式 规范化为“Metre 模式”", () => {
    expect(rewriteWord("metre模式", false)).toBe("Metre 模式");
  });

  it("insideCron=true 时额外应用 /cron 页规则", () => {
    expect(rewriteWord("Every 30m", true)).toBe("每 30 分钟");
  });

  it("null/undefined 输入原样返回", () => {
    expect(rewriteWord(null, false)).toBeNull();
    expect(rewriteWord(undefined, false)).toBeUndefined();
  });

  it("rewriteTitle 将“碧琪”相关词替换为 Metre", () => {
    expect(rewriteTitle("超级碧琪")).toBe("Metre");
    expect(rewriteTitle("Super Pinkie")).toBe("Metre");
    expect(rewriteWord("Super Pinkie 设置", false)).toBe("Metre 设置");
    expect(rewriteTitle("碧琪 - 会话")).toBe("Metre - 会话");
  });
});

describe("createMetreSkin（控制器，装饰性样式表开关）", () => {
  it("进入 Metre 模式时禁用匹配的装饰样式表，离开时恢复", () => {
    const link = document.createElement("link");
    link.rel = "stylesheet";
    link.href = "/laolao-redesign.css";
    document.head.append(link);

    const skin = createMetreSkin(createDeps());
    skin.start();
    expect(link.disabled).toBeFalsy();

    setMetre(true);
    document.documentElement.dispatchEvent(new Event("attr-noop"));
    skin.refresh();
    expect(link.disabled).toBe(true);

    setMetre(false);
    skin.refresh();
    expect(link.disabled).toBe(false);

    skin.dispose();
    link.remove();
  });

  it("dispose restores only decorative links disabled by this controller", () => {
    const link = (name: string) => {
      const node = document.createElement("link");
      node.rel = "stylesheet";
      node.href = `/laolao-${name}.css`;
      document.head.append(node);
      return node;
    };
    const owned = link("redesign");
    const legacy = link("companion");
    legacy.disabled = true;
    legacy.dataset.metreOff = "1";
    const independentlyDisabled = link("night");
    independentlyDisabled.disabled = true;
    const temporary = link("mode-transition-fx");
    const legacyKeep = link("mode-transition-fx");
    legacyKeep.dataset.metreKeep = "1";
    setMetre(true);
    const skin = createMetreSkin(createDeps());
    skin.start();
    expect(owned.disabled).toBe(true);
    expect(temporary.disabled).toBe(true);
    window.dispatchEvent(
      new CustomEvent("laolao:mode-transition-start", { detail: { mode: "chat" } }),
    );
    expect(temporary.disabled).toBe(false);
    expect(temporary.dataset.metreKeep).toBe("1");
    skin.dispose();
    expect(owned.disabled).toBe(false);
    expect(owned.dataset.metreOff).toBeUndefined();
    expect(temporary.dataset.metreKeep).toBeUndefined();
    expect(legacy.disabled).toBe(true);
    expect(legacy.dataset.metreOff).toBe("1");
    expect(legacyKeep.dataset.metreKeep).toBe("1");
    expect(independentlyDisabled.disabled).toBe(true);
    expect(independentlyDisabled.dataset.metreOff).toBeUndefined();
  });

  it("不匹配装饰样式表模式的 <link> 不受影响", () => {
    const link = document.createElement("link");
    link.rel = "stylesheet";
    link.href = "/app-core.css";
    document.head.append(link);

    const skin = createMetreSkin(createDeps());
    skin.start();
    setMetre(true);
    skin.refresh();
    expect(link.disabled).toBeFalsy();

    skin.dispose();
    link.remove();
  });

  it("isMetreMode() 反映当前 DOM 状态", () => {
    const skin = createMetreSkin(createDeps());
    skin.start();
    expect(skin.isMetreMode()).toBe(false);
    setMetre(true);
    expect(skin.isMetreMode()).toBe(true);
    skin.dispose();
  });

  it("dispose 后清理所有 data-metre-pop 标记", () => {
    const el = document.createElement("div");
    el.setAttribute("data-metre-pop", "row");
    el.setAttribute("data-metre-pop-dir", "down");
    document.body.append(el);

    const skin = createMetreSkin(createDeps());
    skin.start();
    skin.dispose();

    expect(el.hasAttribute("data-metre-pop")).toBe(false);
    expect(el.hasAttribute("data-metre-pop-dir")).toBe(false);
  });

  it("重复调用 start()/dispose() 是幂等的（不抛异常）", () => {
    const skin = createMetreSkin(createDeps());
    expect(() => {
      skin.start();
      skin.start();
      skin.dispose();
      skin.dispose();
    }).not.toThrow();
  });
});

describe("createMetreSkin（控制器，碧琪文案改写范围）", () => {
  it("Metre 模式下改写作用域容器内的“碧琪”文本，离开模式后还原", () => {
    const container = document.createElement("div");
    container.id = "laolao-user-settings";
    container.textContent = "超级碧琪设置";
    document.body.append(container);

    const skin = createMetreSkin(createDeps());
    skin.start();
    expect(container.textContent).toBe("超级碧琪设置");

    setMetre(true);
    document.dispatchEvent(new Event("DOMContentLoaded"));
    skin.refresh();

    skin.dispose();
    container.remove();
  });
});

describe("createMetreSkin（控制器，共用 Pinkie.domWatch）", () => {
  it("tempo、文案改写根节点 / scope、窗口标题走注入的 domWatch，不自建 MutationObserver", async () => {
    setMetre(true);
    const tempo = document.createElement("span");
    tempo.className = "pinkie-reasoning-current";
    tempo.textContent = "High";
    document.body.append(tempo);
    const settings = document.createElement("div");
    settings.id = "laolao-user-settings";
    settings.textContent = "碧琪";
    document.body.append(settings);
    const title =
      document.querySelector("title") ?? document.head.appendChild(document.createElement("title"));

    const watched: [Node, MutationObserverInit | undefined][] = [];
    const disconnects: ReturnType<typeof vi.fn>[] = [];
    const createObserver = vi.fn(() => {
      const disconnect = vi.fn();
      disconnects.push(disconnect);
      return {
        watch: (node: Node, options?: MutationObserverInit) => {
          watched.push([node, options]);
        },
        disconnect,
      };
    });
    const rootDisconnect = vi.fn();
    const watch = vi.fn((_selector: string, _handler: () => void) => ({
      disconnect: rootDisconnect,
    }));
    const privateTargets: [Node, MutationObserverInit | undefined][] = [];
    vi.spyOn(window.MutationObserver.prototype, "observe").mockImplementation(
      (node: Node, options?: MutationObserverInit) => {
        privateTargets.push([node, options]);
      },
    );

    const skin = createMetreSkin(createDeps({ createObserver, watch }));
    skin.start();
    await new Promise((resolve) => {
      setTimeout(resolve, 0);
    });

    expect(watch).toHaveBeenCalledTimes(1);
    expect(watch.mock.calls[0]?.[0]).toContain("#laolao-user-settings");
    const optionsFor = (node: Node) => watched.find(([target]) => target === node)?.[1];
    expect(optionsFor(tempo)).toEqual({ childList: true, characterData: true });
    expect(optionsFor(title)).toEqual({ childList: true, characterData: true });
    expect(optionsFor(settings)).toEqual({
      childList: true,
      characterData: true,
      attributes: true,
      attributeFilter: expect.arrayContaining(["title", "aria-label", "placeholder"]),
    });
    const privateNodes = privateTargets.map(([node]) => node);
    for (const node of [tempo, title, settings]) {
      expect(privateNodes).not.toContain(node);
    }
    // The popover observer on <body> (childList only) stays private, as in the legacy skin;
    // the old subtree-wide body observer for late word scopes is gone (domWatch.watch now).
    expect(
      privateTargets.some(([node, options]) => node === document.body && options?.subtree),
    ).toBe(false);

    skin.dispose();
    expect(rootDisconnect).toHaveBeenCalled();
    for (const disconnect of disconnects) {
      expect(disconnect).toHaveBeenCalled();
    }
  });

  it("没有注入 domWatch 时不观察、不抛异常", () => {
    setMetre(true);
    const observe = vi.spyOn(window.MutationObserver.prototype, "observe");
    const skin = createMetreSkin(createDeps());
    expect(() => skin.start()).not.toThrow();
    const title = document.querySelector("title");
    expect(observe.mock.calls.some(([node]) => node === title)).toBe(false);
    skin.dispose();
  });
});

describe("tempo observer lifetime", () => {
  it.each([false, true])("tracks the active skin only (restart: %s)", async (restart) => {
    setMetre(true);
    const label = document.body.appendChild(document.createElement("span"));
    label.className = "pinkie-reasoning-current";
    label.textContent = "High";
    const watch = vi.fn();
    const skin = createMetreSkin(
      createDeps({ createObserver: () => ({ watch, disconnect: vi.fn() }) }),
    );
    const count = () => watch.mock.calls.filter(([node]) => node === label).length;
    skin.start();
    if (restart) {
      document.dispatchEvent(new Event("toggle"));
      expect(count()).toBe(1);
    }
    skin.dispose();
    await new Promise((resolve) => {
      setTimeout(resolve, 0);
    });
    expect(count()).toBe(restart ? 1 : 0);
    if (restart) {
      skin.start();
      document.dispatchEvent(new Event("toggle"));
      document.dispatchEvent(new Event("toggle"));
      skin.dispose();
      expect(count()).toBe(2);
    }
  });
});
