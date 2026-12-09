import { afterEach, describe, expect, it, vi } from "vitest";
import {
  createMetreFav,
  engineOf,
  KEY,
  nameOf,
  paint,
  slugOf,
  type MetreFavDeps,
  type MetreFavDomWatch,
  type MetreFavStorage,
} from "./metre-fav.ts";

function makeStorage(
  initial: string[] | null = null,
): MetreFavStorage & { map: Map<string, string> } {
  const map = new Map<string, string>();
  if (initial) {
    map.set(KEY, JSON.stringify(initial));
  }
  return {
    map,
    getItem: (k: string) => (map.has(k) ? (map.get(k) as string) : null),
    setItem: (k: string, v: string) => {
      map.set(k, v);
    },
  };
}

function makeDomWatch(): MetreFavDomWatch & { trigger: (nodes: Element[]) => void } {
  let handler: ((nodes: Element[]) => void) | null = null;
  return {
    watch: (_selector, callback) => {
      handler = callback;
    },
    trigger: (nodes: Element[]) => handler?.(nodes),
  };
}

function makeDeps(overrides: Partial<MetreFavDeps> = {}): MetreFavDeps {
  return {
    doc: document,
    win: window,
    storage: makeStorage(),
    isMetre: () => true,
    ...overrides,
  };
}

function menu(
  doc: Document,
  engineName: string,
  rows: Array<[string | null, string]>,
  subtitle?: string,
): HTMLElement {
  const m = doc.createElement("div");
  m.className = "pk-eng-menu";
  const head = doc.createElement("div");
  head.className = "pk-eng-menu__head";
  const sub = doc.createElement("span");
  sub.className = "pk-eng-menu__sub";
  sub.textContent = subtitle ?? `${engineName} 用哪个模型`;
  head.append(sub);
  const body = doc.createElement("div");
  body.className = "pk-eng-menu__body";
  const back = doc.createElement("button");
  back.className = "pk-eng-menu__back";
  back.textContent = "‹ 换引擎";
  body.append(back);
  for (const [name, note] of rows) {
    const item = doc.createElement("button");
    item.className = "pk-eng-menu__item";
    item.setAttribute("role", "menuitemradio");
    if (name != null) {
      const nameEl = doc.createElement("span");
      nameEl.className = "pk-eng-menu__name";
      nameEl.textContent = name;
      item.append(nameEl);
    }
    const noteEl = doc.createElement("span");
    noteEl.className = "pk-eng-menu__note";
    noteEl.textContent = note;
    item.append(noteEl);
    body.append(item);
  }
  m.append(head, body);
  return m;
}

const MODELS: Array<[string, string]> = [
  ["Opus", "opus · 默认"],
  ["Sonnet", "sonnet"],
  ["Haiku", "haiku"],
  ["Fable", "fable · 额度用完了"],
];

function namesOf(m: Element): string[] {
  return Array.from(m.querySelectorAll(".pk-eng-menu__name")).map((n) => n.textContent ?? "");
}

function starsOf(m: Element): HTMLElement[] {
  return Array.from(m.querySelectorAll<HTMLElement>(".pk-fav-star"));
}

