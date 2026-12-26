import { expect, it } from "vitest";
import source from "../../../index.html?raw";
import { installSplash, type SplashBootRoot } from "./splash-boot.ts";

type FixtureWindow = Window & {
  advanceSplashClock(ms: number): void;
  releaseSplashFrame(): void;
  pendingSplashFrames(): number;
  splashCleared: unknown[];
};

async function parserFixture({
  clock = false,
  handoff = false,
  legacy = false,
  holdFrames = false,
} = {}) {
  const frame = document.createElement("iframe");
  const setup = `<meta http-equiv="Content-Security-Policy" content="default-src 'none';script-src 'unsafe-inline';style-src 'unsafe-inline';img-src data:">
<script>
  const session = new Map(${JSON.stringify(
    handoff
      ? [
          ["laolao:mode-handoff", '{"mode":"metre","progress":76}'],
          ["laolao:skip-entry-splash", "1"],
        ]
      : [],
  )});
  Object.defineProperty(window, "sessionStorage", {configurable: true, value: {
    getItem(key) { return session.get(key) ?? null; },
    removeItem(key) { session.delete(key); }
  }});
  Object.defineProperty(window, "localStorage", {value: {
    getItem(key) { return key === "laolao:active-mode" ? "metre" : key === "pinkie.motion.reduce.v1" ? "1" : null; }
  }});
  Object.defineProperty(window, "fetch", {value: async () => {throw new Error("fixture offline");}});
  window.splashCleared = [];
  window.addEventListener("laolao:splash-cleared", e => window.splashCleared.push(e.detail));
  ${
    clock
      ? `
  let now = 0, next = 0;
  const pending = new Map();
  performance.now = () => now;
  window.setTimeout = (fn, ms = 0) => {
    const id = ++next;
    pending.set(id, {at: now + Math.max(1, ms), fn});
    return id;
  };
  window.clearTimeout = id => pending.delete(id);
  const heldFrames = new Map();
  window.requestAnimationFrame = fn => {
    if (!${holdFrames}) return window.setTimeout(() => fn(now), 16);
    const id = ++next;
    heldFrames.set(id, fn);
    return id;
  };
  window.cancelAnimationFrame = id => { heldFrames.delete(id); pending.delete(id); };
  window.releaseSplashFrame = () => {
    const frame = [...heldFrames.values()];
    heldFrames.clear();
    frame.forEach(fn => fn(now));
  };
  window.pendingSplashFrames = () => heldFrames.size;
  window.advanceSplashClock = ms => {
    const end = now + ms;
    for (;;) {
      const job = [...pending].sort((a,b) => a[1].at-b[1].at)[0];
      if (!job || job[1].at > end) break;
      pending.delete(job[0]);
      now = job[1].at;
      job[1].fn();
    }
    now = end;
  };
  `
      : ""
  }
</script>`;
  frame.srcdoc = source
    .replace('<html lang="en"', '<html lang="zh-CN" data-pinkie-native-glass="1"')
    .replace(
      "<head>",
      "<head>" + setup + (legacy ? '<script defer src="/laolao-splash.js"></script>' : ""),
    )
    .replace(
      '<script type="module" src="/src/main.ts"></script>',
      '<script>document.documentElement.dataset.fixtureReady = "yes";</script>',
    );
  document.body.append(frame);
  await expect.poll(() => frame.contentDocument?.documentElement.dataset.fixtureReady).toBe("yes");
  return { frame, doc: frame.contentDocument!, win: frame.contentWindow! as FixtureWindow };
}

it.each([
  [false, "51"],
  [true, "89"],
] as const)(
  "keeps a blocked entry moving (handoff=%s), then actually clears once",
  async (handoff, progress) => {
    const { frame, doc, win } = await parserFixture({ clock: true, handoff });
    try {
      win.advanceSplashClock(1200);
      expect(
        doc.querySelector("#laolao-splash.is-metre .laolao-splash__metre-mark"),
      ).not.toBeNull();
      expect(doc.getElementById("laolao-splash-percentage")?.textContent).toBe(`${progress}%`);
      expect(doc.querySelector('[role="progressbar"]')?.getAttribute("aria-valuenow")).toBe(
        progress,
      );
      win.advanceSplashClock(29_300);
      expect(doc.getElementById("laolao-splash")).toBeNull();
      expect(doc.getElementById("openclaw-mount-fallback")?.hidden).toBe(false);
      expect(doc.getElementById("openclaw-mount-retry")).not.toBeNull();
      expect(doc.getElementById("openclaw-mount-wait")).not.toBeNull();
      expect(win.splashCleared).toEqual([{ mode: "metre", switching: handoff }]);
      win.advanceSplashClock(60_000);
      expect(win.splashCleared).toHaveLength(1);
      expect(installSplash(win as unknown as SplashBootRoot)).toBeNull();
    } finally {
      frame.remove();
    }
  },
);

