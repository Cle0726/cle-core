import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";
import { describe, expect, it } from "vitest";

const html = readFileSync("index.html", "utf8");

function check({
  product = true,
  saved,
  query = "",
  switching,
  handoff,
  blocked = false,
}: {
  product?: boolean;
  saved?: string;
  query?: string;
  switching?: boolean;
  handoff?: string;
  blocked?: boolean;
} = {}) {
  // Execute the actual parser script against an isolated DOM/storage facade.
  // The separate browser test exercises full index.html and first-frame CSS.
  const scripts = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)].map((match) => match[1]);
  const script = scripts.find((source) =>
    source.includes("The packaged Product can restore Metre"),
  );
  expect(script).toBeDefined();
  const attributes = new Map<string, string>([["data-theme-mode", "dark"]]);
  if (product) {
    attributes.set("data-pinkie-native-glass", "1");
  }
  const local = new Map<string, string>();
  const session = new Map<string, string>();
  if (saved !== undefined) {
    local.set("laolao:active-mode", saved);
  }
  if (switching) {
    session.set("laolao:skip-entry-splash", "1");
  }
  if (handoff !== undefined) {
    session.set("laolao:mode-handoff", handoff);
  }
  const storage = (values: Map<string, string>) => ({
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => values.set(key, value),
    removeItem: (key: string) => values.delete(key),
  });
  const win = {
    location: { href: "https://ui.example/chat" + query },
    get localStorage() {
      if (blocked) {
        throw new Error("storage denied");
      }
      return storage(local);
    },
    sessionStorage: storage(session),
  };
  runInNewContext(script!, {
    window: win,
    URL,
    document: {
      documentElement: {
        getAttribute: (key: string) => attributes.get(key) ?? null,
        setAttribute: (key: string, value: string) => attributes.set(key, value),
        removeAttribute: (key: string) => attributes.delete(key),
      },
    },
  });
  return {
    marker: attributes.has("data-laolao-splash-metre"),
    mode: attributes.get("data-laolao-mode") ?? null,
    theme: attributes.get("data-theme-mode"),
    carried: session.get("laolao:mode-handoff") ?? null,
    saved: local.get("laolao:active-mode") ?? null,
  };
}

describe("Product cold Metre splash parser", () => {
  it("marks the saved Metre before deferred boot, without taking mode ownership or writing storage", () => {
    const handoff = '{"mode":"chat","progress":82}';
    expect(check({ saved: "metre", handoff })).toEqual({
      marker: true,
      mode: null,
      theme: "dark",
      carried: handoff,
      saved: "metre",
    });
  });

  it.each([
    {},
    { saved: "chat" },
    { saved: "project" },
    { saved: "thinking" },
    { saved: "learning" },
    { saved: "unrestricted" },
    { saved: "unknown" },
    { saved: "metre", product: false },
    { saved: "metre", query: "?session=agent:other:synthetic" },
    { saved: "metre", query: "?session=agent:main:synthetic" },
    { saved: "metre", query: "?session=agent:learning:synthetic" },
    { saved: "metre", query: "?laolao-dock=1" },
    { query: "?laolao-switch=1" },
    { switching: true },
    { blocked: true },
  ])("does not pre-mark an unrelated, handoff, docked or bare page: %j", (options) => {
    expect(check(options)).toMatchObject({ marker: false, mode: null });
  });

  it.each([
    { query: "?session=agent%3Ametre%3Asynthetic" },
    { saved: "chat", query: "?session=agent:metre:synthetic" },
    { blocked: true, query: "?session=agent:metre:synthetic" },
    { handoff: '{"mode":"chat"}', query: "?session=agent:metre:synthetic" },
    { handoff: '{"mode":"metre"}', query: "?laolao-switch=1&session=agent:main:synthetic" },
    { handoff: '{"mode":"metre"}', switching: true, saved: "chat" },
    { handoff: "{", switching: true, query: "?session=agent:metre:synthetic" },
    { saved: "metre", query: "?laolao-switch=1" },
    { saved: "metre", switching: true },
  ])(
    "chooses the active handoff, then the URL agent, then saved Metre before boot: %j",
    (options) => {
      expect(check(options)).toMatchObject({
        marker: true,
        mode: null,
        carried: options.handoff ?? null,
        saved: options.saved ?? null,
      });
    },
  );

  it.each([
    {
      saved: "metre",
      handoff: '{"mode":"learning"}',
      query: "?laolao-switch=1&session=agent:metre:synthetic",
    },
    {
      saved: "metre",
      handoff: '{"mode":"chat"}',
      switching: true,
      query: "?session=agent:metre:synthetic",
    },
    { saved: "chat", handoff: '{"mode":"metre"}', query: "?session=agent:main:synthetic" },
    { product: false, query: "?session=agent:metre:synthetic" },
  ])(
    "does not pre-mark outside Product or when a higher-priority route is not Metre: %j",
    (options) => {
      expect(check(options)).toMatchObject({ marker: false, mode: null });
    },
  );

  it("still marks saved Metre when its cold route confirms it", () => {
    expect(check({ saved: "metre", query: "?session=agent:metre:synthetic" })).toMatchObject({
      marker: true,
    });
  });
});
