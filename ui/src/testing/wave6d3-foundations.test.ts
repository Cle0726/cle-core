/* @vitest-environment jsdom */

import { existsSync, readFileSync } from "node:fs";
import { JSDOM, VirtualConsole } from "jsdom";
import { afterEach, describe, expect, it, vi } from "vitest";
import { installNativeRpc, resetNativeRpcForTests } from "../lib/native-rpc-boot.ts";
import { installQuiet, resetQuietForTests } from "../lib/quiet-boot.ts";

const localGatewayPrefs = "openclaw.control.settings.v1:ws://localhost:4177";
const root = () => document.documentElement;
const syntheticHtml = () => readFileSync("index.html", "utf8");
const renderedDocs: JSDOM[] = [];

function parseInitialPage({
  storedMotion,
  osReduce = false,
  product = true,
  progress,
  wrappedMotion = false,
}: {
  storedMotion?: string;
  osReduce?: boolean;
  product?: boolean;
  progress?: number;
  wrappedMotion?: boolean;
} = {}) {
  const errors: unknown[] = [];
  const console = new VirtualConsole();
  console.on("jsdomError", (error) => errors.push(error));
  const html = product
    ? syntheticHtml().replace("<html ", '<html data-pinkie-native-glass="1" ')
    : syntheticHtml();
  const dom = new JSDOM(html, {
    url: "http://localhost:4177/chat",
    runScripts: "dangerously",
    virtualConsole: console,
    beforeParse(win) {
      win.localStorage.setItem(localGatewayPrefs, "{ malformed");
      win.localStorage.setItem(
        "openclaw.control.settings.v1:ws://unrelated.invalid",
        JSON.stringify({ theme: "claw", themeMode: "light" }),
      );
      if (storedMotion !== undefined) {
        win.localStorage.setItem("pinkie.motion.reduce.v1", storedMotion);
      }
      if (progress !== undefined) {
        win.sessionStorage.setItem(
          "laolao:mode-handoff",
          JSON.stringify({ mode: "metre", progress }),
        );
      }
      const original = (media: string) => ({
        media,
        matches: media.includes("prefers-reduced-motion")
          ? osReduce
          : media.includes("prefers-color-scheme: light"),
        addEventListener: vi.fn(),
        removeEventListener: vi.fn(),
      });
      const hasNativeWrapper = html.includes(
        'match[Symbol.for("pinkie.motion.parser-media.v1")] =',
      );
      const match =
        wrappedMotion && !hasNativeWrapper
          ? Object.assign(
              (media: string) => ({
                ...original(media),
                matches: media.includes("prefers-reduced-motion")
                  ? storedMotion === "1"
                  : original(media).matches,
              }),
              { [Symbol.for("pinkie.motion.parser-media.v1")]: { original } },
            )
          : original;
      Object.defineProperty(win, "matchMedia", { value: match, writable: true });
    },
  });
  renderedDocs.push(dom);
  return { doc: dom.window.document, errors };
}

