// Execute the actual parser-blocking HTML script, not a duplicate resolver.
import { readFileSync } from "node:fs";
import { JSDOM } from "jsdom";
import { describe, expect, it, vi } from "vitest";
import { loadSettings, readSavedAppearanceMode } from "../app/settings.ts";
import { resolveTheme } from "../app/theme.ts";

const prefix = "openclaw.control.settings.v1";
const html = readFileSync("index.html", "utf8");

function parseHead(
  options: {
    storage?: Record<string, string>;
    systemDark?: boolean;
    legacyNight?: boolean;
    denyStorage?: boolean;
    viteDev?: boolean;
    basePath?: string;
    productSurface?: boolean;
    appearanceOnly?: boolean;
  } = {},
) {
  const messages: unknown[] = [];
  let markup = options.productSurface
    ? html.replace('<html lang="en"', '<html lang="zh-CN" data-pinkie-native-glass="1"')
    : html;
  if (options.basePath) {
    markup = markup.replace(
      "<html ",
      '<html data-openclaw-control-ui-base-path="' + options.basePath + '" ',
    );
  }
  if (options.viteDev) {
    markup = markup.replace("<head>", '<head><script type="module" src="/@vite/client"></script>');
  }
  const dom = new JSDOM(markup, {
    url: "http://localhost:4177" + (options.basePath ? options.basePath + "/chat" : ""),
    runScripts: "dangerously",
    // No external resources or module scripts run.
    beforeParse(window) {
      if (options.denyStorage) {
        Object.defineProperty(window, "localStorage", {
          get() {
            throw new Error("storage denied");
          },
        });
      } else {
        for (const [key, value] of Object.entries(options.storage ?? {})) {
          window.localStorage.setItem(key, value);
        }
      }
      Object.defineProperty(window, "matchMedia", {
        value: (query: string) => ({
          matches: query.includes("dark") === (options.systemDark ?? false),
        }),
      });
      Object.defineProperty(window, "webkit", {
        value: {
          messageHandlers: {
            laolaoWindowControl: { postMessage: (m: unknown) => messages.push(m) },
          },
        },
      });
      window.addEventListener("pinkie:night", (event) => messages.push(event));
      if (options.legacyNight) {
        Object.defineProperty(window, "__pinkieNight", { value: { on: true } });
      }
    },
  });
  try {
    const root = dom.window.document.documentElement;
    // Compare the same isolated page storage to the eventual native resolver.
    vi.stubGlobal("location", dom.window.location);
    vi.stubGlobal("document", dom.window.document);
    vi.stubGlobal("localStorage", options.denyStorage ? undefined : dom.window.localStorage);
    vi.stubGlobal("sessionStorage", dom.window.sessionStorage);
    vi.stubGlobal("matchMedia", dom.window.matchMedia);
    const appearanceMode = readSavedAppearanceMode();
    const settings = loadSettings();
    if (options.appearanceOnly) {
      expect(settings).toMatchObject({
        gatewayUrl: "ws://localhost:4177",
        sessionKey: "main",
        lastActiveSessionKey: "main",
        token: "",
        theme: "claw",
        themeMode: "light",
        navCollapsed: false,
      });
      expect(settings.customTheme).toBeUndefined();
      expect(appearanceMode).toBe("light");
      expect(dom.window.localStorage.getItem(prefix + ":ws://localhost:4177")).toBeNull();
      expect(
        dom.window.localStorage.getItem("openclaw.control.currentGateway.v1:ws://localhost:4177"),
      ).toBeNull();
    }
    const nativeTheme = resolveTheme(settings.theme, settings.themeMode);
    if (!options.legacyNight) {
      expect(root.getAttribute("data-theme")).toBe(nativeTheme);
      expect(root.hasAttribute("data-pinkie-night")).toBe(!nativeTheme.endsWith("light"));
    }
    return {
      readyState: dom.window.document.readyState,
      theme: root.getAttribute("data-theme"),
      mode: root.getAttribute("data-theme-mode"),
      night: root.hasAttribute("data-pinkie-night"),
      messages,
    };
  } finally {
    vi.unstubAllGlobals();
    dom.window.close();
  }
}

