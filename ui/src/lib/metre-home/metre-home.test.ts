// @vitest-environment jsdom
import { describe, it, expect, vi } from "vitest";
import {
  DAY,
  EGG_SHARE,
  LIVE_KEY,
  HISTORY_KEY,
  EGG_KEY,
  NAME_KEY,
  intervalFor,
  weightsFor,
  bucketOf,
  stripMarks,
  dropGlosses,
  personalize,
  withName,
  allPrompts,
  pickPrompt,
  eggCandidates,
  shouldEgg,
  pickEgg,
  pickLive,
  tokens,
  charDelay,
  createMetreHome,
} from "./metre-home.ts";
import type { MetreHomeDeps, PromptsData, TodayData, EggCandidate } from "./metre-home.ts";

const HOUR = 3600_000;
const at = (hour: number, minute = 0) => new Date(2026, 0, 5, hour, minute, 0, 0).getTime();

const DATA: PromptsData = {
  categories: [
    { id: "heuristic", en: "Heuristic", zh: "启发式", user: ["启发一", "启发二"] },
    { id: "socratic", en: "Socratic", zh: "苏格拉底", fable: ["苏格一"] },
    { id: "koan", en: "Koan", zh: "机锋", user: ["机锋一"] },
  ],
};

describe("intervalFor", () => {
  it("returns 25s for 9–12 and 14–18", () => {
    expect(intervalFor(9)).toBe(25_000);
    expect(intervalFor(11)).toBe(25_000);
    expect(intervalFor(14)).toBe(25_000);
    expect(intervalFor(17)).toBe(25_000);
  });
  it("returns 45s for 12–14 and 18–23", () => {
    expect(intervalFor(12)).toBe(45_000);
    expect(intervalFor(13)).toBe(45_000);
    expect(intervalFor(18)).toBe(45_000);
    expect(intervalFor(22)).toBe(45_000);
  });
  it("returns 90s otherwise", () => {
    expect(intervalFor(0)).toBe(90_000);
    expect(intervalFor(8)).toBe(90_000);
    expect(intervalFor(23)).toBe(90_000);
  });
});

describe("weightsFor", () => {
  it("boosts morning categories ×3 with default ids", () => {
    const w = weightsFor(7);
    expect(w.heuristic).toBe(3);
    expect(w.powerful).toBe(3);
    expect(w.socratic).toBe(1);
  });
  it("only boosts ids present when a list is given", () => {
    const w = weightsFor(10, ["heuristic", "koan"]);
    expect(w.heuristic).toBe(3);
    expect(w.koan).toBe(1);
    expect("ignition" in w).toBe(false);
  });
  it("boosts reflective in the evening", () => {
    const w = weightsFor(20);
    expect(w.reflective).toBe(3);
    expect(w.heuristic).toBe(1);
  });
});

describe("bucketOf", () => {
  it("maps hours to the six buckets", () => {
    expect(bucketOf(4)).toBe("late");
    expect(bucketOf(5)).toBe("early");
    expect(bucketOf(9)).toBe("morning");
    expect(bucketOf(12)).toBe("afternoon");
    expect(bucketOf(17)).toBe("dusk");
    expect(bucketOf(19)).toBe("night");
    expect(bucketOf(23)).toBe("late");
  });
});

describe("text helpers", () => {
  it("stripMarks removes [[ ]] markers", () => {
    expect(stripMarks("看[[这里]]就好")).toBe("看这里就好");
  });
  it("dropGlosses removes parenthesised English glosses only", () => {
    expect(dropGlosses("阻塞（Blocking I/O）问题")).toBe("阻塞问题");
    expect(dropGlosses("午后（小睡）")).toBe("午后（小睡）");
  });
  it("personalize rewrites the greeting with a name in 12–18", () => {
    expect(personalize("下午好，C.le. 现在", "小鹿", 13)).toBe("下午好，小鹿。现在");
  });
  it("personalize drops the prefix without a name", () => {
    expect(personalize("下午好，C.le. 现在", "", 13)).toBe("现在");
  });
  it("personalize returns null outside 12–18 and passes other text through", () => {
    expect(personalize("下午好，C.le. 现在", "小鹿", 11)).toBeNull();
    expect(personalize("下午好，C.le. 现在", "小鹿", 18)).toBeNull();
    expect(personalize("普通一句", "小鹿", 13)).toBe("普通一句");
  });
  it("withName substitutes or strips the placeholder", () => {
    expect(withName("早，{name}。", "小鹿")).toBe("早，小鹿。");
    expect(withName("早，{name}。", "")).toBe("早。");
  });
});

describe("allPrompts / pickPrompt", () => {
  it("merges user and fable prompts with category metadata", () => {
    const all = allPrompts(DATA);
    expect(all.map((p) => p.text)).toEqual(["启发一", "启发二", "苏格一", "机锋一"]);
    expect(all[2].category).toBe("socratic");
    expect(allPrompts(null)).toEqual([]);
  });
  it("skips prompts shown within 24h", () => {
    const now = at(10);
    const history = { 启发一: now - HOUR, 启发二: now - HOUR, 机锋一: now - HOUR };
    const picked = pickPrompt({ data: DATA, now, history, random: () => 0, name: "" });
    expect(picked.key).toBe("苏格一");
  });
  it("falls back to the oldest prompt when all were shown", () => {
    const now = at(10);
    const history = {
      启发一: now - 2 * HOUR,
      启发二: now - HOUR,
      苏格一: now - 3 * HOUR,
      机锋一: now - HOUR,
    };
    const picked = pickPrompt({ data: DATA, now, history, random: () => 0, name: "" });
    expect(picked.key).toBe("苏格一");
  });
  it("returns the shown text but keeps the raw key", () => {
    const data: PromptsData = {
      categories: [{ id: "koan", user: ["下午好，C.le. 此刻（English）"] }],
    };
    const picked = pickPrompt({ data, now: at(13), random: () => 0, name: "小鹿" });
    expect(picked.text).toBe("下午好，小鹿。此刻");
    expect(picked.key).toBe("下午好，C.le. 此刻（English）");
  });
});