it("hands a moving parser fallback to native boot without a duplicate mark or clear", async () => {
  const { frame, doc, win } = await parserFixture();
  try {
    await expect
      .poll(() => doc.querySelector("#laolao-splash.is-metre .laolao-splash__metre-mark"))
      .not.toBeNull();
    const splash = doc.getElementById("laolao-splash")!;
    const parserKey = Symbol.for("pinkie.splash.parser-fallback.v1");
    const oldMark = splash.querySelector(".laolao-splash__metre-mark");
    expect(Object.hasOwn(splash, parserKey)).toBe(true);
    doc.documentElement.setAttribute("data-laolao-mode", "metre");
    doc.body.insertAdjacentHTML(
      "beforeend",
      '<openclaw-app-shell><textarea class="agent-chat__input"></textarea></openclaw-app-shell>',
    );
    const controller = installSplash(win as unknown as SplashBootRoot);
    expect(controller).not.toBeNull();
    try {
      expect(splash.dataset.laolaoSplashNative).toBe("1");
      expect(Object.hasOwn(splash, parserKey)).toBe(false);
      expect(oldMark?.isConnected).toBe(false);
      expect(splash.querySelectorAll(".laolao-splash__metre-mark")).toHaveLength(1);
      expect(installSplash(win as unknown as SplashBootRoot)).toBeNull();
      await expect.poll(() => doc.getElementById("laolao-splash")).toBeNull();
      expect(win.splashCleared).toEqual([{ mode: "metre", switching: false }]);
    } finally {
      controller?.dispose();
    }
  } finally {
    frame.remove();
  }
});

it("abandons the parser watchdog when the retained legacy script acquires ownership", async () => {
  const { frame, doc, win } = await parserFixture({ clock: true, legacy: true });
  try {
    const splash = doc.getElementById("laolao-splash")!;
    // The legacy defer script may load before the first watchdog tick.
    // The classic controller claims this bit synchronously.
    splash.dataset.laolaoSplashController = "1";
    const mark = doc.createElement("div");
    mark.className = "laolao-splash__metre-mark";
    splash.append(mark);
    win.advanceSplashClock(30_500);
    expect(Object.hasOwn(splash, Symbol.for("pinkie.splash.parser-fallback.v1"))).toBe(false);
    expect(splash.isConnected).toBe(true);
    expect(splash.querySelector(".laolao-splash__metre-mark")).toBe(mark);
    expect(win.splashCleared).toEqual([]);
  } finally {
    frame.remove();
  }
});

it("recovers even when a partial bundle has registered its element but never mounted the shell", async () => {
  const { frame, doc, win } = await parserFixture({ clock: true });
  try {
    const FrameHTMLElement = (win as unknown as typeof window).HTMLElement;
    win.customElements.define("openclaw-app", class extends FrameHTMLElement {});
    await Promise.resolve();
    win.advanceSplashClock(30_500);
    expect(doc.getElementById("laolao-splash")).toBeNull();
    expect(doc.getElementById("openclaw-mount-fallback")?.hidden).toBe(false);
    expect(win.splashCleared).toEqual([{ mode: "metre", switching: false }]);
  } finally {
    frame.remove();
  }
});

it("keeps the watchdog when native cannot read a storage getter", async () => {
  const { frame, doc, win } = await parserFixture({ clock: true });
  try {
    Object.defineProperty(win, "sessionStorage", {
      get() {
        throw new DOMException("Storage unavailable", "SecurityError");
      },
    });
    const splash = doc.getElementById("laolao-splash")!;
    expect(installSplash(win as unknown as SplashBootRoot)).toBeNull();
    expect(Object.hasOwn(splash, Symbol.for("pinkie.splash.parser-fallback.v1"))).toBe(true);
    win.advanceSplashClock(30_500);
    expect(doc.getElementById("laolao-splash")).toBeNull();
    expect(win.splashCleared).toEqual([{ mode: "metre", switching: false }]);
  } finally {
    frame.remove();
  }
});

it("preserves the first parser frame when rendering is delayed but elapsed timers run", async () => {
  const { frame, doc, win } = await parserFixture({ clock: true, holdFrames: true });
  try {
    const splash = doc.getElementById("laolao-splash")!;
    win.advanceSplashClock(800);
    // Even under startup contention the old first frame remains the bare
    // Metre plate, never the party title or the watchdog's new content.
    expect(doc.documentElement.hasAttribute("data-laolao-splash-metre")).toBe(true);
    expect(splash.classList.contains("is-metre")).toBe(false);
    expect(doc.getElementById("laolao-splash-percentage")?.textContent).toBe("8%");
    win.releaseSplashFrame();
    win.advanceSplashClock(200);
    expect(splash.classList.contains("is-metre")).toBe(false);
    win.releaseSplashFrame();
    win.advanceSplashClock(200);
    expect(splash.classList.contains("is-metre")).toBe(true);
    expect(doc.getElementById("laolao-splash-percentage")?.textContent).toBe("51%");
  } finally {
    frame.remove();
  }
});

it("clears onto recovery even if rendering never schedules a first frame", async () => {
  const { frame, doc, win } = await parserFixture({ clock: true, holdFrames: true });
  try {
    win.advanceSplashClock(30_500);
    expect(doc.getElementById("laolao-splash")).toBeNull();
    expect(doc.getElementById("openclaw-mount-fallback")?.hidden).toBe(false);
    expect(win.splashCleared).toEqual([{ mode: "metre", switching: false }]);
    expect(win.pendingSplashFrames()).toBe(0);
  } finally {
    frame.remove();
  }
});
