import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  buildLightsLayout,
  buildStaveRows,
  classifyLightsPixels,
  clamp,
  createMetreStageFx,
  easeOut,
  EIGHTH_MS,
  groupMelodyChars,
  isDarkTheme,
  isLowBand,
  isMetreMode,
  lampPop,
  LIGHTS_DURATION_MS,
  lightFactor,
  melodySpeed,
  melodyWordTiming,
  mixChannel,
  parseRgbTriplet,
  PODIUM_AT_MS,
  poolFactor,
  seededRandom,
  softWall,
  THIRTYSECOND_MS,
  turnFrame,
  turnPalette,
  TURN_DURATION_MS,
  TURN_MAX_PIXELS,
  TURN_RAPID_WINDOW_MS,
  TURN_REAL_DURATION_MS,
  type MetreStageFxOptions,
} from "./metre-stagefx.ts";

function setMetre(on: boolean): void {
  if (on) {
    document.documentElement.setAttribute("data-laolao-mode", "metre");
  } else {
    document.documentElement.removeAttribute("data-laolao-mode");
  }
}

// jsdom's Web Animations support is absent — or, in newer jsdom, present
// only as a non-function stub *own property on `HTMLElement.prototype`*,
// which shadows anything polyfilled on `Element.prototype`. Production code
// calls `.animate()` on freshly created `<span>` clones inside `melody()`
// that the tests never touch directly, so patch the prototype actually in
// those clones' lookup chain. The return value is never used by production
// code.
if (typeof HTMLElement.prototype.animate !== "function") {
  HTMLElement.prototype.animate = vi.fn(() => ({}) as Animation);
}

function createFakeRaf() {
  let nextId = 1;
  const queue = new Map<number, () => void>();
  return {
    requestAnimationFrame: (cb: () => void): number => {
      const id = nextId;
      nextId += 1;
      queue.set(id, cb);
      return id;
    },
    step(): number {
      const entries = [...queue.entries()];
      queue.clear();
      for (const [, cb] of entries) {
        cb();
      }
      return entries.length;
    },
    pendingCount(): number {
      return queue.size;
    },
  };
}

function createMock2DContext(
  overrides: Partial<CanvasRenderingContext2D> = {},
): CanvasRenderingContext2D {
  const gradient = { addColorStop: vi.fn() };
  return {
    setTransform: vi.fn(),
    clearRect: vi.fn(),
    fillRect: vi.fn(),
    drawImage: vi.fn(),
    createRadialGradient: vi.fn(() => gradient),
    createLinearGradient: vi.fn(() => gradient),
    getImageData: vi.fn(() => ({ data: new Uint8ClampedArray(4) })),
    putImageData: vi.fn(),
    globalAlpha: 1,
    fillStyle: "",
    imageSmoothingEnabled: true,
    ...overrides,
  } as unknown as CanvasRenderingContext2D;
}

let listenersController: AbortController;

beforeEach(() => {
  listenersController = new AbortController();
  document.documentElement.removeAttribute("data-laolao-mode");
  document.documentElement.removeAttribute("data-theme");
  document.documentElement.removeAttribute("data-pinkie-night");
  document.documentElement.removeAttribute("data-metre-band-low");
  document.documentElement.removeAttribute("data-pinkie-reduce-motion");
});

afterEach(() => {
  listenersController.abort();
  document.body.innerHTML = "";
  document.documentElement.removeAttribute("data-laolao-mode");
  document.documentElement.removeAttribute("data-theme");
  document.documentElement.removeAttribute("data-pinkie-night");
  document.documentElement.removeAttribute("data-metre-band-low");
  document.documentElement.removeAttribute("data-pinkie-reduce-motion");
  delete (window as unknown as Record<string, unknown>).Pinkie;
  vi.restoreAllMocks();
});