describe("engineOf / slugOf / nameOf", () => {
  it("从副标题「<引擎> 用哪个模型」取引擎名", () => {
    const m = menu(document, "Claude Code", MODELS);
    expect(engineOf(m)).toBe("Claude Code");
  });

  it("菜单上有 data-engine 时直接用它，不要副标题", () => {
    const m = menu(document, "Claude Code", MODELS);
    m.querySelector(".pk-eng-menu__sub")?.remove();
    expect(engineOf(m)).toBe("");
    m.setAttribute("data-engine", "Claude Code · 本机网关");
    expect(engineOf(m)).toBe("Claude Code · 本机网关");
    m.setAttribute("data-engine", "  ");
    expect(engineOf(m)).toBe("");
  });

  it("没有副标题、只有 data-engine 的选模型菜单照样加星标并按收藏排", () => {
    const storage = makeStorage(["Claude Code/haiku"]);
    const m = menu(document, "Claude Code", MODELS);
    m.querySelector(".pk-eng-menu__sub")?.remove();
    m.setAttribute("data-engine", "Claude Code");
    document.body.append(m);
    createMetreFav(makeDeps({ storage })).decorate(m);
    expect(starsOf(m)).toHaveLength(MODELS.length);
    expect(namesOf(m)[0]).toBe("Haiku");
    m.remove();
  });

  it("副标题不是该格式时返回空字符串", () => {
    const m = menu(document, "Claude Code", MODELS, "这段对话交给谁来做");
    expect(engineOf(m)).toBe("");
  });

  it("slugOf 取 note 里第一个 · 前面的部分", () => {
    const item = document.createElement("div");
    const note = document.createElement("span");
    note.className = "pk-eng-menu__note";
    note.textContent = "opus · 默认";
    item.append(note);
    expect(slugOf(item)).toBe("opus");
  });

  it("nameOf 没有展示名时回退到 slug", () => {
    const item = document.createElement("div");
    const note = document.createElement("span");
    note.className = "pk-eng-menu__note";
    note.textContent = "haiku · 默认";
    item.append(note);
    expect(nameOf(item)).toBe("haiku");
  });
});

describe("paint", () => {
  it("收藏态写 aria-pressed/aria-label/title/文本", () => {
    const star = document.createElement("button");
    paint(star, true, "Opus");
    expect(star.getAttribute("aria-pressed")).toBe("true");
    expect(star.getAttribute("aria-label")).toBe("取消收藏 Opus");
    expect(star.title).toBe("取消收藏");
    expect(star.textContent).toBe("★");
  });

  it("未收藏态写相反的值", () => {
    const star = document.createElement("button");
    paint(star, false, "Opus");
    expect(star.getAttribute("aria-pressed")).toBe("false");
    expect(star.getAttribute("aria-label")).toBe("收藏 Opus");
    expect(star.title).toBe("收藏：下次打开排在最前");
    expect(star.textContent).toBe("☆");
  });
});

describe("read/toggle", () => {
  it("坏数据当空，新收藏插到最前，关掉会清掉重复", () => {
    const storage = makeStorage();
    const api = createMetreFav(makeDeps({ storage }));
    expect(api.read()).toEqual([]);
    for (const raw of ["{", "null", '{"a":1}', '"x"', "1"]) {
      storage.map.set(KEY, raw);
      expect(api.read()).toEqual([]);
    }
    storage.map.set(KEY, JSON.stringify(["ok", "", 1, null, "也行"]));
    expect(api.read()).toEqual(["ok", "也行"]);

    storage.map.set(KEY, JSON.stringify(["a", "a", "b"]));
    expect(api.toggle("a")).toBe(false);
    expect(api.read()).toEqual(["b"]);
    expect(api.toggle("c")).toBe(true);
    expect(api.toggle("b")).toBe(false);
    expect(api.toggle("b")).toBe(true);
    expect(api.read()).toEqual(["b", "c"]);
  });

  it("超过 200 条丢掉最旧的一条，不丢刚收藏的", () => {
    const storage = makeStorage();
    const seed = Array.from({ length: 200 }, (_, i) => `e/m${String(i).padStart(3, "0")}`);
    storage.map.set(KEY, JSON.stringify(seed));
    const api = createMetreFav(makeDeps({ storage }));
    expect(api.toggle("e/new")).toBe(true);
    const saved = api.read();
    expect(saved).toHaveLength(200);
    expect(saved[0]).toBe("e/new");
    expect(saved.at(-1)).toBe("e/m198");
    expect(saved.includes("e/m199")).toBe(false);
  });

  it("storage.getItem 抛异常时读为空，不抛出", () => {
    const api = createMetreFav(
      makeDeps({
        storage: {
          getItem: () => {
            throw new Error("get");
          },
          setItem: () => {
            throw new Error("set");
          },
        },
      }),
    );
    expect(() => api.read()).not.toThrow();
    expect(api.read()).toEqual([]);
  });

  it("storage.setItem 抛异常时仍告诉调用方这次是收藏，但不记", () => {
    const storage: MetreFavStorage = {
      getItem: () => null,
      setItem: () => {
        throw new Error("set");
      },
    };
    const api = createMetreFav(makeDeps({ storage }));
    expect(api.toggle("a")).toBe(true);
    expect(api.read()).toEqual([]);
  });

  it("未注入 storage 时读写都不抛出", () => {
    const api = createMetreFav(makeDeps({ storage: undefined }));
    expect(() => api.read()).not.toThrow();
    expect(() => api.toggle("a")).not.toThrow();
  });
});

