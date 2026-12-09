// Tests CompatWebService provider registry, selection and readiness.
import { beforeEach, describe, expect, it, vi } from "vitest";
import { CompatWebService } from "./services.js";
import { Context } from "./vendor/cordis/index.js";

let web: CompatWebService;

beforeEach(async () => {
  const ctx = new Context();
  await ctx.plugin(CompatWebService);
  web = (ctx as unknown as { web: CompatWebService }).web;
});

function provider(id: string, available = true) {
  return {
    id,
    available: () => available,
    search: vi.fn(async () => `${id}:search`),
    fetch: vi.fn(async () => `${id}:fetch`),
  };
}

describe("CompatWebService", () => {
  it("lists registered providers with availability, per kind", () => {
    web.registerSearchProvider(provider("s1"));
    web.registerSearchProvider(provider("s2", false));
    web.registerFetchProvider(provider("f1"));
    expect(web.listProviders()).toEqual({
      search: [
        { id: "s1", available: true },
        { id: "s2", available: false },
      ],
      fetch: [{ id: "f1", available: true }],
    });
  });

  it("rejects duplicate ids within a kind but allows the same id across kinds", () => {
    web.registerSearchProvider(provider("x"));
    expect(() => web.registerSearchProvider(provider("x"))).toThrow(
      'a web provider with id "x" is already registered',
    );
    expect(() => web.registerFetchProvider(provider("x"))).not.toThrow();
  });

  it("disposer removes the provider", () => {
    const dispose = web.registerSearchProvider(provider("s1"));
    dispose();
    expect(web.listProviders().search).toEqual([]);
  });

  it("search and fetch use the first available provider and pass the signal", async () => {
    const down = provider("down", false);
    const up = provider("up");
    web.registerSearchProvider(down);
    web.registerSearchProvider(up);
    web.registerFetchProvider(up);
    const signal = new AbortController().signal;
    await expect(web.search({ q: 1 }, signal)).resolves.toBe("up:search");
    expect(up.search).toHaveBeenCalledWith({ q: 1 }, signal);
    expect(down.search).not.toHaveBeenCalled();
    await expect(web.fetch({ url: "u" })).resolves.toBe("up:fetch");
  });

  it("throws WEB_PROVIDER_UNAVAILABLE when no provider is available", async () => {
    await expect(web.search({})).rejects.toMatchObject({ code: "WEB_PROVIDER_UNAVAILABLE" });
    web.registerFetchProvider(provider("f", false));
    await expect(web.fetch({})).rejects.toThrow("没有可用的网页抓取提供方。");
  });

  it("searchReady / fetchReady reflect availability", async () => {
    await expect(web.searchReady()).resolves.toBe(false);
    await expect(web.fetchReady()).resolves.toBe(false);
    web.registerSearchProvider(provider("s"));
    web.registerFetchProvider(provider("f", false));
    await expect(web.searchReady()).resolves.toBe(true);
    await expect(web.fetchReady()).resolves.toBe(false);
  });
});