describe("clamp / easeOut / seededRandom（纯函数）", () => {
  it("clamp 夹在默认 [0,1] 区间", () => {
    expect(clamp(-5)).toBe(0);
    expect(clamp(5)).toBe(1);
    expect(clamp(0.4)).toBe(0.4);
  });

  it("clamp 支持自定义区间", () => {
    expect(clamp(300, 0, 255)).toBe(255);
    expect(clamp(-10, 0, 255)).toBe(0);
  });

  it("easeOut 在 0 和 1 处为恒等", () => {
    expect(easeOut(0)).toBe(0);
    expect(easeOut(1)).toBe(1);
  });

  it("seededRandom 对同一 (index, salt) 是确定性的", () => {
    const a = seededRandom(3, 1);
    const b = seededRandom(3, 1);
    expect(a).toBe(b);
    expect(a).toBeGreaterThanOrEqual(0);
    expect(a).toBeLessThan(1);
  });

  it("seededRandom 对不同 salt 给出不同结果", () => {
    expect(seededRandom(3, 1)).not.toBe(seededRandom(3, 13));
  });
});

describe("isMetreMode / isDarkTheme / isLowBand（纯函数，读 DOM 属性）", () => {
  it("data-laolao-mode=metre 时返回 true", () => {
    setMetre(true);
    expect(isMetreMode(document)).toBe(true);
  });

  it("未设置或为其它模式时返回 false", () => {
    expect(isMetreMode(document)).toBe(false);
    document.documentElement.setAttribute("data-laolao-mode", "chat");
    expect(isMetreMode(document)).toBe(false);
  });

  it("isDarkTheme 识别 data-theme=dark 或 data-pinkie-night", () => {
    expect(isDarkTheme(document)).toBe(false);
    document.documentElement.setAttribute("data-theme", "dark");
    expect(isDarkTheme(document)).toBe(true);
    document.documentElement.removeAttribute("data-theme");
    document.documentElement.setAttribute("data-pinkie-night", "");
    expect(isDarkTheme(document)).toBe(true);
  });

  it("isLowBand 识别 data-metre-band-low", () => {
    expect(isLowBand(document)).toBe(false);
    document.documentElement.setAttribute("data-metre-band-low", "");
    expect(isLowBand(document)).toBe(true);
  });
});

describe("parseRgbTriplet（纯函数）", () => {
  it("解析 rgb()/rgba() 字符串的前三个数字", () => {
    expect(parseRgbTriplet("rgb(247, 246, 243)")).toEqual([247, 246, 243]);
    expect(parseRgbTriplet("rgba(1.5, 2, 3, 0.5)")).toEqual([1.5, 2, 3]);
  });

  it("输入不含三个数字时返回 null", () => {
    expect(parseRgbTriplet("transparent")).toBeNull();
    expect(parseRgbTriplet(null)).toBeNull();
    expect(parseRgbTriplet(undefined)).toBeNull();
  });
});

describe("turnPalette（纯函数，换页调色板）", () => {
  it("日间与夜间调色板的纸色不同", () => {
    expect(turnPalette(false).paper).toBe("#F5F2EB");
    expect(turnPalette(true).paper).toBe("#1F2230");
  });
});

describe("buildStaveRows（纯函数，五线谱行布局）", () => {
  it("第一行在 40px，按 112px 步进，且不超过底部边距", () => {
    const rows = buildStaveRows(400);
    expect(rows[0]).toBe(40);
    expect(rows[1]).toBe(152);
    for (const y of rows) {
      expect(y + 4 * 8).toBeLessThan(400 - 16);
    }
  });

  it("过矮的高度产生空数组", () => {
    expect(buildStaveRows(50)).toEqual([]);
  });
});

