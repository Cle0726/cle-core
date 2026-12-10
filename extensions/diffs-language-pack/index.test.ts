// Diffs Language Pack tests cover route registration and the viewer asset HTTP handler.
import type { IncomingMessage, ServerResponse } from "node:http";
import { createTestPluginApi } from "openclaw/plugin-sdk/plugin-test-api";
import { beforeEach, describe, expect, it, vi } from "vitest";

const fsMock = vi.hoisted(() => ({ stat: vi.fn(), readFile: vi.fn() }));
vi.mock("node:fs/promises", () => ({ default: fsMock, ...fsMock }));

import plugin from "./index.js";
import {
  VIEWER_LOADER_PATH,
  VIEWER_RUNTIME_PATH,
  resolveViewerRuntimeFileUrl,
} from "./src/viewer-assets.js";

type Handler = (req: IncomingMessage, res: ServerResponse) => Promise<boolean>;

function registerHandler(): { handler: Handler; route: Record<string, unknown> } {
  const registerHttpRoute = vi.fn();
  plugin.register(createTestPluginApi({ registerHttpRoute }));
  const route = registerHttpRoute.mock.calls[0]?.[0] as Record<string, unknown>;
  return { handler: route.handler as Handler, route };
}

function makeRes() {
  const headers: Record<string, string> = {};
  const raw = {
    statusCode: 0,
    setHeader: (k: string, v: string) => {
      headers[k] = v;
    },
    end: vi.fn(),
  };
  return { res: raw as unknown as ServerResponse, raw, headers };
}

function req(method: string, url?: string) {
  return { method, url } as IncomingMessage;
}

let mtime = 1;
beforeEach(() => {
  mtime += 1;
  fsMock.stat.mockReset().mockImplementation(async () => ({ mtimeMs: mtime }));
  fsMock.readFile.mockReset().mockResolvedValue(Buffer.from("console.log(1);"));
});

describe("diffs-language-pack plugin", () => {
  it("registers a prefix plugin-auth route", () => {
    expect(plugin.id).toBe("diffs-language-pack");
    const { route } = registerHandler();
    expect(route.path).toBe("/plugins/diffs-language-pack");
    expect(route.auth).toBe("plugin");
    expect(route.match).toBe("prefix");
  });

  it("declines requests outside the asset prefix and missing urls", async () => {
    const { handler } = registerHandler();
    const a = makeRes();
    expect(await handler(req("GET", "/plugins/other"), a.res)).toBe(false);
    const b = makeRes();
    expect(await handler(req("GET", undefined), b.res)).toBe(false);
    expect(a.raw.end).not.toHaveBeenCalled();
  });

  it("rejects non-GET/HEAD methods with 405", async () => {
    const { handler } = registerHandler();
    const { res, raw, headers } = makeRes();
    expect(await handler(req("POST", VIEWER_LOADER_PATH), res)).toBe(true);
    expect(raw.statusCode).toBe(405);
    expect(raw.end).toHaveBeenCalledWith("Method not allowed");
    expect(headers["content-type"]).toBe("text/plain; charset=utf-8");
    expect(headers["x-content-type-options"]).toBe("nosniff");
  });

  it("returns 404 for unknown assets", async () => {
    const { handler } = registerHandler();
    const { res, raw } = makeRes();
    const url = "/plugins/diffs-language-pack/assets/nope.js";
    expect(await handler(req("GET", url), res)).toBe(true);
    expect(raw.statusCode).toBe(404);
    expect(raw.end).toHaveBeenCalledWith("Asset not found");
  });

  it("serves the runtime with immutable caching", async () => {
    const { handler } = registerHandler();
    const { res, raw, headers } = makeRes();
    await handler(req("GET", VIEWER_RUNTIME_PATH), res);
    expect(raw.statusCode).toBe(200);
    expect(headers["cache-control"]).toBe("public, max-age=31536000, immutable");
    expect(headers["content-type"]).toBe("text/javascript; charset=utf-8");
    expect(headers["referrer-policy"]).toBe("no-referrer");
    expect(Buffer.isBuffer(raw.end.mock.calls[0]?.[0])).toBe(true);
  });

  it("serves a hashed loader with no-store caching", async () => {
    const { handler } = registerHandler();
    const { res, raw, headers } = makeRes();
    await handler(req("GET", `${VIEWER_LOADER_PATH}?x=1`), res);
    expect(headers["cache-control"]).toBe("no-store, max-age=0");
    expect(raw.end.mock.calls[0]?.[0]).toMatch(
      /^import "\.\/viewer-runtime\.js\?v=[0-9a-f]{12}";\n$/,
    );
  });

  it("answers HEAD without a body", async () => {
    const { handler } = registerHandler();
    const { res, raw } = makeRes();
    await handler(req("HEAD", VIEWER_RUNTIME_PATH), res);
    expect(raw.statusCode).toBe(200);
    expect(raw.end).toHaveBeenCalledWith();
  });

  it("falls back to the second candidate path when the first is missing", async () => {
    fsMock.stat.mockReset();
    fsMock.stat
      .mockRejectedValueOnce(Object.assign(new Error("nope"), { code: "ENOENT" }))
      .mockResolvedValue({ mtimeMs: 999 });
    const url = await resolveViewerRuntimeFileUrl();
    expect(url.pathname.endsWith("/../assets/viewer-runtime.js")).toBe(false);
    expect(url.pathname.endsWith("/assets/viewer-runtime.js")).toBe(true);
  });

  it("rethrows ENOENT when every candidate is missing", async () => {
    fsMock.stat.mockReset().mockRejectedValue(Object.assign(new Error("gone"), { code: "ENOENT" }));
    await expect(resolveViewerRuntimeFileUrl()).rejects.toThrow("gone");
  });
});
