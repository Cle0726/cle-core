import type { EventEmitter } from "node:events";
/* @vitest-environment jsdom */
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { afterEach, describe, expect, it, vi } from "vitest";
import { installMotionPreference } from "./motion-preference-boot.ts";
import { installQuiet, resetQuietForTests, type QuietBridge } from "./quiet-boot.ts";

const QUIET = "__pinkieQuiet";
const MOTION = "__pinkieMotion";
type ParserWindow = Window & { [QUIET]: QuietBridge };
type ParserDocument = { window: ParserWindow };
// The installed jsdom ships no declarations. Keep the small harness surface
// explicit instead of changing workspace dependencies for a parser test.
const { JSDOM, VirtualConsole } = createRequire(import.meta.url)("jsdom") as {
  JSDOM: new (
    html: string,
    options: {
      url: string;
      runScripts: "dangerously";
      virtualConsole: EventEmitter;
      beforeParse: (window: ParserWindow) => void;
    },
  ) => ParserDocument;
  VirtualConsole: new () => EventEmitter;
};
const windows: ParserDocument[] = [];
afterEach(() => {
  resetQuietForTests();
  windows.splice(0).forEach((dom) => dom.window.close());
});
function parse(retained = false) {
  const quiet = Object.freeze({ list: () => ["legacy"] });
  const html = readFileSync("index.html", "utf8").replace(
    "<html ",
    '<html data-pinkie-native-glass="1" ',
  );
  const errors: unknown[] = [];
  const output = new VirtualConsole();
  output.on("jsdomError", (e) => errors.push(e));
  const dom = new JSDOM(html, {
    url: "https://ui.local/settings",
    runScripts: "dangerously",
    virtualConsole: output,
    beforeParse(win) {
      win.localStorage.setItem("pinkie.motion.reduce.v1", "0");
      win.matchMedia = (q: string) =>
        ({
          media: q,
          matches: /prefers-reduced-motion:\s*reduce|min-width:\s*0px/.test(q),
        }) as MediaQueryList;
      if (retained) {
        Object.assign(win, { [QUIET]: quiet, [MOTION]: { reduce: true } });
      }
    },
  });
  windows.push(dom);
  expect(errors).toEqual([]);
  expect(dom.window.document.readyState).toBe("loading");
  return { win: dom.window, quiet };
}

describe("Product parser-time quiet/motion handoff", () => {
  it("answers app full before modules run and keeps early MediaQueryList listeners alive through boot", () => {
    const { win } = parse();
    const query = "(prefers-reduced-motion: reduce)";
    const list = win.matchMedia(query);
    expect(list.media).toBe(query);
    expect(list.matches).toBe(false);
    const change = vi.fn();
    list.addListener(change);
    const owner = installMotionPreference(
      win as unknown as Parameters<typeof installMotionPreference>[0],
      () => null,
    );
    expect(owner).not.toBeNull();
    owner!.set(true);
    expect(list.matches).toBe(true);
    expect(change).toHaveBeenCalledTimes(1);
    list.removeListener(change);
    owner!.set(false);
    expect(list.matches).toBe(false);
    expect(change).toHaveBeenCalledTimes(1);
  });
  it("accepts registration while parsing and keeps one owner and one suspend/resume across native boot", () => {
    const { win } = parse();
    const bridge = win[QUIET];
    expect(typeof bridge?.register).toBe("function");
    const suspend = vi.fn(),
      resume = vi.fn();
    win.document.documentElement.setAttribute("data-laolao-mode", "metre");
    bridge.register("parser-entry", { suspend, resume });
    expect(suspend).toHaveBeenCalledTimes(1);
    expect(bridge.list()).toEqual([{ name: "parser-entry", suspended: true }]);
    const installed = installQuiet(win as unknown as Parameters<typeof installQuiet>[0]);
    expect(installed).toBe(bridge);
    expect(bridge.quiet).toBe(true);
    expect(suspend).toHaveBeenCalledTimes(1);
    expect(bridge.unregister("parser-entry")).toBe(true);
    expect(installed!.list()).toEqual([]);
    expect(installQuiet(win as unknown as Parameters<typeof installQuiet>[0])).toBeNull();
  });
  it("resumes an early registration once if the splash resolved before native boot", () => {
    const { win } = parse();
    const root = win.document.documentElement;
    root.setAttribute("data-laolao-splash-metre", "");
    const suspend = vi.fn(),
      resume = vi.fn();
    win[QUIET].register("splash-only", { suspend, resume });
    root.removeAttribute("data-laolao-splash-metre");
    installQuiet(win as unknown as Parameters<typeof installQuiet>[0]);
    expect(suspend).toHaveBeenCalledTimes(1);
    expect(resume).toHaveBeenCalledTimes(1);
    expect(win[QUIET].list()).toEqual([{ name: "splash-only", suspended: false }]);
  });
  it("adopts an already-running interval without allocating another or leaking the first", () => {
    const { win } = parse();
    const start = vi.spyOn(win, "setInterval");
    const clear = vi.spyOn(win, "clearInterval");
    const { interval } = win[QUIET];
    expect(interval("early poll", () => {}, 20_000)).toBe(true);
    expect(start).toHaveBeenCalledTimes(1);
    const id = start.mock.results[0].value;
    const bridge = installQuiet(win as unknown as Parameters<typeof installQuiet>[0])!;
    expect(start).toHaveBeenCalledTimes(1);
    expect(bridge.unregister("early poll")).toBe(true);
    expect(clear).toHaveBeenCalledWith(id);
    expect(bridge.unregister("early poll")).toBe(false);
  });
  it("never supplants pre-existing legacy owners or matchMedia when both already ran", () => {
    const { win, quiet } = parse(true);
    expect(win[QUIET]).toBe(quiet);
    expect(win.matchMedia("(prefers-reduced-motion: reduce)").matches).toBe(true);
    expect(installQuiet(win as unknown as Parameters<typeof installQuiet>[0])).toBeNull();
    expect(
      installMotionPreference(
        win as unknown as Parameters<typeof installMotionPreference>[0],
        () => null,
      ),
    ).toBeNull();
  });
});