describe("turnFrame（纯函数，换页逐帧状态）", () => {
  it("t=0 时只显示旧页贴图，角度为 0", () => {
    const frame = turnFrame(0, 300);
    expect(frame.turning).toBe(false);
    expect(frame.sheetAlpha).toBe(0);
    expect(frame.angle).toBe(0);
    expect(frame.edgeX).toBe(300);
  });

  it("t=90 时翻页开始", () => {
    const frame = turnFrame(90, 300);
    expect(frame.turning).toBe(true);
    expect(frame.turnProgress).toBe(0);
  });

  it("t=430 时翻页进度到 1，角度为 PI/2", () => {
    const frame = turnFrame(430, 300);
    expect(frame.turnProgress).toBe(1);
    expect(frame.angle).toBeCloseTo(Math.PI / 2, 5);
    expect(frame.edgeX).toBeCloseTo(0, 5);
  });

  it("t>=380 时开始画小节线，t>=500 时整体开始淡出", () => {
    expect(turnFrame(379, 300).showBar).toBe(false);
    expect(turnFrame(380, 300).showBar).toBe(true);
    expect(turnFrame(499, 300).overallAlpha).toBe(1);
    expect(turnFrame(540, 300).overallAlpha).toBeCloseTo(0.5, 5);
    expect(turnFrame(580, 300).overallAlpha).toBe(0);
  });

  it("TURN_DURATION_MS 覆盖淡出结束的时间点", () => {
    expect(TURN_DURATION_MS).toBe(580);
  });
});

describe("buildLightsLayout / classifyLightsPixels（纯函数，灯光布局）", () => {
  it("8 个地灯中与指挥台过近的会被跳过，并追加指挥台灯", () => {
    const { lamps } = buildLightsLayout({ cols: 80, rows: 40, floorY: 20, podiumX: 40 });
    // cols*0.08 = 6.4；第 4 个地灯中心 x=(4.5/8)*80=45，|45-40|=5 < 6.4，应被跳过
    const floorLampXs = lamps.slice(0, -1).map((l) => l.x);
    expect(floorLampXs.some((x) => Math.abs(x - 45) < 1e-6)).toBe(false);
    const podiumLamp = lamps[lamps.length - 1];
    expect(podiumLamp.x).toBe(40);
    expect(podiumLamp.at).toBe(PODIUM_AT_MS);
  });

  it("地灯的点亮时间按三十二分音符递增", () => {
    const { lamps } = buildLightsLayout({ cols: 80, rows: 40, floorY: 20, podiumX: -1000 });
    const floorLamps = lamps.slice(0, -1);
    expect(floorLamps).toHaveLength(8);
    floorLamps.forEach((lamp, k) => {
      expect(lamp.at).toBeCloseTo(EIGHTH_MS + k * THIRTYSECOND_MS, 5);
    });
  });

  it("classifyLightsPixels 把地板以上归为墙面区（zone=0），地板以下归为灯区（zone=1）", () => {
    const { lamps } = buildLightsLayout({ cols: 10, rows: 10, floorY: 6, podiumX: 5 });
    const { zone, near, dist } = classifyLightsPixels(10, 10, 6, lamps);
    expect(zone[0]).toBe(0); // (x=0, y=0): y=0 < floorY
    expect(zone[7 * 10 + 5]).toBe(1); // (x=5, y=7): y=7 >= floorY
    // 地板上每个像素都应归到某个合法灯的索引，且 dist 非负
    const p = 7 * 10 + 5;
    expect(near[p]).toBeGreaterThanOrEqual(0);
    expect(near[p]).toBeLessThan(lamps.length);
    expect(dist[p]).toBeGreaterThanOrEqual(0);
  });
});