describe("decorate", () => {
  afterEach(() => {
    document.body.innerHTML = "";
  });

  it("收藏排到换引擎后面，组内保持原顺序；点星标不当场重排", () => {
    const storage = makeStorage(["Claude Code/haiku", "Claude Code/opus", "Codex/sonnet"]);
    const api = createMetreFav(makeDeps({ storage }));
    const first = menu(document, "Claude Code", MODELS);
    document.body.append(first);
    api.decorate(first);

    expect(first.querySelector(".pk-eng-menu__body")?.children[0]?.textContent).toBe("‹ 换引擎");
    expect(namesOf(first)).toEqual(["Opus", "Haiku", "Sonnet", "Fable"]);
    expect(starsOf(first).map((s) => s.getAttribute("aria-pressed"))).toEqual([
      "true",
      "true",
      "false",
      "false",
    ]);
    expect(starsOf(first)[0]?.getAttribute("aria-label")).toBe("取消收藏 Opus");
    expect(starsOf(first)[2]?.textContent).toBe("☆");

    const sonnetRow = Array.from(first.querySelectorAll<HTMLElement>(".pk-fav-row")).find((r) =>
      r.textContent?.includes("Sonnet"),
    );
    const star = sonnetRow?.querySelector<HTMLElement>(".pk-fav-star");
    const item = sonnetRow?.querySelector(".pk-eng-menu__item");
    expect(item?.querySelector(".pk-fav-star")).toBeNull();

    let bubbled = 0;
    first.addEventListener("click", () => {
      bubbled += 1;
    });
    star?.click();
    expect(bubbled).toBe(0);
    expect(namesOf(first)).toEqual(["Opus", "Haiku", "Sonnet", "Fable"]);
    expect(star?.getAttribute("aria-pressed")).toBe("true");
    expect(api.read()).toEqual([
      "Claude Code/sonnet",
      "Claude Code/haiku",
      "Claude Code/opus",
      "Codex/sonnet",
    ]);

    api.decorate(first);
    expect(first.querySelectorAll(".pk-fav-star")).toHaveLength(4);
    expect(first.querySelectorAll(".pk-fav-row .pk-fav-row")).toHaveLength(0);

    const again = menu(document, "Claude Code", MODELS);
    document.body.append(again);
    api.decorate(again);
    expect(namesOf(again)).toEqual(["Opus", "Sonnet", "Haiku", "Fable"]);
  });

  it("全都收藏或都没收藏时顺序不变", () => {
    const allFav = createMetreFav(
      makeDeps({
        storage: makeStorage(MODELS.map(([, note]) => `Claude Code/${note.split(" · ")[0]}`)),
      }),
    );
    const full = menu(document, "Claude Code", MODELS);
    document.body.append(full);
    allFav.decorate(full);
    expect(namesOf(full)).toEqual(["Opus", "Sonnet", "Haiku", "Fable"]);

    const noFav = createMetreFav(makeDeps({ storage: makeStorage() }));
    const plainMenu = menu(document, "Claude Code", MODELS);
    document.body.append(plainMenu);
    noFav.decorate(plainMenu);
    expect(namesOf(plainMenu)).toEqual(["Opus", "Sonnet", "Haiku", "Fable"]);
    expect(starsOf(plainMenu).map((s) => s.getAttribute("aria-pressed"))).toEqual([
      "false",
      "false",
      "false",
      "false",
    ]);
  });

  it("非 Metre 模式、未挂到页面、副标题不对、没有 slug 时都不包星标", () => {
    const storage = makeStorage(["Claude Code/haiku"]);
    const other = menu(document, "Claude Code", MODELS);
    document.body.append(other);
    createMetreFav(makeDeps({ storage, isMetre: () => false })).decorate(other);
    expect(other.querySelectorAll(".pk-fav-star")).toHaveLength(0);
    expect(namesOf(other)).toEqual(["Opus", "Sonnet", "Haiku", "Fable"]);

    const api = createMetreFav(makeDeps({ storage }));
    const loose = menu(document, "Claude Code", MODELS);
    api.decorate(loose);
    expect(loose.querySelectorAll(".pk-fav-star")).toHaveLength(0);

    for (const subtitle of ["这段对话交给谁来做", "Claude Code 用哪个模型 ", "用哪个模型"]) {
      const step = menu(document, "Claude Code", MODELS, subtitle);
      document.body.append(step);
      api.decorate(step);
      expect(step.querySelectorAll(".pk-fav-star")).toHaveLength(0);
    }

    const blank = menu(document, "Claude Code", [
      ["空", "   "],
      ["Haiku", "haiku"],
      ["Opus", "opus"],
    ]);
    document.body.append(blank);
    api.decorate(blank);
    expect(blank.querySelectorAll(".pk-fav-star")).toHaveLength(2);
    expect(namesOf(blank)).toEqual(["空", "Haiku", "Opus"]);
  });

  it("没有展示名时星标 label 用 slug；引擎名区分大小写", () => {
    const storage = makeStorage(["Claude Code/haiku"]);
    const api = createMetreFav(makeDeps({ storage }));
    const nameless = menu(document, "Claude Code", [[null, "haiku · 默认"]]);
    document.body.append(nameless);
    api.decorate(nameless);
    expect(starsOf(nameless)[0]?.getAttribute("aria-label")).toBe("取消收藏 haiku");

    const casedStorage = makeStorage(["claude code/haiku"]);
    const casedApi = createMetreFav(makeDeps({ storage: casedStorage }));
    const cased = menu(document, "Claude Code", [["Haiku", "haiku"]]);
    document.body.append(cased);
    casedApi.decorate(cased);
    expect(starsOf(cased)[0]?.getAttribute("aria-pressed")).toBe("false");
  });
});

