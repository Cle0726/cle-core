// 不是截图脚本：在云端构建里跑这次改到的界面单测（本仓库 CI 不跑 ui/ 的单测）。只在审计分支上，不进 PR。
import { spawnSync } from "node:child_process";

const files = [
  "ui/src/lib/env-panel/env-panel.test.ts",
  "ui/src/lib/metre-backstage-boot.test.ts",
  "ui/src/lib/metre-engine/metre-engine-menu.test.ts",
  "ui/src/lib/metre-minimap/metre-minimap.test.ts",
  "ui/src/lib/metre-perm/metre-perm-complete.test.ts",
  "ui/src/styles/boot/736-metre-stash.test.ts",
  "ui/src/styles/boot/997-metre-header-rail.test.ts",
  "ui/src/styles/boot/998-drawer-over-settings.test.ts",
  "ui/src/styles/skin-base-parity.test.ts",
  "ui/src/styles/has-invalidation.test.ts",
  "ui/src/styles/session-tools-css.test.ts",
  "ui/src/boot/registry.test.ts",
];
const run = spawnSync("node", ["scripts/test-projects.mjs", ...files], { stdio: "inherit" });
console.log(`UNIT_TESTS_EXIT ${run.status}`);
process.exit(run.status ?? 1);