describe("softWall / lampPop / poolFactor / mixChannel / lightFactor（纯函数）", () => {
  it("softWall 按墙面扫过的时间差分三档，之前是地板关闭电平", () => {
    expect(softWall(-5)).toBeCloseTo(0.12, 5);
    expect(softWall(10)).toBe(0.4);
    expect(softWall(100)).toBe(0.75);
    expect(softWall(200)).toBe(1);
  });

  it("lampPop 在灯刚亮时先冲一下再回稳", () => {
    expect(lampPop(-1)).toBe(0);
    expect(lampPop(10)).toBe(0.6);
    expect(lampPop(100)).toBe(1.25);
    expect(lampPop(200)).toBe(1);
  });

  it("poolFactor 按距离分三档光圈", () => {
    expect(poolFactor(0.2)).toBe(1);
    expect(poolFactor(0.6)).toBe(0.62);
    expect(poolFactor(0.9)).toBe(0.34);
    expect(poolFactor(1.5)).toBe(0);
  });

  it("mixChannel 在背景色与前景色之间按 factor 插值并夹在 [0,255]", () => {
    expect(mixChannel(255, 0, 0)).toBe(0);
    expect(mixChannel(255, 0, 1)).toBe(255);
    expect(mixChannel(255, 0, 0.5)).toBe(127.5);
  });

  it("lightFactor 墙面区走 softWall，灯区走指挥台/光圈逻辑", () => {
    expect(
      lightFactor({ inZone: false, elapsedMs: 500, wallAt: 1000, poolDist: 0, lampAt: 0 }),
    ).toBeCloseTo(0.12, 5);
    const lit = lightFactor({
      inZone: true,
      elapsedMs: PODIUM_AT_MS + 60 + 240,
      wallAt: 0,
      poolDist: 2,
      lampAt: 0,
    });
    expect(lit).toBe(1);
  });
});

describe("groupMelodyChars（纯函数，引导语分词）", () => {
  function chars(
    text: string,
    keywordRanges: Array<[number, number]> = [],
  ): { text: string; keywordGroup: unknown }[] {
    return [...text].map((ch, i) => {
      const group = keywordRanges.find(([a, b]) => i >= a && i < b);
      return { text: ch, keywordGroup: group ? `kw-${group[0]}` : null };
    });
  }

  it("按标点切词", () => {
    const words = groupMelodyChars(chars("你好，世界"));
    expect(words.map((w) => w.map((c) => c.text).join(""))).toEqual(["你好，", "世界"]);
  });

  it("关键词包裹的连续字符始终合并为一个词，不受长度/标点规则影响", () => {
    const words = groupMelodyChars(chars("开启Metre模式", [[2, 7]]));
    const joined = words.map((w) => w.map((c) => c.text).join(""));
    expect(joined).toContain("Metre");
  });

  it("空输入返回空数组", () => {
    expect(groupMelodyChars([])).toEqual([]);
  });
});

describe("melodyWordTiming（纯函数，逐词下落时间轴）", () => {
  it("appear 随 index 递增，settle = land + 90 = fall + 280", () => {
    const random = () => 0.5;
    const t0 = melodyWordTiming(0, 5, random);
    const t1 = melodyWordTiming(1, 5, random);
    expect(t1.appear).toBeGreaterThan(t0.appear);
    expect(t0.settle).toBe(t0.land + 90);
    expect(t0.land).toBe(t0.fall + 190);
  });

  it("y 的大小由 random(index, 13) 决定，且始终为负（向上）；quick 档位步幅更小且速度缩放更快", () => {
    const normal = melodyWordTiming(2, 5, () => 0, false);
    const quick = melodyWordTiming(2, 5, () => 0, true);
    expect(normal.y).toBe(-5);
    expect(quick.y).toBe(-2);
    expect(melodySpeed(5, true)).toBeLessThan(melodySpeed(5, false));
  });
});

function createOptions(overrides: Partial<MetreStageFxOptions> = {}): MetreStageFxOptions {
  return {
    document,
    window,
    now: () => 0,
    isReducedMotion: () => false,
    devicePixelRatio: () => 1,
    random: () => 0.5,
    signal: listenersController.signal,
    ...overrides,
  };
}