describe("eggCandidates", () => {
  it("emits a greeting egg with the name substituted", () => {
    const eggs = eggCandidates({ now: at(10), name: "小鹿" });
    expect(eggs).toHaveLength(1);
    expect(eggs[0].type).toBe("greeting");
    expect(eggs[0].text).toContain("小鹿");
  });
  it("builds the exact data-backed calendar fallback for festival day", () => {
    const now = new Date(2026, 9, 1, 9).getTime();
    const today: TodayData = {
      festivals: [
        { name: "小节", kind: "small" },
        { name: "国庆节", kind: "big" },
      ],
      holiday: "国庆节",
      season: "autumn",
      recent: { text: "表单[[校验]]", folderName: "site", category: "open" },
    };
    const eggs = eggCandidates({ today, now });
    expect(eggs.map((egg) => egg.type)).toEqual(["greeting", "festival", "season", "memory"]);
    expect(eggs[1].text).toBe("今天是[[国庆节]]。忙完手上这一段，留一点时间给自己和身边的人。");
    expect(eggs[2].text).toBe("秋天了。这个季节里，你[[最想做完]]的是哪一件事？");
    expect(eggs[3].text).toContain("「[[表单校验]]」");
    expect(
      eggCandidates({
        today,
        now,
        eggsToday: { greeting: true, festival: true, season: true, memory: true },
      }).map((egg) => egg.type),
    ).toEqual(["festival"]);
    expect(
      eggCandidates({
        today,
        now,
        eggsToday: { greeting: true, festival: true, season: true, memory: true },
        lastType: "festival",
      }),
    ).toEqual([]);
  });

  it("uses a holiday only without a festival and a term instead of a season", () => {
    const now = new Date(2026, 9, 1, 9).getTime();
    expect(eggCandidates({ today: { holiday: "国庆节", season: "autumn" }, now })[1]).toEqual({
      type: "festival",
      text: "今天放国庆节的假。要做的事挑[[最小的一件]]做完就好，剩下的交给明天。",
    });
    const term = eggCandidates({ today: { term: "立冬", season: "winter" }, now });
    expect(term.map((egg) => egg.type)).toEqual(["greeting", "term"]);
    expect(term[1].text).toBe("今天[[立冬]]。节气换了一格，手上的事要不要也换一换节奏？");
    expect(
      eggCandidates({
        today: { term: "立冬", season: "winter" },
        now,
        eggsToday: { term: true },
      }).map((egg) => egg.type),
    ).toEqual(["greeting"]);
    expect(eggCandidates({ today: null, now }).map((egg) => egg.type)).toEqual(["greeting"]);
  });
  it("builds memory eggs from recent open and closed items", () => {
    const open = eggCandidates({
      now: at(10),
      today: { recent: { text: "[[旧句]]", folderName: "笔记", category: "open" } },
    });
    expect(open.find((egg) => egg.type === "memory")?.text).toContain(
      "上次你在 笔记 停在了「[[旧句]]」",
    );
    const closed = eggCandidates({
      now: at(10),
      today: { recent: { text: "定了", category: "done" } },
    });
    expect(closed.find((egg) => egg.type === "memory")?.text).toContain("上次定下了「[[定了]]」");
  });
});

describe("shouldEgg / pickEgg", () => {
  const memory = { type: "memory" as const, text: "忆" };
  const greeting = { type: "greeting" as const, text: "候" };
  it("never eggs without candidates", () => {
    expect(shouldEgg({ candidates: [], shownToday: 0, eggsCount: 0 })).toBe(false);
  });
  it("caps egg share at 30%", () => {
    // (2 + 1) / (5 + 1) = 0.5 > 0.3 → false
    expect(
      shouldEgg({ candidates: [greeting], shownToday: 5, eggsCount: 2, random: () => 0 }),
    ).toBe(false);
    // (0 + 1) / (2 + 1) = 0.33 > 0.3 → false
    expect(
      shouldEgg({ candidates: [greeting], shownToday: 2, eggsCount: 0, random: () => 0 }),
    ).toBe(false);
    // (0 + 1) / (4 + 1) = 0.2 ≤ 0.3 → random decides
    expect(
      shouldEgg({ candidates: [greeting], shownToday: 4, eggsCount: 0, random: () => 0 }),
    ).toBe(true);
    expect(
      shouldEgg({ candidates: [greeting], shownToday: 4, eggsCount: 0, random: () => 0.9 }),
    ).toBe(false);
  });
  it("pickEgg gives every candidate the same chance", () => {
    expect(pickEgg([greeting, memory], () => 0.1)).toBe(greeting);
    expect(pickEgg([greeting, memory], () => 0.99)).toBe(memory);
    expect(pickEgg([greeting, memory], () => 1)).toBe(memory);
  });
  it("prioritizes the first festival and then weights it threefold", () => {
    const festival = { type: "festival", text: "节" } as const;
    const candidates: EggCandidate[] = [greeting, festival, memory];
    expect(shouldEgg({ candidates, shownToday: 0, random: () => 0.99 })).toBe(true);
    expect(shouldEgg({ candidates: [greeting], shownToday: 0, random: () => 0 })).toBe(false);
    expect(pickEgg(candidates, () => 0.99, { first: true })).toBe(festival);
    expect([0.19, 0.2, 0.79, 0.8].map((r) => pickEgg(candidates, () => r).type)).toEqual([
      "greeting",
      "festival",
      "festival",
      "memory",
    ]);
  });

  it("keeps the festival day first, weighted and never consecutive across 600 rotations", () => {
    let seed = 5;
    const random = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
    const today: TodayData = {
      festivals: [{ name: "国庆节", kind: "big" }],
      holiday: "国庆节",
      season: "autumn",
      recent: { category: "open", text: "表单校验" },
    };
    const day = { shown: 0, count: 0, types: {} as Record<string, boolean>, last: "" };
    const seen: string[] = [];
    const start = new Date(2026, 9, 1, 9).getTime();
    for (let i = 0; i < 600; ++i) {
      const candidates = eggCandidates({
        today,
        now: start + i * 60_000,
        eggsToday: day.types,
        lastType: day.last,
      });
      if (shouldEgg({ shownToday: day.shown, eggsCount: day.count, candidates, random })) {
        const egg = pickEgg(candidates, random, { first: day.shown === 0 });
        seen.push(egg.type);
        day.types[egg.type] = true;
        day.count++;
        day.last = egg.type;
      } else {
        seen.push("prompt");
        day.last = "";
      }
      day.shown++;
    }
    expect(seen[0]).toBe("festival");
    const count = (type: string) => seen.filter((t) => t === type).length;
    for (const type of ["greeting", "season", "memory"]) {
      expect(count("festival")).toBeGreaterThan(count(type));
    }
    expect(count("festival")).toBeGreaterThan(5);
    expect(seen.some((type, i) => type === "festival" && seen[i - 1] === "festival")).toBe(false);
    expect((600 - count("prompt")) / 600).toBeLessThanOrEqual(EGG_SHARE + 0.01);
  });
  it("pickLive skips lines shown within a day", () => {
    expect(pickLive(["甲", "乙"], { 甲: at(10) }, at(11))).toBe("乙");
    expect(pickLive(["甲"], { 甲: at(10) }, at(11))).toBeUndefined();
    expect(pickLive(["甲"], { 甲: at(10) - 25 * 3600_000 }, at(10))).toBe("甲");
  });
});

