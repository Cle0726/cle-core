// /metre/ static hosting and CSP regression tests.
import fs from "node:fs/promises";
import type { IncomingMessage } from "node:http";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { handleMetreWebHttpRequest, resolveMetreWebRoot } from "./metre-web.js";
import { makeMockHttpResponse } from "./test-http-response.js";

async function withMetreRoot<T>(fn: (controlUiDist: string, metreDist: string) => Promise<T>) {
  const dist = await fs.mkdtemp(path.join(os.tmpdir(), "metre-web-"));
  const controlUiDist = path.join(dist, "control-ui");
  const metreDist = path.join(dist, "metre-web");
  await fs.mkdir(controlUiDist);
  await fs.mkdir(metreDist);
  try {
    return await fn(controlUiDist, metreDist);
  } finally {
    await fs.rm(dist, { recursive: true, force: true });
  }
}

function runRequest(
  url: string,
  controlUiRootPath: string,
  method: "GET" | "HEAD" | "POST" = "GET",
) {
  const { res, end, setHeader } = makeMockHttpResponse();
  const headers = new Map<string, string>();
  setHeader.mockImplementation((name: string, value: string) => {
    headers.set(name.toLowerCase(), String(value));
  });
  return handleMetreWebHttpRequest({ url, method } as IncomingMessage, res, {
    controlUiRoot: { kind: "resolved", path: controlUiRootPath },
  }).then((handled) => ({ handled, res, end, headers }));
}

describe("resolveMetreWebRoot", () => {
  it("resolves dist/metre-web alongside dist/control-ui", () => {
    expect(
      resolveMetreWebRoot({ kind: "resolved", path: path.join("repo", "dist", "control-ui") }),
    ).toBe(path.resolve("repo", "dist", "metre-web"));
  });

  it("refuses invalid or missing roots", () => {
    expect(resolveMetreWebRoot({ kind: "missing" })).toBeNull();
    expect(resolveMetreWebRoot({ kind: "invalid", path: "/bad" })).toBeNull();
  });
});

describe("handleMetreWebHttpRequest", () => {
  it("ignores paths outside the /metre namespace", async () => {
    await withMetreRoot(async (controlUiDist) => {
      const { handled } = await runRequest("/", controlUiDist);
      expect(handled).toBe(false);
    });
  });

  it("redirects /metre with the original query string", async () => {
    await withMetreRoot(async (controlUiDist) => {
      const { handled, res, headers } = await runRequest("/metre?session=abc", controlUiDist);
      expect(handled).toBe(true);
      expect(res.statusCode).toBe(302);
      expect(headers.get("location")).toBe("/metre/?session=abc");
    });
  });

  it("serves index.html for /metre/ with strict security headers", async () => {
    await withMetreRoot(async (controlUiDist, metreDist) => {
      await fs.writeFile(
        path.join(metreDist, "index.html"),
        '<!doctype html><html lang="zh-CN"><metre-app></metre-app></html>',
      );
      const { handled, res, end, headers } = await runRequest("/metre/", controlUiDist);
      expect(handled).toBe(true);
      expect(res.statusCode).toBe(200);
      expect(String(end.mock.calls[0]?.[0])).toContain('lang="zh-CN"');
      expect(headers.get("x-frame-options")).toBe("DENY");
      expect(headers.get("x-content-type-options")).toBe("nosniff");
      expect(headers.get("referrer-policy")).toBe("no-referrer");
      const csp = headers.get("content-security-policy") ?? "";
      expect(csp).toContain("frame-ancestors 'none'");
      expect(csp).toContain("object-src 'none'");
    });
  });

  it("rejects path traversal outside dist/metre-web", async () => {
    await withMetreRoot(async (controlUiDist, metreDist) => {
      await fs.writeFile(path.join(metreDist, "index.html"), "<html></html>");
      const { handled, res } = await runRequest("/metre/%2e%2e%2findex.html", controlUiDist);
      expect(handled).toBe(true);
      expect(res.statusCode).toBe(404);
    });
  });

  it("returns 404 for missing static assets instead of the SPA fallback", async () => {
    await withMetreRoot(async (controlUiDist, metreDist) => {
      await fs.writeFile(path.join(metreDist, "index.html"), "<html></html>");
      const { handled, res } = await runRequest("/metre/assets/missing.js", controlUiDist);
      expect(handled).toBe(true);
      expect(res.statusCode).toBe(404);
    });
  });

  it("serves bootstrap config with metreWebEnabled", async () => {
    await withMetreRoot(async (controlUiDist) => {
      const { handled, res, end } = await runRequest(
        "/metre/control-ui-config.json",
        controlUiDist,
      );
      expect(handled).toBe(true);
      expect(res.statusCode).toBe(200);
      const payload = JSON.parse(String(end.mock.calls[0]?.[0])) as {
        basePath: string;
        metreWebEnabled: boolean;
      };
      expect(payload.basePath).toBe("/metre");
      expect(payload.metreWebEnabled).toBe(true);
    });
  });
});