describe("createMetreStageFx().turn（画布换页动效）", () => {
  it("非 Metre 模式下不创建任何画布", async () => {
    const fx = createMetreStageFx(createOptions());
    await fx.turn({ left: 0, top: 0, width: 200, height: 200 });
    expect(document.querySelector("canvas.pk-metre-turn")).toBeNull();
  });

  it("减少动态效果时不创建画布", async () => {
    setMetre(true);
    const fx = createMetreStageFx(createOptions({ isReducedMotion: () => true }));
    await fx.turn({ left: 0, top: 0, width: 200, height: 200 });
    expect(document.querySelector("canvas.pk-metre-turn")).toBeNull();
  });

  it("矩形过小（宽 < 80 或高 < 90）或页面隐藏时不创建画布", async () => {
    setMetre(true);
    vi.spyOn(document, "hidden", "get").mockReturnValue(false);
    const fx = createMetreStageFx(createOptions());
    await fx.turn({ left: 0, top: 0, width: 40, height: 120 });
    await fx.turn({ left: 0, top: 0, width: 120, height: 85 });
    expect(document.querySelector("canvas.pk-metre-turn")).toBeNull();

    vi.spyOn(document, "hidden", "get").mockReturnValue(true);
    await fx.turn({ left: 0, top: 0, width: 300, height: 300 });
    expect(document.querySelector("canvas.pk-metre-turn")).toBeNull();
  });

  it("Metre 模式下按 320ms 实际时长运行到底后移除画布，并按像素预算限制 DPR", async () => {
    setMetre(true);
    vi.spyOn(document, "hidden", "get").mockReturnValue(false);
    const fakeRaf = createFakeRaf();
    let elapsed = 0;
    const ctx = createMock2DContext();
    const originalCreateElement = document.createElement.bind(document);
    const createElementSpy = vi
      .spyOn(document, "createElement")
      .mockImplementation((tag: string) => {
        const el = originalCreateElement(tag);
        if (tag === "canvas") {
          (el as HTMLCanvasElement).getContext = vi.fn(
            () => ctx,
          ) as unknown as HTMLCanvasElement["getContext"];
        }
        return el;
      });
    const fx = createMetreStageFx(
      createOptions({
        now: () => elapsed,
        devicePixelRatio: () => 2,
        requestAnimationFrame: fakeRaf.requestAnimationFrame,
      }),
    );
    // 1600 * 1000 = 1_600_000 CSS px -> DPR 2 would be 6.4M px, capped by sqrt(2.2M / 1.6M) ~= 1.1726.
    const turnPromise = fx.turn({ left: 0, top: 0, width: 1600, height: 1000 });
    const cv = document.querySelector<HTMLCanvasElement>("canvas.pk-metre-turn")!;
    expect(cv).not.toBeNull();
    expect(cv.width * cv.height).toBeLessThanOrEqual(TURN_MAX_PIXELS + 5000);
    expect(cv.width).toBeLessThan(1600 * 2);

    // 320ms completes the turn (shortened from 580ms).
    elapsed = TURN_REAL_DURATION_MS;
    fakeRaf.step();
    await Promise.resolve();
    await turnPromise;
    expect(document.querySelector("canvas.pk-metre-turn")).toBeNull();
    createElementSpy.mockRestore();
  });

  it("打断进行中的翻谱不叠新页（即使时间已超 360ms），且 360ms 内连切也被抑制", async () => {
    setMetre(true);
    vi.spyOn(document, "hidden", "get").mockReturnValue(false);
    const fakeRaf = createFakeRaf();
    let elapsed = 1000;
    const ctx = createMock2DContext();
    const originalCreateElement = document.createElement.bind(document);
    vi.spyOn(document, "createElement").mockImplementation((tag: string) => {
      const el = originalCreateElement(tag);
      if (tag === "canvas") {
        (el as HTMLCanvasElement).getContext = vi.fn(
          () => ctx,
        ) as unknown as HTMLCanvasElement["getContext"];
      }
      return el;
    });
    const fx = createMetreStageFx(
      createOptions({
        now: () => elapsed,
        requestAnimationFrame: fakeRaf.requestAnimationFrame,
      }),
    );
    const first = fx.turn({ left: 0, top: 0, width: 300, height: 300 });
    expect(document.querySelectorAll("canvas.pk-metre-turn")).toHaveLength(1);

    // Even if drawing the first frame stalled past 360ms, interrupting an active turn suppresses starting a second turn.
    elapsed += 500;
    const second = fx.turn({ left: 0, top: 0, width: 300, height: 300 });
    expect(document.querySelectorAll("canvas.pk-metre-turn")).toHaveLength(0);

    // Rapid follow-up within 360ms is also suppressed.
    elapsed += TURN_RAPID_WINDOW_MS - 10;
    const third = fx.turn({ left: 0, top: 0, width: 300, height: 300 });
    expect(document.querySelectorAll("canvas.pk-metre-turn")).toHaveLength(0);

    // After >= 360ms with no turn in flight, a new turn is allowed and pointerdown settles it.
    elapsed += TURN_RAPID_WINDOW_MS;
    const fourth = fx.turn({ left: 0, top: 0, width: 300, height: 300 });
    expect(document.querySelectorAll("canvas.pk-metre-turn")).toHaveLength(1);
    document.dispatchEvent(new Event("pointerdown"));
    expect(document.querySelectorAll("canvas.pk-metre-turn")).toHaveLength(0);

    for (let i = 0; i < 4 && fakeRaf.pendingCount() > 0; i += 1) {
      fakeRaf.step();
      await Promise.resolve();
    }
    await Promise.all([first, second, third, fourth]);
  });
});

