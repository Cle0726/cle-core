// 不是截图脚本：在云端构建里跑这次改到的界面单测（本仓库 CI 不跑 ui/ 的单测）。只在审计分支上，不进 PR。
import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";

const files = [
  "src/lib/env-panel/env-panel.test.ts",
  "src/lib/metre-backstage-boot.test.ts",
  "src/lib/metre-engine/metre-engine-menu.test.ts",
  "src/lib/metre-minimap/metre-minimap.test.ts",
  "src/lib/metre-perm/metre-perm-complete.test.ts",
  "src/styles/boot/736-metre-stash.test.ts",
  "src/styles/boot/997-metre-header-rail.test.ts",
  "src/styles/boot/998-drawer-over-settings.test.ts",
  "src/styles/skin-base-parity.test.ts",
  "src/styles/has-invalidation.test.ts",
  "src/styles/session-tools-css.test.ts",
  "src/boot/registry.test.ts",
].filter((file) => existsSync(`ui/${file}`));
const run = spawnSync("pnpm", ["exec", "vitest", "run", "--config", "vitest.config.ts", ...files], {
  cwd: "ui",
  stdio: "inherit",
});
console.log(`UNIT_TESTS_EXIT ${run.status}`);
process.exit(run.status ?? 1);
