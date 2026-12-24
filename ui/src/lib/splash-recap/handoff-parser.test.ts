import { readFileSync } from "node:fs";
import { JSDOM, VirtualConsole } from "jsdom";
import { describe, expect, it, vi } from "vitest";
import { installPinkieMotion, type PinkieMotionApi } from "../motion-boot.ts";
import { installMotionPreference } from "../motion-preference-boot.ts";
import { installHandoffBootstrap } from "./handoff-bootstrap-boot.ts";

const html = readFileSync("index.html", "utf8");
const fixture = `
<div id="laolao-splash">
  <p class="laolao-splash__eyebrow">启动</p>
  <h1 class="laolao-splash__title">来啦～老弟</h1>
  <div role="progressbar"><div id="laolao-splash-fill"></div></div>
  <p id="laolao-splash-message"></p><p id="laolao-splash-percentage"></p>
</div>`;
const retainedConsumer = `<script>
  // The old, independently packaged handoff assumes this existing API
  // exists synchronously, even if the old motion provider was removed.
  window.PinkieMotion.progress(
    document.getElementById("laolao-splash-fill"),
    document.getElementById("laolao-splash-percentage"),
    document.querySelector('[role="progressbar"]'),
    93
  );
</script>`;

type NativeWindow = Window & Record<string, unknown>;
function load(
  options: {
    stored?: string;
    osReduce?: boolean;
    blockedStorage?: boolean;
    handoff?: string;
    retainConsumer?: boolean;
    legacyMotion?: Pick<PinkieMotionApi, "progress">;
  } = {},
) {
  const errors: Error[] = [];
  const virtualConsole = new VirtualConsole();
  virtualConsole.on("jsdomError", (err) => errors.push(err));
  const markup = html
    .replace(/<body\b[^>]*>/u, (body) => body + fixture)
    .replace("<openclaw-app>", (entry) => (options.retainConsumer ? retainedConsumer : "") + entry);
  const dom = new JSDOM(markup, {
    url: "https://ui.example/",
    runScripts: "dangerously",
    virtualConsole,
    beforeParse(win) {
      win.matchMedia = (query: string) =>
        ({
          matches: query.includes("prefers-reduced-motion: reduce")
            ? Boolean(options.osReduce)
            : query.includes("min-width: 0px"),
        }) as MediaQueryList;
      if (options.stored !== undefined) {
        win.localStorage.setItem("pinkie.motion.reduce.v1", options.stored);
      }
      if (options.blockedStorage) {
        Object.defineProperty(win, "localStorage", {
          get() {
            throw new Error("blocked");
          },
        });
      }
      if (options.handoff !== undefined) {
        win.sessionStorage.setItem("laolao:mode-handoff", options.handoff);
      }
      if (options.legacyMotion) {
        (win as unknown as NativeWindow).PinkieMotion = options.legacyMotion;
      }
    },
  });
  return { dom, errors, win: dom.window as unknown as NativeWindow };
}

describe("Control UI splash before deferred boot", () => {
  it.each([
    { stored: "1", osReduce: false, expected: true },
    { stored: "0", osReduce: true, expected: false },
    { stored: "invalid", osReduce: true, expected: true },
    { blockedStorage: true, osReduce: true, expected: true },
    { osReduce: true, expected: false },
  ])("keeps the preference and letter treatment aligned ($stored / OS $osReduce)", (options) => {
    const { dom, win, errors } = load(options);
    try {
      const { document } = win;
      const title = document.querySelector(".laolao-splash__title");
      expect(document.documentElement.hasAttribute("data-pinkie-reduce-motion")).toBe(
        options.expected,
      );
      expect(title?.children.length).toBe(options.expected ? 0 : 5);
      expect(installMotionPreference(win, () => null)?.reduce).toBe(options.expected);
      expect(errors).toEqual([]);
    } finally {
      dom.window.close();
    }
  });

  it("paints 93% before any module runs, without an existing PinkieMotion", () => {
    const { dom, win, errors } = load({ handoff: '{"mode":"metre","progress":93}' });
    try {
      const { document } = win;
      const fill = document.getElementById("laolao-splash-fill")!;
      expect(fill.style.transform).toBe("scaleX(0.93)");
      expect(document.getElementById("laolao-splash-percentage")?.textContent).toBe("93%");
      expect(document.querySelector('[role="progressbar"]')?.getAttribute("aria-valuenow")).toBe(
        "93",
      );
      expect(
        document.querySelector(".is-mode-progress--metre .laolao-splash__title")?.textContent,
      ).toBe("Metre");
      expect(installHandoffBootstrap({ win }).skipped).toBe(true);
      expect(errors).toEqual([]);
    } finally {
      dom.window.close();
    }
  });

  it("survives a retained legacy consumer and promotes its same API object in place", () => {
    const { dom, win, errors } = load({
      handoff: '{"mode":"metre","progress":93}',
      retainConsumer: true,
    });
    try {
      expect(errors).toEqual([]);
      const early = win.PinkieMotion;
      expect(installPinkieMotion(win)).toBe(early);
      expect(typeof (early as PinkieMotionApi).animateProgress).toBe("function");
      const { document } = win;
      const fill = document.getElementById("laolao-splash-fill")!;
      const label = document.getElementById("laolao-splash-percentage")!;
      expect((early as PinkieMotionApi).progress(fill, label, null, 8)).toBe(93);
      expect(label.textContent).toBe("93%");
    } finally {
      dom.window.close();
    }
  });

  it("keeps a real legacy owner and ignores malformed handoff storage", () => {
    const legacyMotion = { progress: vi.fn(() => 93) };
    const { dom, win, errors } = load({ handoff: "{bad", legacyMotion });
    try {
      expect(win.PinkieMotion).toBe(legacyMotion);
      expect(installPinkieMotion(win)).toBeNull();
      expect(legacyMotion.progress).not.toHaveBeenCalled();
      expect(win.document.querySelector(".is-mode-progress")).toBeNull();
      expect(errors).toEqual([]);
    } finally {
      dom.window.close();
    }
  });
});