describe("createMetreStageFx().lowStaff（矮画带，同步、无降级）", () => {
  it("on=true 时在 canvas 后插入一次 .pk-metre-lowstaff，并同步其 left/width", () => {
    const canvas = document.createElement("div");
    canvas.style.left = "10px";
    canvas.style.width = "300px";
    const parent = document.createElement("div");
    parent.append(canvas);
    document.body.append(parent);

    const fx = createMetreStageFx(createOptions());
    fx.lowStaff(canvas, true);
    const staff = parent.querySelector(".pk-metre-lowstaff") as HTMLElement | null;
    expect(staff).not.toBeNull();
    expect(staff?.style.left).toBe("10px");
    expect(staff?.style.width).toBe("300px");

    canvas.style.left = "20px";
    fx.lowStaff(canvas, true);
    expect(parent.querySelectorAll(".pk-metre-lowstaff")).toHaveLength(1);
    expect(staff?.style.left).toBe("20px");
  });

  it("on=false 时移除已存在的条带", () => {
    const canvas = document.createElement("div");
    const parent = document.createElement("div");
    parent.append(canvas);
    document.body.append(parent);

    const fx = createMetreStageFx(createOptions());
    fx.lowStaff(canvas, true);
    expect(parent.querySelector(".pk-metre-lowstaff")).not.toBeNull();
    fx.lowStaff(canvas, false);
    expect(parent.querySelector(".pk-metre-lowstaff")).toBeNull();
  });

  it("canvas 为空时不抛异常", () => {
    const fx = createMetreStageFx(createOptions());
    expect(() => fx.lowStaff(null, true)).not.toThrow();
    expect(() => fx.lowStaff(undefined, false)).not.toThrow();
  });
});