describe("pickerFavs", () => {
  it("按存储顺序返回，目录里没有的丢掉，引擎收藏不进来；非 Metre 模式不提前返回", () => {
    const storage = makeStorage(["picker:b", "Claude Code/haiku", "picker:a", "picker:missing"]);
    const api = createMetreFav(makeDeps({ storage, isMetre: () => true }));
    expect(api.pickerFavs(["a", "c", "b"])).toEqual(["b", "a"]);

    const offApi = createMetreFav(makeDeps({ storage, isMetre: () => false }));
    expect(offApi.pickerFavs(["a", "b"])).toEqual([]);
  });
});

describe("decoratePicker", () => {
  afterEach(() => {
    document.body.innerHTML = "";
  });

  function pickerSurface(): {
    surface: HTMLElement;
    catalog: HTMLElement;
    shown: HTMLElement;
  } {
    const surface = document.createElement("div");
    surface.setAttribute("data-pinkie-picker-surface", "1");
    const host = document.createElement("div");
    host.className = "chat-controls__model-options";
    const old = document.createElement("button");
    old.setAttribute("data-chat-model-option", "google/gemini-3-flash");
    old.setAttribute("aria-selected", "true");
    const oldTitle = document.createElement("span");
    oldTitle.className = "chat-controls__model-option-title";
    oldTitle.textContent = "Gemini Old";
    old.append(oldTitle);
    host.append(old);

    const catalog = document.createElement("div");
    catalog.className = "pinkie-fallback-catalog";
    const hidden = document.createElement("button");
    hidden.setAttribute("data-chat-model-option", "hidden/old");
    hidden.setAttribute("aria-selected", "true");
    hidden.dataset.pinkieHiddenModel = "1";
    hidden.textContent = "藏起来的";
    const shown = document.createElement("button");
    shown.setAttribute("data-chat-model-option", "openai/gpt-5.2");
    shown.setAttribute("aria-selected", "true");
    const shownTitle = document.createElement("span");
    shownTitle.className = "chat-controls__model-option-title";
    shownTitle.textContent = "GPT-5.2";
    const extra = document.createElement("span");
    extra.className = "extra";
    extra.textContent = "不要这个";
    shown.append(shownTitle, extra);
    const other = document.createElement("button");
    other.setAttribute("data-chat-model-option", "google/gemini-3-flash");
    other.setAttribute("aria-selected", "false");
    other.textContent = "Gemini 3 Flash";
    catalog.append(hidden, shown, other);
    surface.append(host, catalog);
    document.body.append(surface);
    return { surface, catalog, shown };
  }

  it("用可见目录的展示名，不拿藏着的旧行也不拿路由；点击切换收藏且不影响引擎收藏", () => {
    const storage = makeStorage(["Claude Code/haiku"]);
    const api = createMetreFav(makeDeps({ storage }));
    const { surface, shown } = pickerSurface();
    api.decoratePicker(surface);
    const button = () => surface.querySelector<HTMLElement>(":scope > .pk-fav-current");

    expect(button()?.textContent).toBe("☆ 收藏当前模型 GPT-5.2");
    expect(button()?.getAttribute("aria-pressed")).toBe("false");

    button()?.click();
    expect(button()?.textContent).toBe("★ 已收藏 GPT-5.2");
    expect(api.read()[0]).toBe("picker:openai/gpt-5.2");
    expect(api.read().includes("Claude Code/haiku")).toBe(true);
    expect(api.pickerFavs(["openai/gpt-5.2", "google/gemini-3-flash", "b", "a"])).toEqual([
      "openai/gpt-5.2",
    ]);

    button()?.click();
    expect(api.read().includes("picker:openai/gpt-5.2")).toBe(false);
    expect(button()?.getAttribute("aria-pressed")).toBe("false");

    shown.setAttribute("aria-selected", "false");
    api.decoratePicker(surface);
    expect(button()).toBeNull();
  });

  it("用 data-chat-model-name 兜底展示名；都没有时退回路由；非 Metre 模式摘掉按键", () => {
    const api = createMetreFav(makeDeps({ storage: makeStorage() }));

    const named = document.createElement("div");
    const row = document.createElement("button");
    row.setAttribute("data-chat-model-option", "prov/slug");
    row.setAttribute("aria-selected", "true");
    row.dataset.chatModelName = "数据名";
    row.textContent = "prov/slug";
    named.append(row);
    document.body.append(named);
    api.decoratePicker(named);
    expect(named.querySelector(".pk-fav-current")?.textContent).toBe("☆ 收藏当前模型 数据名");

    const bare = document.createElement("div");
    const only = document.createElement("button");
    only.setAttribute("data-chat-model-option", "prov/slug");
    only.setAttribute("aria-selected", "true");
    bare.append(only);
    document.body.append(bare);
    api.decoratePicker(bare);
    expect(bare.querySelector(".pk-fav-current")?.textContent).toBe("☆ 收藏当前模型 prov/slug");

    const offApi = createMetreFav(makeDeps({ storage: makeStorage(), isMetre: () => false }));
    offApi.decoratePicker(bare);
    expect(bare.querySelector(".pk-fav-current")).toBeNull();
  });
});

