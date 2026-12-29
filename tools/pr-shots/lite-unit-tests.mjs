// 不是截图脚本：在云端构建里跑这次改到的界面单测和类型检查（本仓库 CI 不跑 ui/ 的单测）。只在审计分支上，不进 PR。
import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";

const files = [
  "src/lib/lite-mode.test.ts",
  "src/pages/config/power-settings-boot.test.ts",
  "src/pages/config/power-settings-model.test.ts",
  "src/lib/companion/companion.test.ts",
  "src/lib/companion/companion-boot.test.ts",
  "src/lib/cle-signature/cle-signature.test.ts",
  "src/lib/metre-engine/metre-engine-cle.test.ts",
  "src/lib/dom-watch/dom-watch-boot.test.ts",
  "src/styles/skin-base-parity.test.ts",
  "src/styles/has-invalidation.test.ts",
  "src/styles/session-tools-css.test.ts",
  "src/styles/motion-divider.test.ts",
  "src/styles/motion-legacy-aliases.test.ts",
  "src/styles/pinkie-icons.test.ts",
  "src/styles/chat/checkpoint.test.ts",
  "src/styles/z-index-scale.test.ts",
  "src/boot/registry.test.ts",
  "src/lib/page-warmup-boot.test.ts",
  "src/pages/chat/chat-resume-compat.test.ts",
  "src/pages/chat/chat-resume.test.ts",
].filter((file) => existsSync(`ui/${file}`));
const run = spawnSync("pnpm", ["exec", "vitest", "run", "--config", "vitest.config.ts", ...files], {
  cwd: "ui",
  stdio: "inherit",
});
console.log(`UNIT_TESTS_EXIT ${run.status}`);
const changed = [
  "ui/src/lib/lite-mode.ts",
  "ui/src/lib/lite-mode.test.ts",
  "ui/src/boot/105-lite-mode.ts",
  "ui/src/boot/registry.test.ts",
  "ui/src/pages/config/power-settings-boot.ts",
  "ui/src/pages/config/power-settings-boot.test.ts",
  "ui/src/pages/config/power-settings-model.ts",
  "ui/src/pages/config/power-settings-model.test.ts",
  "ui/src/lib/companion/companion-controller.ts",
  "ui/src/lib/companion/companion.test.ts",
  "ui/src/lib/page-warmup-boot.ts",
  "ui/src/lib/page-warmup-boot.test.ts",
  "ui/src/pages/chat/chat-resume-compat.ts",
  "ui/src/pages/chat/chat-resume-compat.test.ts",
  "tools/pr-shots/lite-mode.mjs",
  "tools/pr-shots/k6-power-settings.mjs",
];
const format = spawnSync("pnpm", ["exec", "oxfmt", "--check", "--threads=1", ...changed], {
  stdio: "inherit",
});
console.log(`FORMAT_EXIT ${format.status}`);
const lint = spawnSync("pnpm", ["exec", "oxlint", ...changed], { stdio: "inherit" });
console.log(`LINT_EXIT ${lint.status}`);
const types = spawnSync("pnpm", ["tsgo:core"], { encoding: "utf8", maxBuffer: 64 * 1024 * 1024 });
const mine = `${types.stdout}${types.stderr}`
  .split("\n")
  .filter((line) => /lite-mode|power-settings|companion-controller|companion\.test|page-warmup|chat-resume-compat/.test(line));
console.log(`TYPES_EXIT ${types.status} lines-in-changed-files ${mine.length}`);
console.log(mine.slice(0, 40).join("\n"));
process.exit(run.status || format.status || mine.length ? 1 : 0);