describe("createMetreStageFx().melody（引导语逐词动效，同步排程部分）", () => {
  it("非 Metre 模式或减少动态效果时直接跳过", () => {
    const line = document.createElement("div");
    line.innerHTML = '<span class="pk-metre-ch">你</span>';
    document.body.append(line);

    const fx = createMetreStageFx(createOptions());
    fx.melody(line);
    expect(line.classList.contains("is-sung")).toBe(false);

    setMetre(true);
    const fxReduced = createMetreStageFx(createOptions({ isReducedMotion: () => true }));
    fxReduced.melody(line);
    expect(line.classList.contains("is-sung")).toBe(false);
  });

  it("没有 .pk-metre-ch 子元素时直接跳过", () => {
    setMetre(true);
    const line = document.createElement("div");
    line.textContent = "没有拆字的行";
    document.body.append(line);

    const fx = createMetreStageFx(createOptions());
    fx.melody(line);
    expect(line.classList.contains("is-sung")).toBe(false);
  });

  it("Metre 模式下隐藏原行并创建飞字层，支持 finishLine 与 settle 事件打断", () => {
    setMetre(true);
    vi.spyOn(document, "hidden", "get").mockReturnValue(false);
    const line = document.createElement("div");
    line.innerHTML = '<span class="pk-metre-ch">你</span><span class="pk-metre-ch">好</span>';
    document.body.append(line);
    for (const ch of line.querySelectorAll("span")) {
      vi.spyOn(ch, "getBoundingClientRect").mockReturnValue({
        left: 0,
        top: 0,
        width: 10,
        height: 10,
        right: 10,
        bottom: 10,
        x: 0,
        y: 0,
        toJSON: () => ({}),
      });
      (ch as HTMLElement).animate = vi.fn() as unknown as HTMLElement["animate"];
    }

    const fx = createMetreStageFx(createOptions());
    fx.melody(line);

    expect(line.classList.contains("is-sung")).toBe(true);
    expect(line.style.visibility).toBe("hidden");
    expect(document.querySelector(".pk-metre-fly")).not.toBeNull();

    fx.finishLine();
    expect(line.style.visibility).toBe("");
    expect(document.querySelector(".pk-metre-fly")).toBeNull();

    // Settled on laolao:modechange and pinkie:motion-change when reduced motion activates.
    fx.melody(line, true);
    expect(document.querySelector(".pk-metre-fly")).not.toBeNull();
    window.dispatchEvent(new Event("laolao:modechange"));
    expect(document.querySelector(".pk-metre-fly")).toBeNull();
    expect(line.style.visibility).toBe("");
  });

  it("重复调用会清掉上一次的飞字层，减弱动效事件立即结算", () => {
    setMetre(true);
    vi.spyOn(document, "hidden", "get").mockReturnValue(false);
    const line = document.createElement("div");
    line.innerHTML = '<span class="pk-metre-ch">你</span>';
    document.body.append(line);
    const ch = line.querySelector("span") as HTMLElement;
    vi.spyOn(ch, "getBoundingClientRect").mockReturnValue({
      left: 0,
      top: 0,
      width: 10,
      height: 10,
      right: 10,
      bottom: 10,
      x: 0,
      y: 0,
      toJSON: () => ({}),
    });
    ch.animate = vi.fn() as unknown as HTMLElement["animate"];

    let reduced = false;
    const fx = createMetreStageFx(createOptions({ isReducedMotion: () => reduced }));
    fx.melody(line);
    fx.melody(line);
    expect(document.querySelectorAll(".pk-metre-fly")).toHaveLength(1);

    reduced = true;
    window.dispatchEvent(new CustomEvent("pinkie:motion-change", { detail: { reduce: true } }));
    expect(document.querySelectorAll(".pk-metre-fly")).toHaveLength(0);
    expect(line.style.visibility).toBe("");
  });

  it("quick=true 时动画时长与定时结算都按快速档缩放", () => {
    setMetre(true);
    vi.spyOn(document, "hidden", "get").mockReturnValue(false);
    const line = document.createElement("div");
    line.innerHTML = Array.from(
      { length: 12 },
      (_, i) => `<span class="pk-metre-ch">${i}</span>`,
    ).join("");
    document.body.append(line);
    for (const ch of line.querySelectorAll("span")) {
      vi.spyOn(ch, "getBoundingClientRect").mockReturnValue({
        left: 0,
        top: 0,
        width: 10,
        height: 10,
        right: 10,
        bottom: 10,
        x: 0,
        y: 0,
        toJSON: () => ({}),
      });
    }
    const animateSpy = vi.spyOn(HTMLElement.prototype, "animate").mockReturnValue({} as Animation);
    const scheduled: number[] = [];
    const fx = createMetreStageFx(
      createOptions({
        setTimeout: (_cb, ms) => {
          scheduled.push(ms);
          return scheduled.length;
        },
        clearTimeout: () => {},
      }),
    );

    fx.melody(line, false);
    const normalDuration = (animateSpy.mock.calls[0]?.[1] as KeyframeAnimationOptions)
      ?.duration as number;
    const normalTimer = scheduled[0]!;

    animateSpy.mockClear();
    fx.melody(line, true);
    const quickDuration = (animateSpy.mock.calls[0]?.[1] as KeyframeAnimationOptions)
      ?.duration as number;
    const quickTimer = scheduled[1]!;

    expect(quickDuration).toBeLessThan(normalDuration);
    expect(quickTimer).toBeLessThan(normalTimer);
  });
});

