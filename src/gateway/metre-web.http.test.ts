// /metre/ static hosting and CSP regression tests.
import fs from "node:fs/promises";
import type { IncomingMessage } from "node:http";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { setMetreWebEnabled } from "../infra/metre-web-preference.js";
import { closeOpenClawStateDatabaseForTest } from "../state/openclaw-state-db.js";
import { withTempDir } from "../test-utils/temp-dir.js";
import { handleMetreWebHttpRequest, resolveMetreWebRoot } from "./metre-web.js";
import { makeMockHttpResponse } from "./test-http-response.js";

// Closes the cached shared-state handle before the temp dir is removed: on Windows an
// open sqlite/-shm file fails the directory's unlink with EBUSY.
async function withMetreWebStateDir<T>(run: (stateDir: string) => Promise<T>): Promise<T> {
  return withTempDir("openclaw-metre-web-http-", async (stateDir) => {
    try {
      return await run(stateDir);
    } finally {
      closeOpenClawStateDatabaseForTest();
    }
  });
}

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

type RunRequestOptions = {
  kind?: "bundled" | "resolved";
  basePath?: string;
  metreWebStateDir?: string;
};

function runRequest(
  url: string,
  controlUiRootPath: string,
  method: "GET" | "HEAD" | "POST" = "GET",
  options: RunRequestOptions = {},
) {
  const { res, end, setHeader } = makeMockHttpResponse();
  const headers = new Map<string, string>();
  setHeader.mockImplementation((name: string, value: string) => {
    headers.set(name.toLowerCase(), String(value));
  });
  return handleMetreWebHttpRequest({ url, method } as IncomingMessage, res, {
    basePath: options.basePath,
    controlUiRoot: { kind: options.kind ?? "resolved", path: controlUiRootPath },
    metreWebStateDir: options.metreWebStateDir,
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

  it("serves bootstrap config with metreWebEnabled false by default (fail closed)", async () => {
    await withMetreRoot(async (controlUiDist) => {
      await withMetreWebStateDir(async (stateDir) => {
        const { handled, res, end } = await runRequest(
          "/metre/control-ui-config.json",
          controlUiDist,
          "GET",
          { metreWebStateDir: stateDir },
        );
        expect(handled).toBe(true);
        expect(res.statusCode).toBe(200);
        const payload = JSON.parse(String(end.mock.calls[0]?.[0])) as {
          basePath: string;
          metreWebEnabled: boolean;
        };
        expect(payload.basePath).toBe("/metre");
        expect(payload.metreWebEnabled).toBe(false);
      });
    });
  });

  it("serves bootstrap config with metreWebEnabled true once the preference is set", async () => {
    await withMetreRoot(async (controlUiDist) => {
      await withMetreWebStateDir(async (stateDir) => {
        await setMetreWebEnabled(true, stateDir);
        const { handled, res, end } = await runRequest(
          "/metre/control-ui-config.json",
          controlUiDist,
          "GET",
          { metreWebStateDir: stateDir },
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

  it("allows hardlinks for bundled roots but rejects them for resolved roots", async () => {
    await withMetreRoot(async (controlUiDist, metreDist) => {
      const indexSource = path.join(metreDist, "index-source.html");
      const scriptSource = path.join(metreDist, "app-source.js");
      await fs.writeFile(indexSource, "<html><body>metre</body></html>");
      await fs.mkdir(path.join(metreDist, "assets"));
      await fs.writeFile(scriptSource, "console.log('metre');");
      await fs.link(indexSource, path.join(metreDist, "index.html"));
      await fs.link(scriptSource, path.join(metreDist, "assets", "app.js"));

      for (const url of ["/metre/", "/metre/assets/app.js"]) {
        const bundled = await runRequest(url, controlUiDist, "GET", { kind: "bundled" });
        expect(bundled.handled).toBe(true);
        expect(bundled.res.statusCode).toBe(200);

        const resolved = await runRequest(url, controlUiDist);
        expect(resolved.handled).toBe(true);
        expect(resolved.res.statusCode).toBe(404);
      }
    });
  });

  it("rewrites index asset URLs for a non-root basePath, including SPA fallback", async () => {
    await withMetreRoot(async (controlUiDist, metreDist) => {
      const html =
        '<script type="module" src="/metre/assets/index.js"></script>' +
        '<link rel="stylesheet" href="/metre/assets/index.css">';
      await fs.writeFile(path.join(metreDist, "index.html"), html);

      for (const url of ["/app/metre/", "/app/metre/threads/t-1"]) {
        const { handled, res, end } = await runRequest(url, controlUiDist, "GET", {
          basePath: "/app",
        });
        expect(handled).toBe(true);
        expect(res.statusCode).toBe(200);
        const body = String(end.mock.calls[0]?.[0]);
        expect(body).toContain('src="/app/metre/assets/index.js"');
        expect(body).toContain('href="/app/metre/assets/index.css"');
        expect(body).not.toContain('src="/metre/assets/index.js"');
        expect(body).not.toContain('href="/metre/assets/index.css"');
      }
    });
  });

  it("keeps index asset URLs unchanged without a basePath", async () => {
    await withMetreRoot(async (controlUiDist, metreDist) => {
      const html =
        '<script type="module" src="/metre/assets/index.js"></script>' +
        '<link rel="stylesheet" href="/metre/assets/index.css">';
      await fs.writeFile(path.join(metreDist, "index.html"), html);

      const { handled, res, end } = await runRequest("/metre/", controlUiDist);
      expect(handled).toBe(true);
      expect(res.statusCode).toBe(200);
      const body = String(end.mock.calls[0]?.[0]);
      expect(body).toContain('src="/metre/assets/index.js"');
      expect(body).toContain('href="/metre/assets/index.css"');
    });
  });

  it("returns an empty body for HEAD requests with the same headers", async () => {
    await withMetreRoot(async (controlUiDist, metreDist) => {
      await fs.writeFile(path.join(metreDist, "index.html"), "<html>metre</html>");
      const get = await runRequest("/app/metre/", controlUiDist, "GET", { basePath: "/app" });
      const head = await runRequest("/app/metre/", controlUiDist, "HEAD", { basePath: "/app" });
      expect(head.handled).toBe(true);
      expect(head.res.statusCode).toBe(200);
      expect(String(head.end.mock.calls[0]?.[0] ?? "")).toBe("");
      expect(head.headers.get("content-type")).toBe(get.headers.get("content-type"));
      expect(head.headers.get("cache-control")).toBe(get.headers.get("cache-control"));
    });
  });

  it("serves mjs, font, and wasm assets with the expected MIME types", async () => {
    await withMetreRoot(async (controlUiDist, metreDist) => {
      const assets = path.join(metreDist, "assets");
      await fs.mkdir(assets);
      const cases = [
        ["index.mjs", "application/javascript; charset=utf-8"],
        ["index.woff2", "font/woff2"],
        ["index.woff", "font/woff"],
        ["index.ttf", "font/ttf"],
        ["index.otf", "font/otf"],
        ["index.wasm", "application/wasm"],
      ] as const;
      for (const [name] of cases) {
        await fs.writeFile(path.join(assets, name), "asset");
      }

      for (const [name, contentType] of cases) {
        const { handled, res, headers } = await runRequest(`/metre/assets/${name}`, controlUiDist);
        expect(handled).toBe(true);
        expect(res.statusCode).toBe(200);
        expect(headers.get("content-type")).toBe(contentType);
      }
    });
  });

  it("returns 404 for missing mjs and woff2 assets instead of the SPA fallback", async () => {
    await withMetreRoot(async (controlUiDist, metreDist) => {
      await fs.writeFile(path.join(metreDist, "index.html"), "<html>metre</html>");
      for (const name of ["missing.mjs", "missing.woff2"]) {
        const { handled, res } = await runRequest(`/metre/assets/${name}`, controlUiDist);
        expect(handled).toBe(true);
        expect(res.statusCode).toBe(404);
      }
    });
  });

  it("rejects backslash traversal sequences", async () => {
    await withMetreRoot(async (controlUiDist, metreDist) => {
      await fs.writeFile(path.join(metreDist, "index.html"), "<html>metre</html>");
      const { handled, res } = await runRequest("/metre/%2e%2e%5cindex.html", controlUiDist);
      expect(handled).toBe(true);
      expect(res.statusCode).toBe(404);
    });
  });
});