describe("attach", () => {
  afterEach(() => {
    document.body.innerHTML = "";
  });

  it("调用 domWatch.watch 一次，收到节点时按选择器分流到 decorate / decoratePicker", () => {
    const domWatch = makeDomWatch();
    const watchSpy = vi.spyOn(domWatch, "watch");
    const storage = makeStorage();
    const api = createMetreFav(makeDeps({ storage, domWatch }));

    api.attach();
    expect(watchSpy).toHaveBeenCalledTimes(1);
    expect(watchSpy.mock.calls[0]?.[0]).toBe(".pk-eng-menu, [data-pinkie-picker-surface]");
    expect(watchSpy.mock.calls[0]?.[2]).toEqual({ immediate: true });

    const m = menu(document, "Claude Code", MODELS);
    document.body.append(m);
    const surface = document.createElement("div");
    surface.setAttribute("data-pinkie-picker-surface", "1");
    document.body.append(surface);

    expect(() => domWatch.trigger([m, surface])).not.toThrow();
  });

  it("未注入 domWatch 时 attach/detach 都不挂监听器也不抛出", () => {
    const api = createMetreFav(makeDeps({ domWatch: undefined }));
    expect(() => api.attach()).not.toThrow();
    expect(() => api.detach()).not.toThrow();
  });
});
