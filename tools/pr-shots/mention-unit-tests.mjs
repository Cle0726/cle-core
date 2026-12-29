// 不是截图脚本：在云端构建里跑这次改到的单测、类型和格式检查（本仓库 CI 不跑 ui/ 的单测）。只在审计分支上，不进 PR。
import { spawnSync } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";

const run = (label, cmd, args, options = {}) => {
  const result = spawnSync(cmd, args, { stdio: "inherit", ...options });
  console.log(`${label}_EXIT ${result.status}`);
  return result.status;
};
const ui = run("UI_TESTS", "pnpm", [
  "--dir",
  "ui",
  "exec",
  "vitest",
  "run",
  "--config",
  "vitest.config.ts",
  "src/pages/chat",
  "src/lib/chat",
  "src/lib/metre-queue",
  "src/lib/session-titles",
  "src/components/markdown",
  "src/styles",
]);
const core = run("CORE_TESTS", "node", [
  "scripts/test-projects.mjs",
  "src/shared/chat-mention-refs.test.ts",
  "src/gateway/session-utils.fs.test.ts",
  "src/gateway/session-utils.test.ts",
  "src/gateway/chat-sanitize.test.ts",
]);
const changed = spawnSync("git", ["diff", "--name-only", "HEAD~2", "HEAD~1"], { encoding: "utf8" })
  .stdout.split("\n")
  .filter((file) => /\.(ts|mjs|css)$/.test(file));
const format = run("FORMAT", "pnpm", ["exec", "oxfmt", "--check", "--threads=1", ...changed]);
const lint = run("LINT", "pnpm", [
  "exec",
  "oxlint",
  ...changed.filter((file) => !file.endsWith(".css")),
]);
let typeLines = 0;
for (const script of ["tsgo:core", "tsgo:core:test"]) {
  const types = spawnSync("pnpm", [script], { encoding: "utf8", maxBuffer: 64 * 1024 * 1024 });
  const mine = `${types.stdout}${types.stderr}`
    .split("\n")
    .filter((line) => changed.some((file) => line.includes(file)));
  typeLines += mine.length;
  console.log(`TYPES_${script}_EXIT ${types.status} lines-in-changed-files ${mine.length}`);
  console.log(mine.slice(0, 40).join("\n"));
}
mkdirSync("shots", { recursive: true });
writeFileSync(
  "shots/done.png",
  Buffer.from(
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=",
    "base64",
  ),
);
console.log(`AUDIT ui=${ui} core=${core} format=${format} lint=${lint} types=${typeLines}`);