describe("tokens / charDelay", () => {
  it("splits keywords and plain characters", () => {
    expect(tokens("看[[重点]]吧")).toEqual([
      { ch: "看", kw: false },
      { ch: "重", kw: true },
      { ch: "点", kw: true },
      { ch: "吧", kw: false },
    ]);
  });
  it("keeps code points together and handles text without marks", () => {
    expect(tokens("ab")).toEqual([
      { ch: "a", kw: false },
      { ch: "b", kw: false },
    ]);
    expect(tokens("")).toEqual([]);
  });
  it("clamps the per-character delay", () => {
    expect(charDelay(0)).toBe(18);
    expect(charDelay(100)).toBe(12);
    expect(charDelay(1200)).toBe(1);
    expect(charDelay(1000)).toBeCloseTo(1.2);
  });
  it("exports the share constants unchanged", () => {
    expect(EGG_SHARE).toBe(0.3);
    expect(DAY).toBe(24 * 3600_000);
  });
});

function makeStorage(): Storage {
  const map = new Map<string, string>();
  return {
    get length() {
      return map.size;
    },
    clear: () => map.clear(),
    getItem: (key) => (map.has(key) ? map.get(key)! : null),
    key: (index) => [...map.keys()][index] ?? null,
    removeItem: (key) => {
      map.delete(key);
    },
    setItem: (key, value) => {
      map.set(key, String(value));
    },
  } as Storage;
}

function makeTimer() {
  let nextId = 1;
  const pending = new Map<number, { cb: () => void; ms: number }>();
  const setTimeoutFn = (cb: () => void, ms: number) => {
    const id = nextId++;
    pending.set(id, { cb, ms });
    return id as unknown as ReturnType<typeof setTimeout>;
  };
  const clearTimeoutFn = (timer: ReturnType<typeof setTimeout>) => {
    pending.delete(timer as unknown as number);
  };
  const run = () => {
    const batch = [...pending.entries()];
    pending.clear();
    for (const [, entry] of batch) {
      entry.cb();
    }
  };
  const runAt = (ms: number) => {
    // Callbacks may reschedule themselves; only this clock tick's snapshot runs.
    const batch = Array.from(pending.entries());
    for (const [id, entry] of batch) {
      if (entry.ms === ms && pending.delete(id)) {
        entry.cb();
      }
    }
  };
  return {
    setTimeout: setTimeoutFn,
    clearTimeout: clearTimeoutFn,
    run,
    runAt,
    size: () => pending.size,
  };
}

const visible = <T extends Element>(node: T): T => {
  Object.defineProperty(node, "getClientRects", { value: () => [{ width: 10, height: 10 }] });
  return node;
};

function makeEnv(overrides: Partial<MetreHomeDeps> = {}, options: { metre?: boolean } = {}) {
  document.body.innerHTML = '<main class="content"></main>';
  document.documentElement.removeAttribute("data-laolao-startup-home");
  document.documentElement.removeAttribute("data-pk-engine");
  document.documentElement.removeAttribute("data-pk-engine-title");
  document.documentElement.removeAttribute("data-metre-enter");
  document.documentElement.removeAttribute("data-laolao-splash-metre");
  if (options.metre === false) {
    document.documentElement.removeAttribute("data-laolao-mode");
  } else {
    document.documentElement.setAttribute("data-laolao-mode", "metre");
  }
  const welcome = document.createElement("div");
  welcome.className = "agent-chat__welcome";
  visible(welcome);
  document.body.append(welcome);
  const timer = makeTimer();
  const storage = makeStorage();
  const session = makeStorage();
  let nowMs = at(10);
  const deps: MetreHomeDeps = {
    doc: document,
    win: window,
    storage,
    sessionStorage: session,
    now: () => nowMs,
    random: () => 0,
    setTimeout: timer.setTimeout,
    clearTimeout: timer.clearTimeout,
    getPromptsData: () => DATA,
    getLocationHref: () => "https://example.test/?session=agent:metre:abc",
    getPathname: () => "/chat",
    isReducedMotion: () => false,
    ...overrides,
  };
  const home = createMetreHome(deps);
  return {
    home,
    timer,
    storage,
    deps,
    welcome,
    setNow: (ms: number) => {
      nowMs = ms;
    },
  };
}