describe("parser-time night attributes", () => {
  it("selects the active gateway before an unrelated or fallback key", () => {
    expect(
      parseHead({
        storage: {
          [prefix + ":ws://unrelated"]: JSON.stringify({ theme: "dash", themeMode: "light" }),
          [prefix + ":ws://localhost:18789"]: JSON.stringify({ theme: "claw", themeMode: "light" }),
          "openclaw.control.currentGateway.v1:ws://localhost:4177": "ws://selected/",
          [prefix + ":ws://selected"]: JSON.stringify({ theme: "knot", themeMode: "dark" }),
        },
        legacyNight: true,
      }),
    ).toEqual({
      readyState: "loading",
      theme: "openknot",
      mode: "dark",
      night: true,
      messages: [],
    });
  });

  it("matches selected native gateway even when an unrelated gateway was stored first", () => {
    expect(
      parseHead({
        storage: {
          [prefix + ":ws://unrelated"]: JSON.stringify({ theme: "dash", themeMode: "light" }),
          "openclaw.control.currentGateway.v1:ws://localhost:4177": " ws://selected/ ",
          [prefix + ":ws://selected"]: JSON.stringify({ theme: "knot", themeMode: "dark" }),
        },
      }),
    ).toMatchObject({ theme: "openknot", mode: "dark", night: true, messages: [] });
  });

  it("matches native development default, without falling back to a stale page-scope record", () => {
    expect(
      parseHead({
        viteDev: true,
        systemDark: true,
        storage: {
          [prefix + ":ws://localhost:4177"]: JSON.stringify({ theme: "dash", themeMode: "light" }),
        },
      }),
    ).toMatchObject({ theme: "dark", mode: "dark", night: true, messages: [] });
  });

  it("uses the gateway-provided base path to avoid another mount's theme", () => {
    expect(
      parseHead({
        basePath: "/fixture",
        storage: {
          [prefix + ":ws://localhost:4177"]: JSON.stringify({ theme: "claw", themeMode: "light" }),
          [prefix + ":ws://localhost:4177/fixture"]: JSON.stringify({
            theme: "dash",
            themeMode: "dark",
          }),
        },
      }),
    ).toMatchObject({ theme: "dash", mode: "dark", night: true, messages: [] });
  });

  it.each([true, false])("follows system preference when saved (dark=%s)", (systemDark) => {
    expect(
      parseHead({
        storage: {
          [prefix + ":ws://localhost:4177"]: JSON.stringify({ theme: "dash", themeMode: "system" }),
        },
        systemDark,
      }),
    ).toMatchObject({
      readyState: "loading",
      theme: systemDark ? "dash" : "dash-light",
      mode: systemDark ? "dark" : "light",
      night: systemDark,
      messages: [],
    });
  });

  it.each([true, false])(
    "matches native system default with no settings (dark=%s)",
    (systemDark) => {
      expect(parseHead({ systemDark })).toMatchObject({
        theme: systemDark ? "dark" : "light",
        mode: systemDark ? "dark" : "light",
        night: systemDark,
        messages: [],
      });
    },
  );

  it.each([
    ["fresh profile", {}],
    ["bad JSON in the page scope", { [prefix + ":ws://localhost:4177"]: "{bad-json" }],
    ["invalid saved mode", { [prefix + ":ws://localhost:4177"]: '{"themeMode":"purple"}' }],
    ["unrelated scope", { [prefix + ":ws://another-gateway"]: '{"themeMode":"light"}' }],
  ])("uses Product factory dark before modules and at hydration for %s", (_label, storage) => {
    expect(parseHead({ productSurface: true, systemDark: false, storage })).toMatchObject({
      readyState: "loading",
      theme: "dark",
      mode: "dark",
      night: true,
      messages: [],
    });
  });

  it.each(["light", "system"])("keeps the explicitly saved Product mode %s", (themeMode) => {
    expect(
      parseHead({
        productSurface: true,
        systemDark: false,
        storage: {
          [prefix + ":ws://localhost:4177"]: JSON.stringify({ theme: "dash", themeMode }),
        },
      }),
    ).toMatchObject({ theme: "dash-light", mode: "light", night: false, messages: [] });
  });

  it.each([":ws://localhost:18789", ":default", ""])(
    "restores legacy Product appearance from ownerless %s before hydration",
    (suffix) => {
      expect(
        parseHead({
          productSurface: true,
          storage: { [prefix + suffix]: JSON.stringify({ themeMode: "light" }) },
        }),
      ).toMatchObject({ theme: "light", mode: "light", night: false, messages: [] });
    },
  );

  it.each([":ws://localhost:18789", ":default", ""])(
    "restores appearance only, never credentials or other state from %s",
    (suffix) => {
      expect(
        parseHead({
          productSurface: true,
          appearanceOnly: true,
          storage: {
            [prefix + suffix]: JSON.stringify({
              theme: "custom",
              themeMode: "light",
              token: "synthetic-test-only",
              sessionKey: "foreign-session",
              lastActiveSessionKey: "foreign-session",
              navCollapsed: true,
              customTheme: { light: {}, dark: {} },
            }),
          },
        }),
      ).toMatchObject({ theme: "light", mode: "light", night: false });
    },
  );

  it("does not let an appearance fallback claim an explicit gateway, sibling mount, or mismatched record", () => {
    const fallback = JSON.stringify({ themeMode: "light" });
    for (const options of [
      {
        storage: {
          [prefix + ":default"]: fallback,
          "openclaw.control.currentGateway.v1:ws://localhost:4177": "ws://selected",
        },
      },
      {
        basePath: "/fixture",
        storage: { [prefix + ":default"]: fallback, [prefix + ":ws://localhost:18789"]: fallback },
      },
      {
        storage: {
          [prefix + ":ws://localhost:18789"]: JSON.stringify({
            gatewayUrl: "ws://unrelated",
            themeMode: "light",
          }),
        },
      },
    ]) {
      expect(parseHead({ productSurface: true, ...options })).toMatchObject({
        theme: "dark",
        mode: "dark",
        night: true,
        messages: [],
      });
    }
  });

  it("continues from malformed selected-state JSON to the valid mounted Product scope", () => {
    expect(
      parseHead({
        productSurface: true,
        basePath: "/fixture",
        storage: {
          "openclaw.control.currentGateway.v1:ws://localhost:4177/fixture": "ws://remote",
          [prefix + ":ws://remote"]: "{bad-json",
          [prefix + ":ws://localhost:4177/fixture"]: '{"theme":"knot","themeMode":"light"}',
          [prefix + ":ws://localhost:4177/other"]: '{"theme":"dash","themeMode":"dark"}',
        },
      }),
    ).toMatchObject({ theme: "openknot-light", mode: "light", night: false, messages: [] });
  });

  it("preserves native legacy theme aliases when no explicit mode exists", () => {
    expect(
      parseHead({
        storage: {
          [prefix]: JSON.stringify({ theme: "clawdash", gatewayUrl: "ws://localhost:4177" }),
        },
      }),
    ).toMatchObject({
      theme: "dash-light",
      mode: "light",
      night: false,
    });
  });

  it("still sets attributes when storage is inaccessible", () => {
    expect(parseHead({ denyStorage: true, systemDark: true })).toMatchObject({
      theme: "dark",
      mode: "dark",
      night: true,
      messages: [],
    });
  });
});

