import fs from "node:fs/promises";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
  fakeFetch,
  githubRoutes,
  makeTempDir,
  packageJson,
  packDir,
  writeEchoPlugin,
  writePackage,
} from "./fixtures.test-helpers.js";
import { searchMarketPlugins, VETTED_ENTRIES } from "./market.js";

const dirs: string[] = [];
async function tmp() {
  const dir = await makeTempDir();
  dirs.push(dir);
  return dir;
}

afterEach(async () => {
  await Promise.all(dirs.splice(0).map((dir) => fs.rm(dir, { recursive: true, force: true })));
});

const SEARCH_URL =
  "https://api.github.com/search/repositories?q=topic%3Adsh-plugin&sort=stars&order=desc&per_page=30";

function searchResponse(items: unknown[]) {
  return { body: JSON.stringify({ items }), type: "application/json" };
}

describe("searchMarketPlugins", () => {
  it("returns the vetted list (merged, star-sorted) when GitHub search has no extra hits", async () => {
    const fetcher = fakeFetch({ [SEARCH_URL]: searchResponse([]) });
    const result = await searchMarketPlugins({}, { fetchImpl: fetcher.impl });
    expect(result.degraded).toBeUndefined();
    expect(result.results.map((entry) => entry.repo)).toEqual(
      [...VETTED_ENTRIES].sort((a, b) => b.stars - a.stars).map((entry) => entry.repo),
    );
    // dsh-purge is the vetted negative-case example and must stay flagged.
    const purge = result.results.find((entry) => entry.repo === "dsh-purge");
    expect(purge?.compatible).toBe(false);
    expect(purge?.incompatibleReason).toBeTruthy();
  });

  it("filters the vetted list by query (name/description/owner match, case-insensitive)", async () => {
    const fetcher = fakeFetch({
      "https://api.github.com/search/repositories?q=topic%3Adsh-plugin%20secure&sort=stars&order=desc&per_page=30":
        searchResponse([]),
    });
    const result = await searchMarketPlugins({ query: "SECURE" }, { fetchImpl: fetcher.impl });
    expect(result.results).toHaveLength(1);
    expect(result.results[0]?.repo).toBe("dsh-secure-audit");
  });

  it("inspects a live GitHub hit with the real static gate and reports its verdict", async () => {
    const work = await tmp();
    const commit = "111111111111111111111111111111111111111a";
    const tool = await packDir(await writeEchoPlugin(path.join(work, "tool"), "dsh-live-tool"));
    const fetcher = fakeFetch({
      [SEARCH_URL]: searchResponse([
        {
          full_name: "live-owner/dsh-live-tool",
          owner: { login: "live-owner" },
          name: "dsh-live-tool",
          description: "a live sample",
          stargazers_count: 7,
        },
      ]),
      ...githubRoutes("live-owner/dsh-live-tool", commit, tool),
    });
    const result = await searchMarketPlugins({}, { fetchImpl: fetcher.impl });
    const hit = result.results.find((entry) => entry.repo === "dsh-live-tool");
    expect(hit).toBeDefined();
    expect(hit?.compatible).toBe(true);
    expect(hit?.stars).toBe(7);
    expect(hit?.sourceSpec).toBe("https://github.com/live-owner/dsh-live-tool");
  });

  it("reports a live hit that injects a disallowed service as incompatible", async () => {
    const work = await tmp();
    const commit = "222222222222222222222222222222222222222b";
    const uiPlugin = await packDir(
      await writePackage(path.join(work, "ui"), {
        "package.json": packageJson("dsh-live-ui"),
        "index.js": "export const inject = ['webServer', 'slots']\nexport function apply(ctx) {}",
      }),
    );
    const fetcher = fakeFetch({
      [SEARCH_URL]: searchResponse([
        {
          full_name: "live-owner/dsh-live-ui",
          owner: { login: "live-owner" },
          name: "dsh-live-ui",
          stargazers_count: 2,
        },
      ]),
      ...githubRoutes("live-owner/dsh-live-ui", commit, uiPlugin),
    });
    const result = await searchMarketPlugins({}, { fetchImpl: fetcher.impl });
    const hit = result.results.find((entry) => entry.repo === "dsh-live-ui");
    expect(hit?.compatible).toBe(false);
    expect(hit?.incompatibleReason).toBeTruthy();
  });

  it("falls back to vetted/cached entries with degraded:true when GitHub search is unreachable", async () => {
    const fetcher = fakeFetch({});
    const result = await searchMarketPlugins({}, { fetchImpl: fetcher.impl });
    expect(result.degraded).toBe(true);
    expect(result.results.length).toBe(VETTED_ENTRIES.length);
  });

  it("respects limit", async () => {
    const fetcher = fakeFetch({ [SEARCH_URL]: searchResponse([]) });
    const result = await searchMarketPlugins({ limit: 2 }, { fetchImpl: fetcher.impl });
    expect(result.results).toHaveLength(2);
  });
});