const box = () => document.querySelector<HTMLElement>(".pk-metre-prompt");
const line = () => document.querySelector<HTMLElement>(".pk-metre-prompt__text");

describe("createMetreHome mount lifecycle", () => {
  it("sync mounts the box into the welcome and shows a prompt", () => {
    const { home, welcome, storage } = makeEnv();
    expect(box()).toBeNull();
    home.sync();
    expect(box()).not.toBeNull();
    expect(welcome.contains(box())).toBe(true);
    expect(home.current?.kind).toBe("prompt");
    expect(line()?.textContent).toBeTruthy();
    const history = JSON.parse(storage.getItem(HISTORY_KEY) || "{}");
    expect(Object.keys(history)).toHaveLength(1);
  });
  it("sync unmounts the box when the welcome is gone", () => {
    const { home, welcome } = makeEnv();
    home.sync();
    expect(box()).not.toBeNull();
    welcome.remove();
    home.sync();
    expect(box()).toBeNull();
    expect(document.querySelector(".pk-metre-prompt")).toBeNull();
  });
  it("show is a no-op before the box is mounted", () => {
    const { home } = makeEnv();
    home.show();
    expect(home.current).toBeNull();
  });
  it("does not mount outside metre mode", () => {
    const { home } = makeEnv({}, { metre: false });
    home.sync();
    expect(box()).toBeNull();
  });
});

describe("createMetreHome render", () => {
  const renderData: PromptsData = {
    categories: [{ id: "koan", en: "Koan", zh: "机锋", user: ["看[[重点]]，好吗？"] }],
  };
  it("wraps keywords in .pk-metre-kw and binds trailing punctuation", () => {
    const { home } = makeEnv({ getPromptsData: () => renderData, isReducedMotion: () => true });
    home.sync();
    const kw = line()?.querySelector(".pk-metre-kw");
    expect(kw?.textContent).toBe("重点");
    expect(kw?.querySelectorAll(".pk-metre-ch")).toHaveLength(2);
    expect(line()?.querySelectorAll(".pk-metre-ch").length).toBeGreaterThan(2);
    const comma = [...line()!.querySelectorAll<HTMLElement>(".pk-metre-ch")].find(
      (node) => node.textContent === "，",
    );
    expect(comma?.parentElement?.dataset.pkNoBreak).toBe("1");
    expect(comma?.parentElement?.style.whiteSpace).toBe("nowrap");
  });
  it("sets aria-label without marks and the kind label from metadata", () => {
    const { home } = makeEnv({ getPromptsData: () => renderData, isReducedMotion: () => true });
    home.sync();
    expect(line()?.getAttribute("aria-label")).toBe("看重点，好吗？");
    const label = document.querySelector<HTMLElement>(".pk-metre-prompt__kind");
    expect(label?.textContent).toBe("Koan");
    expect(label?.title).toContain("顿悟式提问");
    expect(document.querySelector(".pk-metre-tempo")?.textContent).toContain("♩ = 72");
    expect(document.querySelector<HTMLElement>(".pk-metre-prompt__next")?.textContent).toBe(
      "换一句 →",
    );
  });
  it("persists the last festival type and resets it after a prompt", async () => {
    const now = new Date(2026, 9, 1, 9).getTime();
    const rpc = vi.fn(async (method: string) =>
      method === "pinkie.metre.today"
        ? { ok: true, festivals: [{ name: "国庆节", kind: "big" }], season: "autumn" }
        : { ok: true },
    );
    const { home, storage } = makeEnv({
      rpc,
      now: () => now,
      random: () => 0.2,
      isReducedMotion: () => true,
    });
    try {
      await home.refreshToday();
      home.sync();
      expect(home.current?.text).toContain("[[国庆节]]");
      const day = () => JSON.parse(storage.getItem(EGG_KEY)!);
      expect(day()).toMatchObject({
        shown: 1,
        count: 1,
        last: "festival",
        types: { festival: true },
      });
      home.show();
      expect(home.current?.kind).toBe("prompt");
      expect(day().last).toBe("");
      for (let i = 0; i < 5; i++) {
        home.show();
      }
      expect(home.current?.text).toContain("[[国庆节]]");
      expect(day()).toMatchObject({ shown: 7, count: 2, last: "festival" });
    } finally {
      home.destroy();
    }
  });
  it("renders egg text without a category label", () => {
    const { home, storage } = makeEnv({ isReducedMotion: () => true });
    // shown=4, count=0 → 1/5 ≤ 0.3, random 0 < 0.3 → greeting egg
    storage.setItem(
      EGG_KEY,
      JSON.stringify({
        day: new Date(at(10)).toDateString(),
        shown: 4,
        count: 0,
        types: {},
        last: "",
      }),
    );
    storage.setItem(NAME_KEY, "小鹿");
    home.sync();
    expect(home.current?.kind).toBe("egg");
    expect(home.current?.text).toContain("小鹿");
    const label = document.querySelector<HTMLElement>(".pk-metre-prompt__kind");
    expect(label?.hidden).toBe(true);
    expect(label?.textContent).toBe("");
    expect(line()?.textContent).toContain("小鹿");
  });
  it("commits automatic and manual prompts immediately and cancels the previous melody", () => {
    const finishLine = vi.fn();
    const melody = vi.fn();
    let reduce = false;
    const { home, timer } = makeEnv({
      stage: { finishLine, melody },
      isReducedMotion: () => reduce,
      getPromptsData: () => ({
        categories: [{ id: "koan", user: Array.from({ length: 10 }, (_, i) => `提示[[${i}]]`) }],
      }),
    });
    try {
      home.attach();
      timer.runAt(0);
      home.show();
      expect(line()?.textContent).toBe(stripMarks(home.current!.text));
      expect(line()?.getAttribute("aria-label")).toBe(line()?.textContent);
      expect(line()?.classList.contains("is-leave")).toBe(false);
      expect(melody).toHaveBeenLastCalledWith(line(), false);
      const automatic = home.current?.text;
      melody.mockClear();
      const next = box()!.querySelector<HTMLButtonElement>(".pk-metre-prompt__next")!;
      for (let i = 0; i < 6; i++) {
        next.click();
        expect(line()?.textContent).toBe(stripMarks(home.current!.text));
        expect(line()?.getAttribute("aria-label")).toBe(line()?.textContent);
        expect(line()?.classList.contains("is-leave")).toBe(false);
      }
      const final = home.current?.text;
      expect(final).not.toBe(automatic);
      expect(melody).toHaveBeenCalledTimes(6);
      expect(melody).toHaveBeenLastCalledWith(line(), true);
      timer.runAt(220);
      timer.runAt(208);
      expect(line()?.textContent).toBe(stripMarks(final));
      expect(melody).toHaveBeenCalledTimes(6);

      reduce = true;
      window.dispatchEvent(new Event("pinkie:motion-change"));
      next.click();
      expect(line()?.textContent).toBe(line()?.getAttribute("aria-label"));
      expect(line()?.classList.contains("is-enter")).toBe(false);
      expect(melody).toHaveBeenCalledTimes(6);
    } finally {
      home.destroy();
    }
  });
  it("commits the next automatic prompt and aria text in the same normal-motion render", () => {
    const melody = vi.fn();
    const { home, timer } = makeEnv({
      stage: { melody },
      getPromptsData: () => ({
        categories: [{ id: "koan", user: ["初次[[提示]]", "下次[[提示]]"] }],
      }),
    });
    try {
      home.sync();
      const first = home.current?.text;
      home.show(false);
      expect(home.current?.text).not.toBe(first);
      const next = stripMarks(home.current!.text);
      expect(line()?.textContent).toBe(next);
      expect(line()?.getAttribute("aria-label")).toBe(next);
      expect(line()?.querySelector(".pk-metre-kw")?.textContent).toBe("提示");
      expect(line()?.classList.contains("is-leave")).toBe(false);
      expect(line()?.classList.contains("is-enter")).toBe(true);
      expect(melody).toHaveBeenLastCalledWith(line(), false);
      const calls = melody.mock.calls.length;
      timer.runAt(220);
      expect(line()?.textContent).toBe(next);
      expect(melody).toHaveBeenCalledTimes(calls);
    } finally {
      home.destroy();
    }
  });
});

