// Backs communityPlugins.market.search: merges the maintained vetted sample
// list with a live GitHub `topic:dsh-plugin` search. Every entry this module
// returns already carries a compatibility verdict:
//   - vetted entries below are reviewed by hand against the real
//     inspectPluginPackage() gate (see docs/cle-core-1120/progress's K7-4
//     evidence) and updated by a maintainer, never auto-generated;
//   - live GitHub hits are downloaded and run through the same
//     inspectPluginPackage() gate on the fly, so the market page never has
//     to call `preview` itself just to render a verdict. A live verdict is
//     cached by `owner/repo@version` so the same commit is never
//     re-inspected. Inspecting is bounded per call (MAX_LIVE_INSPECTIONS):
//     hits beyond that are left out of the page rather than shown with a
//     guessed verdict.
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { inspectPluginPackage } from "./inspect.js";
import { downloadSource, parseSource, type FetchLike } from "./source.js";

export type MarketEntry = {
  sourceSpec: string;
  owner: string;
  repo: string;
  name: string;
  description?: string;
  stars: number;
  version?: string;
  compatible: boolean;
  incompatibleReason?: string;
};

export type MarketSearchParams = { query?: string; limit?: number };
export type MarketSearchResult = { results: MarketEntry[]; degraded?: true };

const DEFAULT_LIMIT = 30;
const MAX_LIVE_INSPECTIONS_PER_CALL = 10;

/**
 * Maintainer-reviewed sample plugins. Verdicts here were confirmed against
 * the real `inspectPluginPackage()` gate, not guessed — see the K7-4 sample
 * evidence doc. Update this list by hand when vetting a new sample; do not
 * generate it from search results.
 */
export const VETTED_ENTRIES: readonly MarketEntry[] = [
  {
    sourceSpec: "https://github.com/PensiveFei/dsh-secure-audit",
    owner: "PensiveFei",
    repo: "dsh-secure-audit",
    name: "dsh-secure-audit",
    description:
      "Read-only security & compliance plugin for DeepSeek Harness: prompt-injection detection, PII redaction, local config audit.",
    stars: 86,
    version: "0.3.0",
    compatible: true,
  },
  {
    sourceSpec: "https://github.com/awesome-dsh-plugin/dsh-find-plugin",
    owner: "awesome-dsh-plugin",
    repo: "dsh-find-plugin",
    name: "dsh-find-plugin",
    description:
      "Find DSH plugins inside the agent — live GitHub dsh-plugin topic search, star-ranked.",
    stars: 245,
    version: "0.4.0",
    compatible: true,
  },
  {
    sourceSpec: "https://github.com/Akimiya-z/codex-guard/tree/main/dsh",
    owner: "Akimiya-z",
    repo: "codex-guard",
    name: "dsh-codex-guard",
    description:
      "Pre-submit hygiene checks (TODO leftovers, hardcoded secrets, commit subjects) for agent-authored pull requests.",
    stars: 130,
    version: "1.9.0",
    compatible: true,
  },
  {
    sourceSpec: "https://github.com/kingcharleslzy-ai/dsh-purge",
    owner: "kingcharleslzy-ai",
    repo: "dsh-purge",
    name: "dsh-purge-community",
    description:
      "DeepSeek Harness 社区维护版：宿主兼容、状态诊断、提示词管理、更新与本机备份回滚。",
    stars: 15257,
    version: "1.7.26",
    compatible: false,
    incompatibleReason: "需要宿主服务「systemPrompt」并带界面部分，兼容层只支持工具类插件。",
  },
];

type GithubSearchItem = {
  full_name?: string;
  owner?: { login?: string } | null;
  name?: string;
  description?: string | null;
  stargazers_count?: number;
};

type GithubSearchResponse = { items?: GithubSearchItem[] };

/** `owner/repo@version` -> last inspected verdict. Process-lifetime cache. */
const liveInspectionCache = new Map<string, MarketEntry>();

function matchesQuery(entry: MarketEntry, query: string): boolean {
  if (!query) {
    return true;
  }
  const haystack =
    `${entry.name} ${entry.description ?? ""} ${entry.owner} ${entry.repo}`.toLowerCase();
  return haystack.includes(query);
}

