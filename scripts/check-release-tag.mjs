#!/usr/bin/env node
// Stops a kernel release in its first minute when the tag and the source disagree.
//
//   node scripts/check-release-tag.mjs cle-core-v2027.1.17 [--repo Cle0726/cle-core]
//
// cle-core-v2027.1.16 was published from source that still said 2027.1.15. Every
// check here passed for an hour, and only the Super Pinkie installer refused the
// package, so the whole release had to be done again as 2027.1.17.
import fs from "node:fs";
import { pathToFileURL } from "node:url";

const TAG_PREFIX = "cle-core-v";

// Same rule as Super Pinkie's tools/core/locked-install.mjs: the tag names the
// package version exactly, or that version with a "-c.<n>" suffix.
export function releaseTagProblem(tag, version) {
  if (!tag?.startsWith(TAG_PREFIX)) {
    return `发布标签要写成 ${TAG_PREFIX}<版本号>，现在是「${tag ?? ""}」`;
  }
  const wanted = tag.slice(TAG_PREFIX.length);
  const suffix = wanted.startsWith(`${version}-c.`) ? wanted.slice(version.length + 3) : "";
  if (wanted === version || /^\d+$/.test(suffix)) {
    return null;
  }
  return `要发布 ${wanted}，但源码里的版本号还是 ${version}。先把 package.json 等处的版本号改成一致，再发布`;
}

// The publish step refuses an existing release too, but only after the hour of tests.
export async function alreadyPublished(tag, repo, { fetchImpl = fetch, token } = {}) {
  const response = await fetchImpl(
    `https://api.github.com/repos/${repo}/releases/tags/${encodeURIComponent(tag)}`,
    {
      headers: {
        accept: "application/vnd.github+json",
        ...(token ? { authorization: `Bearer ${token}` } : {}),
      },
    },
  );
  if (response.status === 404) {
    return false;
  }
  if (response.status === 200) {
    return true;
  }
  throw new Error(`GitHub answered ${response.status}`);
}

async function main(args) {
  const repoFlag = args.indexOf("--repo");
  const repo = repoFlag >= 0 ? args[repoFlag + 1] : undefined;
  const tag = args[0];
  const { version } = JSON.parse(
    fs.readFileSync(new URL("../package.json", import.meta.url), "utf8"),
  );
  const problem = releaseTagProblem(tag, version);
  if (problem) {
    console.log(`::error::${problem}`);
    return 1;
  }
  if (repo) {
    try {
      if (await alreadyPublished(tag, repo, { token: process.env.GITHUB_TOKEN })) {
        console.log(`::error::${tag} 已经发布过，不能覆盖，换一个新版本号`);
        return 1;
      }
    } catch (error) {
      // Not a reason to stop: the publish step checks again before it writes anything.
      console.log(`::warning::没查到 ${tag} 有没有发布过（${error.message}），发布前还会再查一次`);
    }
  }
  console.log(`${tag} 和源码版本号 ${version} 一致`);
  return 0;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  process.exitCode = await main(process.argv.slice(2));
}