describe("createMetreHome written lines", () => {
  const reply = (lines: string[]) =>
    vi.fn(async (method: string, _params: Record<string, unknown>) =>
      method === "sessions.list"
        ? {
            sessions: [
              { key: "agent:metre:a", label: "支付回调拆分" },
              { key: "agent:main:b", label: "别的模式" },
            ],
          }
        : method === "pinkie.home.lines"
          ? { ok: true, lines }
          : { ok: true },
    );
  it("waits for the written line when there was one last time, and asks with this mode's work only", async () => {
    const rpc = reply(["[[回调]]先拆开，顺序很稳"]);
    const { home, storage } = makeEnv({ rpc, isReducedMotion: () => true });
    storage.setItem(LIVE_KEY, "true");
    home.sync();
    expect(home.current).toBeNull();
    await vi.waitFor(() => expect(home.current?.text).toBe("[[回调]]先拆开，顺序很稳"));
    const asked = rpc.mock.calls.find(([method]) => method === "pinkie.home.lines")?.[1];
    expect(asked).toMatchObject({ mode: "metre", hour: 10, recent: [{ title: "支付回调拆分" }] });
    home.show();
    expect(home.current?.text).not.toBe("[[回调]]先拆开，顺序很稳");
  });
  it("still prefers fresh server-written lines over a same-day calendar fallback", async () => {
    const now = new Date(2026, 9, 1, 9).getTime();
    const rpc = vi.fn(async (method: string) =>
      method === "pinkie.metre.today"
        ? { ok: true, festivals: [{ name: "国庆节", kind: "big" }] }
        : method === "pinkie.home.lines"
          ? { ok: true, lines: ["今天手头的[[事情]]"] }
          : { ok: true, sessions: [] },
    );
    const { home, storage } = makeEnv({ rpc, now: () => now, isReducedMotion: () => true });
    try {
      storage.setItem(LIVE_KEY, "true");
      await home.refreshToday();
      home.sync();
      await vi.waitFor(() => expect(home.current?.text).toBe("今天手头的[[事情]]"));
      expect(JSON.parse(storage.getItem(EGG_KEY)!)).toMatchObject({ shown: 1, count: 0, last: "" });
    } finally {
      home.destroy();
    }
  });
  it("shows the prompt bank at once without one, then the written line at the next change", async () => {
    const { home, storage } = makeEnv({
      rpc: reply(["新写的[[一句]]"]),
      isReducedMotion: () => true,
    });
    home.sync();
    expect(home.current).not.toBeNull();
    await vi.waitFor(() => expect(storage.getItem(LIVE_KEY)).toBe("true"));
    home.show();
    expect(home.current?.text).toBe("新写的[[一句]]");
  });
});

describe("createMetreHome hover pause", () => {
  it("does not rotate while hovering and resumes on leave", () => {
    const data: PromptsData = {
      categories: [{ id: "koan", en: "Koan", zh: "机锋", user: ["第一句", "第二句"] }],
    };
    const { home, timer } = makeEnv({ getPromptsData: () => data, isReducedMotion: () => true });
    home.sync();
    const before = home.current?.text;
    box()!.dispatchEvent(new MouseEvent("mouseenter"));
    timer.run();
    expect(home.current?.text).toBe(before);
    box()!.dispatchEvent(new MouseEvent("mouseleave"));
    timer.run();
    expect(home.current?.text).not.toBe(before);
  });
});