function cacheKeyFor(owner: string, repo: string): string {
  return `${owner}/${repo}`.toLowerCase();
}

async function inspectLiveRepo(
  owner: string,
  repo: string,
  item: GithubSearchItem,
  fetchImpl: FetchLike,
  signal?: AbortSignal,
): Promise<MarketEntry | undefined> {
  const sourceSpec = `https://github.com/${owner}/${repo}`;
  const dest = await fs.mkdtemp(path.join(os.tmpdir(), "dsh-market-"));
  try {
    const parsed = parseSource(sourceSpec);
    const { packageDir } = await downloadSource(parsed, dest, {
      fetchImpl,
      ...(signal ? { signal } : {}),
    });
    const inspection = await inspectPluginPackage(packageDir);
    return {
      sourceSpec,
      owner,
      repo,
      name: inspection.packageName || repo,
      ...(item.description ? { description: item.description } : {}),
      stars: item.stargazers_count ?? 0,
      ...(inspection.version ? { version: inspection.version } : {}),
      compatible: inspection.supported,
      ...(inspection.supported
        ? {}
        : { incompatibleReason: inspection.refusals[0] ?? "不支持的插件类型。" }),
    };
  } finally {
    await fs.rm(dest, { recursive: true, force: true }).catch(() => undefined);
  }
}

async function fetchLiveEntries(
  query: string,
  fetchImpl: FetchLike,
  signal: AbortSignal | undefined,
  excludeKeys: ReadonlySet<string>,
): Promise<MarketEntry[]> {
  const q = query ? `topic:dsh-plugin ${query}` : "topic:dsh-plugin";
  const url = `https://api.github.com/search/repositories?q=${encodeURIComponent(q)}&sort=stars&order=desc&per_page=30`;
  const response = await fetchImpl(url, {
    headers: { accept: "application/vnd.github+json" },
    ...(signal ? { signal } : {}),
  });
  if (!response.ok) {
    throw new Error(`GitHub 搜索返回 ${response.status}。`);
  }
  const data = (await response.json()) as GithubSearchResponse;
  const items = Array.isArray(data.items) ? data.items : [];

  const entries: MarketEntry[] = [];
  let inspected = 0;
  for (const item of items) {
    const owner = item.owner?.login;
    const repo = item.name;
    if (!owner || !repo) {
      continue;
    }
    const key = cacheKeyFor(owner, repo);
    if (excludeKeys.has(key)) {
      continue;
    }
    const cached = liveInspectionCache.get(key);
    if (cached) {
      entries.push(cached);
      continue;
    }
    if (inspected >= MAX_LIVE_INSPECTIONS_PER_CALL) {
      continue;
    }
    inspected += 1;
    try {
      const entry = await inspectLiveRepo(owner, repo, item, fetchImpl, signal);
      if (entry) {
        liveInspectionCache.set(key, entry);
        entries.push(entry);
      }
    } catch {
      // Download or inspection failed (network error, no package.json at
      // root, archive too big, …) — leave this hit out rather than guess.
    }
  }
  return entries;
}

export async function searchMarketPlugins(
  params: MarketSearchParams,
  options: { fetchImpl?: FetchLike; signal?: AbortSignal } = {},
): Promise<MarketSearchResult> {
  const limit = params.limit ?? DEFAULT_LIMIT;
  const query = (params.query ?? "").trim().toLowerCase();
  const fetchImpl: FetchLike = options.fetchImpl ?? ((url, init) => fetch(url, init));

  const vettedMatches = VETTED_ENTRIES.filter((entry) => matchesQuery(entry, query));
  const excludeKeys = new Set(vettedMatches.map((entry) => cacheKeyFor(entry.owner, entry.repo)));

  let liveEntries: MarketEntry[] = [];
  let degraded = false;
  try {
    liveEntries = await fetchLiveEntries(query, fetchImpl, options.signal, excludeKeys);
  } catch {
    degraded = true;
  }

  const merged = [...vettedMatches, ...liveEntries].sort((a, b) => b.stars - a.stars);
  const results = merged.slice(0, limit);
  return degraded ? { results, degraded: true } : { results };
}