afterEach(() => {
  renderedDocs.splice(0).forEach((dom) => dom.window.close());
  resetQuietForTests();
  resetNativeRpcForTests();
  root().removeAttribute("data-laolao-mode");
  root().removeAttribute("data-pinkie-quiet");
  document.querySelectorAll('[src*="/d3-fixture-"]').forEach((el) => el.remove());
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("Wave 6D3 independent foundation regressions", () => {
  it("Product starts dark before any native module even if its gateway JSON is corrupt", () => {
    const { doc, errors } = parseInitialPage();
    expect(errors).toEqual([]);
    expect(doc.readyState).toBe("loading");
    expect(doc.documentElement.getAttribute("data-theme-mode")).toBe("dark");
    expect(doc.documentElement.hasAttribute("data-pinkie-night")).toBe(true);
    const plain = parseInitialPage({ product: false });
    expect(plain.doc.documentElement.getAttribute("data-theme-mode")).toBe("light");
  });

  it("paints a 93% handoff in the parser without legacy motion, and honors application motion settings", () => {
    const { doc, errors } = parseInitialPage({ storedMotion: "1", osReduce: false, progress: 93 });
    expect(errors).toEqual([]);
    expect(doc.readyState).toBe("loading");
    expect.soft(doc.documentElement.hasAttribute("data-pinkie-reduce-motion")).toBe(true);
    expect.soft(doc.querySelector("#laolao-splash-percentage")?.textContent?.trim()).toBe("93%");
    expect
      .soft(doc.querySelector("#laolao-splash [role=progressbar]")?.getAttribute("aria-valuenow"))
      .toBe("93");
    expect
      .soft(doc.querySelector<HTMLElement>("#laolao-splash-fill")?.style.transform)
      .toBe("scaleX(0.93)");
    const optOut = parseInitialPage({ storedMotion: "0", osReduce: true });
    expect.soft(optOut.doc.documentElement.hasAttribute("data-pinkie-reduce-motion")).toBe(false);
    const factoryDefault = parseInitialPage({ osReduce: true });
    expect
      .soft(factoryDefault.doc.documentElement.hasAttribute("data-pinkie-reduce-motion"))
      .toBe(false);
    const fallback = parseInitialPage({ storedMotion: "invalid", osReduce: true });
    expect.soft(fallback.doc.documentElement.hasAttribute("data-pinkie-reduce-motion")).toBe(true);
  });

  it.each([
    ["1", false, 5],
    ["0", true, 0],
    ["0", false, 5],
  ] as const)(
    "uses the OS title-splitting contract independently of application motion (%s, %s)",
    (storedMotion, osReduce, count) => {
      const { doc, errors } = parseInitialPage({ storedMotion, osReduce });
      expect(errors).toEqual([]);
      const title = doc.querySelector(".laolao-splash__title")!;
      expect(title.textContent).toBe("来啦～老弟");
      expect(title.children).toHaveLength(count);
      expect(title.getAttribute("aria-label")).toBe(count ? "来啦～老弟" : null);
      if (count) {
        expect([...title.children].map((child) => child.getAttribute("aria-hidden"))).toEqual(
          Array(5).fill("true"),
        );
        expect(
          [...title.children].map((child) => (child as HTMLElement).style.getPropertyValue("--i")),
        ).toEqual(["0", "1", "2", "3", "4"]);
      }
    },
  );

  it.each([
    ["1", false, 5],
    ["0", true, 0],
  ] as const)(
    "keeps the actual OS query when the motion bootstrap wrapped matchMedia (%s, %s)",
    (storedMotion, osReduce, count) => {
      const { doc, errors } = parseInitialPage({ storedMotion, osReduce, wrappedMotion: true });
      expect(errors).toEqual([]);
      const title = doc.querySelector(".laolao-splash__title")!;
      expect(title.children).toHaveLength(count);
      expect(title.textContent).toBe("来啦～老弟");
      expect(title.getAttribute("aria-label")).toBe(count ? "来啦～老弟" : null);
    },
  );

  it("keeps multiple inert vendor scripts off Metre, activates in order on exit and sleeps on return", async () => {
    const sleep = vi.fn();
    const deskSleep = vi.fn();
    const target = Object.assign(new EventTarget(), {
      document,
      gsap: { ticker: { sleep } },
      __pinkieDeskVendors: { gsap: { ticker: { sleep: deskSleep } } },
    });
    for (const name of ["one", "two"]) {
      const item = document.createElement("script");
      item.type = "application/x-pinkie-legacy";
      item.setAttribute("data-pinkie-inert", "");
      item.src = `/d3-fixture-${name}.js`;
      document.head.append(item);
    }
    const scripts = () => [
      ...document.querySelectorAll<HTMLScriptElement>('[src*="/d3-fixture-"]'),
    ];
    root().setAttribute("data-laolao-mode", "metre");
    installQuiet(target);
    expect(scripts().map((item) => item.type)).toEqual(
      Array(2).fill("application/x-pinkie-legacy"),
    );
    root().setAttribute("data-laolao-mode", "chat");
    document.dispatchEvent(new Event("DOMContentLoaded"));
    await vi.waitFor(() => expect(scripts().map((item) => item.type)).toEqual(["", ""]));
    expect(scripts().map((item) => new URL(item.src).pathname)).toEqual([
      "/d3-fixture-one.js",
      "/d3-fixture-two.js",
    ]);
    expect(scripts().every((item) => item.async === false)).toBe(true);
    sleep.mockClear();
    deskSleep.mockClear();
    root().setAttribute("data-laolao-mode", "metre");
    await vi.waitFor(() => {
      expect(sleep).toHaveBeenCalledOnce();
      expect(deskSleep).toHaveBeenCalledOnce();
    });
    // A vendor can finish loading after re-entering Metre, so its newly
    // initialized ticker must be put back to sleep once the batch settles.
    scripts().forEach((item) => item.dispatchEvent(new Event("load")));
    await vi.waitFor(() => {
      expect(sleep).toHaveBeenCalledTimes(2);
      expect(deskSleep).toHaveBeenCalledTimes(2);
    });
  });

  it.each(["early", "same", "late"] as const)(
    "republishes authoritative notifications and style once for %s gateway arrival",
    async (arrival) => {
      const prefs = { defaultStyle: "concise", notify: { done: false, waiting: false } };
      const request = vi.fn(async (_method: string) => prefs);
      const installGateway = () => vi.stubGlobal("__laolaoSidebar", { gwRequest: request });
      const app = document.createElement("openclaw-app");
      document.body.append(app);
      const painted = vi.fn();
      window.addEventListener("pinkie:prefs-change", painted);
      try {
        if (arrival === "early") {
          installGateway();
        }
        expect(installNativeRpc()).not.toBeNull();
        if (arrival === "same") {
          installGateway();
        }
        window.dispatchEvent(new Event("load"));
        if (arrival === "late") {
          await Promise.resolve();
          expect(painted).not.toHaveBeenCalled();
          installGateway();
        }
        window.dispatchEvent(new Event("pinkie:sidebar-gateway-ready"));
        await vi.waitFor(() => expect(painted).toHaveBeenCalledOnce());
        expect(painted.mock.calls[0]?.[0]).toMatchObject({ detail: prefs });
        expect(request.mock.calls.filter(([method]) => method === "pinkie.prefs.get")).toHaveLength(
          1,
        );
      } finally {
        window.removeEventListener("pinkie:prefs-change", painted);
        app.remove();
      }
    },
  );

  it("has dedicated generic icon animation, stagger, reduced-motion and night CSS", () => {
    const path = "src/styles/boot/826-pinkie-icons-foundation.css";
    expect(existsSync(path)).toBe(true);
    const css = readFileSync(path, "utf8");
    expect(css).toMatch(/(?:hover|focus-visible)[\s\S]*?translateY\(-1px\)/);
    for (const [index, delay] of [
      [2, "04"],
      [3, "08"],
      [4, "12"],
      ["n+5", "16"],
    ]) {
      expect(css).toMatch(
        new RegExp(
          `nth-child\\(\\s*${index === "n+5" ? "n\\s*\\+\\s*5" : index}\\s*\\)[^{]+\\{[^}]*animation-delay:\\s*0?\\.${delay}s`,
        ),
      );
    }
    expect(css).toMatch(/data-pinkie-reduce-motion[\s\S]*?animation:\s*none/);
    expect(css).toMatch(/prefers-reduced-motion:\s*reduce/);
    expect(css).toMatch(/data-(?:pinkie-night|laolao-night)/);
    // Only the seven legacy icon motion opt-out declarations are authorized;
    // preserve the no-important guard everywhere else.
    const expected = [
      /html\[data-pinkie-reduce-motion\] \.pinkie-ic \*\s*\{\s*animation:\s*none\s*!important;\s*transition:\s*none\s*!important;\s*\}/,
      /html\[data-pinkie-reduce-motion\] :is\(button, a, summary, label, \[role\]\) svg\s*\{\s*animation:\s*none\s*!important;\s*transition:\s*none\s*!important;\s*transform:\s*none\s*!important;\s*\}/,
      /@media \(prefers-reduced-motion: reduce\)\s*\{\s*\.pinkie-ic \*,\s*:is\(button, a, summary, label, \[role\]\) svg\s*\{\s*(?:\/\*[^*]*\*\/\s*)?--pinkie-reduced-motion-duration:\s*0s;\s*animation:\s*none\s*!important;\s*transition:\s*none\s*!important;\s*\}\s*\}/,
    ];
    let other = css;
    for (const rule of expected) {
      expect(other).toMatch(rule);
      other = other.replace(rule, "");
    }
    expect(other).not.toMatch(/!\s*important/);
  });
});