describe("createMetreHome syncTitle", () => {
  function addHeader(name?: string) {
    const header = document.createElement("div");
    header.className = "dashboard-header";
    const aside = document.createElement("aside");
    aside.className = "sidebar";
    const row = document.createElement("div");
    row.className = "sidebar-recent-session sidebar-recent-session--active";
    const label = document.createElement("span");
    label.className = "sidebar-recent-session__name";
    label.textContent = name ?? "侧栏会话";
    visible(label);
    row.append(label);
    aside.append(row);
    document.body.append(header, aside);
    return header;
  }

  it("prefers the engine title when the engine is on", () => {
    const { home } = makeEnv();
    const header = addHeader("侧栏会话");
    document.documentElement.setAttribute("data-pk-engine", "on");
    document.documentElement.dataset.pkEngineTitle = "引擎标题";
    home.syncTitle();
    expect(header.querySelector(".pk-metre-title")?.textContent).toBe("引擎标题");
  });
  it("shows 用量 on /usage and falls back to the sidebar name otherwise", () => {
    const usage = makeEnv({ getPathname: () => "/usage/session" });
    const header = addHeader("侧栏会话");
    usage.home.syncTitle();
    expect(header.querySelector(".pk-metre-title")?.textContent).toBe("用量");

    document.body.innerHTML = '<main class="content"></main>';
    const chat = makeEnv();
    const header2 = addHeader("另一个会话");
    chat.home.syncTitle();
    expect(header2.querySelector(".pk-metre-title")?.textContent).toBe("另一个会话");
  });
  it("removes the title when the header is gone", () => {
    const { home } = makeEnv();
    const header = addHeader("侧栏会话");
    home.syncTitle();
    expect(header.querySelector(".pk-metre-title")).not.toBeNull();
    header.remove();
    home.syncTitle();
    expect(document.querySelector(".pk-metre-title")).toBeNull();
  });
  it("does not show a title on the startup home", () => {
    const { home } = makeEnv();
    const header = addHeader("侧栏会话");
    document.documentElement.setAttribute("data-laolao-startup-home", "1");
    home.syncTitle();
    expect(header.querySelector(".pk-metre-title")).toBeNull();
  });
});

describe("createMetreHome refreshToday", () => {
  it.each(["cached", "late"])(
    "does not reuse a %s result from another session after a failed switch",
    async (order) => {
      let session = "a";
      let finish!: () => void;
      const first = new Promise((resolve) => {
        finish = () => resolve({ ok: true, festivals: ["A"] });
      });
      const rpc = vi
        .fn()
        .mockReturnValueOnce(first)
        .mockRejectedValueOnce(new Error("offline"))
        .mockResolvedValue({ ok: true });
      const { home } = makeEnv({
        rpc,
        getLocationHref: () => "https://example.test/?session=agent:metre:" + session,
      });
      const old = home.refreshToday();
      if (order === "cached") {
        finish();
        await old;
      }
      session = "b";
      await home.refreshToday();
      finish();
      await old;
      await home.refreshToday();
      expect(rpc).toHaveBeenCalledTimes(3);
      expect(rpc).toHaveBeenLastCalledWith("pinkie.metre.today", { sessionKey: "agent:metre:b" });
    },
  );
  it("caches the today payload for 30 minutes per session", async () => {
    const rpc = vi.fn().mockResolvedValue({ ok: true, festivals: [] });
    const { home, setNow } = makeEnv({ rpc });
    await home.refreshToday();
    expect(rpc).toHaveBeenCalledTimes(1);
    expect(rpc.mock.calls[0]).toEqual(["pinkie.metre.today", { sessionKey: "agent:metre:abc" }]);
    setNow(at(10) + 29 * 60_000);
    await home.refreshToday();
    expect(rpc).toHaveBeenCalledTimes(1);
    setNow(at(10) + 31 * 60_000);
    await home.refreshToday();
    expect(rpc).toHaveBeenCalledTimes(2);
  });
  it("swallows rpc failures and does not cache a failed session key", async () => {
    const rpc = vi.fn().mockRejectedValue(new Error("offline"));
    const { home } = makeEnv({ rpc });
    await expect(home.refreshToday()).resolves.toBeUndefined();
    expect(rpc).toHaveBeenCalledTimes(1);
    await home.refreshToday();
    expect(rpc).toHaveBeenCalledTimes(2);
  });
  it("ignores ok:false payloads", async () => {
    const rpc = vi.fn().mockResolvedValue({ ok: false });
    const { home } = makeEnv({ rpc });
    await home.refreshToday();
    await home.refreshToday();
    expect(rpc).toHaveBeenCalledTimes(2);
  });
});