describe("Product parser before a gateway URL exists", () => {
  it.each([
    [{ [prefix + ":default"]: '{"themeMode":"light"}' }, "light"],
    [{ [prefix]: '{"themeMode":"light"}' }, "light"],
    [{ [prefix + ":default"]: '{"themeMode":"light","gatewayUrl":"ws://another"}' }, "dark"],
    [{ [prefix + ":ws://another"]: '{"themeMode":"light"}' }, "dark"],
    [{ [prefix + ":ws://"]: '{"themeMode":"light"}' }, "dark"],
  ] as const)("uses only unclaimed appearance data in a hostless document", (storage, expected) => {
    const dom = new JSDOM(html.replace("<html ", '<html data-pinkie-native-glass="1" '), {
      url: "about:blank",
      runScripts: "dangerously",
      beforeParse(win) {
        // Native initial documents can expose preferences before navigation
        // supplies a gateway URL. Do not manufacture an owner or migrate state.
        const prefs = new Map(Object.entries(storage));
        Object.defineProperty(win, "localStorage", {
          value: { getItem: (key: string) => prefs.get(key) ?? null },
        });
        Object.defineProperty(win, "matchMedia", { value: () => ({ matches: false }) });
      },
    });
    try {
      const root = dom.window.document.documentElement;
      expect(root.getAttribute("data-theme-mode")).toBe(expected);
      expect(root.hasAttribute("data-pinkie-night")).toBe(expected === "dark");
    } finally {
      dom.window.close();
    }
  });
});