describe("createMetreStageFx().lights（舞台灯光，边界条件）", () => {
  it("没有 canvas.pk-metre-backdrop 时直接返回", async () => {
    setMetre(true);
    const fx = createMetreStageFx(createOptions());
    await fx.lights();
    expect(document.querySelector("canvas.pk-metre-lights")).toBeNull();
  });

  it("矮画带模式下跳过", async () => {
    setMetre(true);
    document.documentElement.setAttribute("data-metre-band-low", "");
    const backdrop = document.createElement("canvas");
    backdrop.className = "pk-metre-backdrop";
    Object.defineProperty(backdrop, "width", { value: 100, configurable: true });
    document.body.append(backdrop);

    const fx = createMetreStageFx(createOptions());
    await fx.lights();
    expect(document.querySelector("canvas.pk-metre-lights")).toBeNull();
  });

  it("非 Metre 模式下跳过", async () => {
    const backdrop = document.createElement("canvas");
    backdrop.className = "pk-metre-backdrop";
    Object.defineProperty(backdrop, "width", { value: 100, configurable: true });
    document.body.append(backdrop);

    const fx = createMetreStageFx(createOptions());
    await fx.lights();
    expect(document.querySelector("canvas.pk-metre-lights")).toBeNull();
  });

  it("委托 window.Pinkie.metreInteraction.illuminate 并在中断时还原底图透明度", async () => {
    setMetre(true);
    vi.spyOn(document, "hidden", "get").mockReturnValue(false);
    const backdrop = document.createElement("canvas");
    backdrop.className = "pk-metre-backdrop";
    backdrop.width = 200;
    backdrop.height = 100;
    backdrop.dataset.podX = "42";
    backdrop.style.opacity = "0.8";
    document.body.append(backdrop);

    let activeCheck: (() => boolean) | undefined;
    let release!: () => void;
    const illuminate = vi.fn(
      ({ src, active }: { src: HTMLCanvasElement; active: () => boolean }) => {
        activeCheck = active;
        src.style.opacity = "0";
        return new Promise<void>((resolve) => {
          release = resolve;
        });
      },
    );
    (window as unknown as Record<string, unknown>).Pinkie = {
      metreInteraction: { illuminate },
    };

    const fx = createMetreStageFx(createOptions());
    const pending = fx.lights();
    expect(illuminate).toHaveBeenCalledTimes(1);
    expect(illuminate.mock.calls[0]?.[0]).toMatchObject({
      src: backdrop,
      anchor: 42,
      cols: 100,
      rows: 50,
    });
    expect(activeCheck?.()).toBe(true);
    expect(document.querySelector("canvas.pk-metre-lights")).not.toBeNull();

    // Opening the board settles lights immediately and restores prior opacity.
    window.dispatchEvent(new Event("pinkie:metre-board-open"));
    expect(activeCheck?.()).toBe(false);
    expect(backdrop.style.opacity).toBe("0.8");
    expect(document.querySelector("canvas.pk-metre-lights")).toBeNull();

    release();
    await pending;
  });
});

describe("常量健全性", () => {
  it("LIGHTS_DURATION_MS 建立在 PODIUM_AT_MS 之上", () => {
    expect(LIGHTS_DURATION_MS).toBe(PODIUM_AT_MS + 380);
  });
});