describe("createMetreHome enter / onSwitch", () => {
  it("marks the page as home-entry and lights up on the first frame", () => {
    const lights = vi.fn();
    const melody = vi.fn();
    const { home, timer } = makeEnv({ stage: { lights, melody } });
    home.sync();
    home.enter(false);
    const root = document.documentElement;
    expect(root.getAttribute("data-metre-enter")).toBe("home");
    expect(lights).toHaveBeenCalled();
    expect(line()?.classList.contains("is-wait")).toBe(true);
    timer.runAt(208);
    expect(line()?.classList.contains("is-enter")).toBe(true);
    expect(melody).toHaveBeenCalledWith(line());
    timer.runAt(1700);
    expect(root.hasAttribute("data-metre-enter")).toBe(false);
  });
  it("marks chat-entry when no prompt box is mounted and skips lights", () => {
    const lights = vi.fn();
    const { home } = makeEnv({ stage: { lights } });
    home.enter(false);
    expect(document.documentElement.getAttribute("data-metre-enter")).toBe("chat");
    expect(lights).not.toHaveBeenCalled();
  });
  it("does nothing under reduced motion or outside metre mode", () => {
    const reduced = makeEnv({ isReducedMotion: () => true });
    reduced.home.enter(false);
    expect(document.documentElement.hasAttribute("data-metre-enter")).toBe(false);
    const plain = makeEnv({}, { metre: false });
    plain.home.enter(false);
    expect(document.documentElement.hasAttribute("data-metre-enter")).toBe(false);
  });
  it("hands the switch to the stage when it can turn", () => {
    const turn = vi.fn();
    const { home } = makeEnv({ stage: { turn } });
    home.onSwitch();
    expect(turn).toHaveBeenCalledTimes(1);
    expect(turn.mock.calls[0][0]).toBeDefined();
  });
  it("waits for new chat content before entering on switch", () => {
    const { home, timer } = makeEnv({ stage: {} });
    const thread = document.createElement("div");
    thread.className = "chat-thread";
    const before = document.createElement("div");
    before.className = "chat-group";
    thread.append(before);
    document.body.append(thread);
    home.onSwitch();
    timer.run(); // first wait tick, content unchanged → reschedule
    expect(document.documentElement.hasAttribute("data-metre-enter")).toBe(false);
    const after = document.createElement("div");
    after.className = "chat-group";
    before.replaceWith(after);
    timer.run();
    expect(document.documentElement.getAttribute("data-metre-enter")).toBe("chat");
  });
  it("skips the switch while a transition overlay is present", () => {
    const turn = vi.fn();
    const { home } = makeEnv({ stage: { turn } });
    const overlay = document.createElement("div");
    overlay.className = "pk-metre-transition";
    document.body.append(overlay);
    home.onSwitch();
    expect(turn).not.toHaveBeenCalled();
  });
});

describe("createMetreHome melody cancellation", () => {
  it.each(["pinkie:motion-change", "pinkie:metre-board-open", "pinkie:session-selected"])(
    "%s finishes the current line and cancels a pending entrance melody",
    (event) => {
      const finishLine = vi.fn();
      const melody = vi.fn();
      const turn = vi.fn();
      const stage = { finishLine, melody, turn };
      let reduce = false;
      const { home, timer } = makeEnv({ stage, isReducedMotion: () => reduce });
      try {
        home.attach();
        timer.runAt(0);
        home.enter(false);
        expect(line()?.classList.contains("is-wait")).toBe(true);
        finishLine.mockClear();
        melody.mockClear();
        if (event === "pinkie:motion-change") {
          reduce = true;
        }
        window.dispatchEvent(new Event(event));
        expect(finishLine).toHaveBeenCalledTimes(1);
        expect(line()?.classList.contains("is-wait")).toBe(false);
        timer.runAt(208);
        timer.runAt(417);
        expect(melody).not.toHaveBeenCalled();
      } finally {
        home.destroy();
      }
    },
  );

  it.each([false, true])(
    "releases ownership once when a mounted welcome is removed (prompt detached first: %s)",
    (detachPrompt) => {
      const finishLine = vi.fn();
      const stage = { finishLine };
      const { home, welcome } = makeEnv({ stage });
      try {
        home.sync();
        finishLine.mockClear();
        if (detachPrompt) {
          box()?.remove();
        }
        welcome.remove();
        home.sync();
        expect(finishLine).toHaveBeenCalledTimes(1);
        home.sync();
        home.sync();
        expect(finishLine).toHaveBeenCalledTimes(1);
      } finally {
        home.destroy();
      }
    },
  );

  it("does not interrupt unrelated animation in another mode without a prompt", () => {
    const finishLine = vi.fn();
    const stage = { finishLine };
    const { home, timer } = makeEnv({ stage, isReducedMotion: () => true }, { metre: false });
    try {
      home.attach();
      timer.runAt(0);
      home.sync();
      for (const event of [
        "pinkie:motion-change",
        "pinkie:metre-board-open",
        "pinkie:session-selected",
      ]) {
        window.dispatchEvent(new Event(event));
      }
      timer.runAt(0);
      expect(finishLine).not.toHaveBeenCalled();
    } finally {
      home.destroy();
    }
  });

  it("does not cancel entrance melody when the motion event leaves motion enabled", () => {
    const finishLine = vi.fn();
    const melody = vi.fn();
    const stage = { finishLine, melody };
    const { home, timer } = makeEnv({ stage });
    try {
      home.attach();
      timer.runAt(0);
      home.enter(false);
      finishLine.mockClear();
      melody.mockClear();
      window.dispatchEvent(new Event("pinkie:motion-change"));
      expect(finishLine).not.toHaveBeenCalled();
      expect(line()?.classList.contains("is-wait")).toBe(true);
      timer.runAt(208);
      timer.runAt(417);
      expect(melody).toHaveBeenCalledTimes(1);
      expect(line()?.classList.contains("is-wait")).toBe(false);
    } finally {
      home.destroy();
    }
  });

  it("does not restart an automatic melody or change its committed text after board open", () => {
    const finishLine = vi.fn();
    const melody = vi.fn();
    const stage = { finishLine, melody };
    const { home, timer } = makeEnv({ stage });
    try {
      home.attach();
      timer.runAt(0);
      home.show();
      const latest = line()?.textContent;
      expect(latest).toBe(stripMarks(home.current!.text));
      expect(line()?.getAttribute("aria-label")).toBe(latest);
      expect(line()?.classList.contains("is-leave")).toBe(false);
      expect(melody).toHaveBeenLastCalledWith(line(), false);
      finishLine.mockClear();
      melody.mockClear();
      window.dispatchEvent(new Event("pinkie:metre-board-open"));
      expect(finishLine).toHaveBeenCalledTimes(1);
      timer.runAt(220);
      timer.runAt(208);
      timer.runAt(417);
      expect(melody).not.toHaveBeenCalled();
      expect(line()?.classList.contains("is-leave")).toBe(false);
      expect(line()?.classList.contains("is-enter")).toBe(false);
      expect(line()?.textContent).toBe(latest);
    } finally {
      home.destroy();
    }
  });

  it.each(["hidden", "detached", "different mode", "reduced motion"])(
    "never starts an entrance melody when the line becomes %s before the timer fires",
    (change) => {
      const melody = vi.fn();
      const stage = { melody };
      let reduce = false;
      const { home, timer, welcome } = makeEnv({ stage, isReducedMotion: () => reduce });
      const hidden = vi.spyOn(document, "hidden", "get");
      try {
        home.sync();
        home.enter(false);
        melody.mockClear();
        if (change === "hidden") {
          hidden.mockReturnValue(true);
        } else if (change === "detached") {
          welcome.remove();
        } else if (change === "different mode") {
          document.documentElement.setAttribute("data-laolao-mode", "chat");
        } else {
          reduce = true;
        }
        timer.runAt(208);
        timer.runAt(417);
        expect(melody).not.toHaveBeenCalled();
      } finally {
        hidden.mockRestore();
        home.destroy();
      }
    },
  );
});

describe("createMetreHome attach / detach / destroy", () => {
  it("attach registers listeners and detach removes them all", () => {
    const { home } = makeEnv();
    const add = vi.spyOn(window, "addEventListener");
    const remove = vi.spyOn(window, "removeEventListener");
    const docAdd = vi.spyOn(document, "addEventListener");
    const docRemove = vi.spyOn(document, "removeEventListener");
    home.attach();
    expect(add).toHaveBeenCalledWith("pinkie:metre-sweep", expect.any(Function));
    expect(add).toHaveBeenCalledWith("pinkie:session-selected", expect.any(Function));
    expect(add).toHaveBeenCalledWith("laolao:modechange", expect.any(Function));
    expect(add).toHaveBeenCalledWith("laolao:sessions-changed", expect.any(Function));
    expect(docAdd).toHaveBeenCalledWith("visibilitychange", expect.any(Function));
    home.detach();
    expect(remove).toHaveBeenCalledWith("pinkie:metre-sweep", expect.any(Function));
    expect(remove).toHaveBeenCalledWith("pinkie:session-selected", expect.any(Function));
    expect(remove).toHaveBeenCalledWith("laolao:modechange", expect.any(Function));
    expect(remove).toHaveBeenCalledWith("laolao:sessions-changed", expect.any(Function));
    expect(docRemove).toHaveBeenCalledWith("visibilitychange", expect.any(Function));
    add.mockRestore();
    remove.mockRestore();
    docAdd.mockRestore();
    docRemove.mockRestore();
  });
  it("attach mounts the observer and detach disconnects it", () => {
    const disconnect = vi.fn();
    const observeDom = vi.fn().mockReturnValue({ disconnect });
    const { home } = makeEnv({ observeDom });
    home.attach();
    expect(observeDom).toHaveBeenCalledTimes(1);
    home.detach();
    expect(disconnect).toHaveBeenCalledTimes(1);
  });
  it("a mutation of the welcome triggers a queued sync", () => {
    let callback: ((records: MutationRecord[]) => void) | null = null;
    const observeDom = vi.fn((cb: (records: MutationRecord[]) => void) => {
      callback = cb;
      return { disconnect: vi.fn() };
    });
    const { home, welcome: initial, timer } = makeEnv({ observeDom });
    initial.remove();
    home.attach();
    timer.run(); // flush the initial queued sync
    expect(box()).toBeNull();
    const welcome = document.createElement("div");
    welcome.className = "agent-chat__welcome";
    visible(welcome);
    document.body.append(welcome);
    callback!([
      {
        type: "childList",
        addedNodes: [welcome],
        removedNodes: [],
        target: document.body,
      } as unknown as MutationRecord,
    ]);
    timer.run();
    expect(box()?.parentElement).toBe(welcome);
  });
  it("attach dims the startup home until the first frame arrives", () => {
    const session = makeStorage();
    // 没有欢迎页时，sync 会主动撤掉等待中的压暗
    const { home, timer } = makeEnv({ sessionStorage: session }, { metre: false });
    home.attach();
    expect(document.documentElement.getAttribute("data-metre-enter")).toBe("wait");
    timer.run();
    expect(document.documentElement.hasAttribute("data-metre-enter")).toBe(false);
  });
  it("attach skips the startup dim once the home was seen", () => {
    const session = makeStorage();
    session.setItem("laolao:startup-home-seen", "1");
    const { home } = makeEnv({ sessionStorage: session });
    home.attach();
    expect(document.documentElement.hasAttribute("data-metre-enter")).toBe(false);
  });
  it("resumes prompt rotation on a newly mounted welcome after leaving while hovered", () => {
    const { home, welcome, timer } = makeEnv({ isReducedMotion: () => true });
    home.sync();
    expect(box()).not.toBeNull();
    box()!.dispatchEvent(new MouseEvent("mouseenter"));
    welcome.remove();
    home.sync();
    expect(timer.size()).toBe(0);
    const replacement = visible(document.createElement("div"));
    replacement.className = "agent-chat__welcome";
    document.body.append(replacement);
    home.sync();
    expect(box()?.parentElement).toBe(replacement);
    expect(timer.size()).toBeGreaterThan(0);
    home.destroy();
  });

  it("does not remount a queued initial welcome after its owner is destroyed", () => {
    const { home, timer } = makeEnv({ isReducedMotion: () => true });
    home.attach();
    expect(timer.size()).toBe(1);
    home.destroy();
    timer.run();
    expect(box()).toBeNull();
    expect(home.current).toBeNull();
    expect(timer.size()).toBe(0);
  });

  it("destroy removes the box, title and timers", () => {
    const { home, storage } = makeEnv();
    home.sync();
    expect(box()).not.toBeNull();
    home.destroy();
    expect(box()).toBeNull();
    expect(home.current).toBeNull();
    expect(document.querySelector(".pk-metre-title")).toBeNull();
    void storage;
  });
});
