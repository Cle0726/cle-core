import { existsSync, readFileSync, readdirSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

// N5: ui/src 零孤儿文件静态守卫（对照 apps/metre-web/src/testing/no-orphan-modules.test.ts）。
//
// 从真实生产入口 main.ts 出发，沿静态 import / 裸 import / 动态 import() 追踪可达的
// 本地 .ts 模块，断言 ui/src 下每个非测试 .ts 文件要么可达、要么在下方白名单里。
// 新增孤儿会报红并列出路径；白名单条目一旦被接线或删除也会报红（防陈旧）。
//
// 白名单条目 = [相对 ui/src 的路径, 对应的 laolao 注入, 谁在接/当前引用状况]。
// 本单只做护栏+普查，不接线。接线时：把模块接进 main.ts 调用链，并删除对应白名单条目。

const herePath = dirname(fileURLToPath(import.meta.url));
const srcRoot = resolve(herePath, "..");
const mainEntry = join(srcRoot, "main.ts");

type OrphanEntry = readonly [path: string, laolaoInjection: string, wiredBy: string];

// 测试基建 / 构建别名：设计上只被测试或构建配置引用，不属于「待接线」。
const KNOWN_TEST_ONLY_INFRA: readonly OrphanEntry[] = [
  [
    "lib/browser-redact.ts",
    "源码未标注注入名(待协调者确认)",
    "vitest/vite 别名引用(非 main.ts 链)",
  ],
  ["pages/community-plugins/fixtures.ts", "源码未标注注入名(待协调者确认)", "仅测试引用(测试基建)"],
  ["test-helpers/chat-model.ts", "源码未标注注入名(待协调者确认)", "仅测试引用(测试基建)"],
  ["test-helpers/control-ui-e2e.ts", "源码未标注注入名(待协调者确认)", "仅测试引用(测试基建)"],
  ["test-helpers/custom-theme.ts", "源码未标注注入名(待协调者确认)", "仅测试引用(测试基建)"],
  ["test-helpers/lit-warnings.setup.ts", "源码未标注注入名(待协调者确认)", "仅测试引用(测试基建)"],
  ["test-helpers/load-styles.ts", "源码未标注注入名(待协调者确认)", "仅测试引用(测试基建)"],
  ["test-helpers/modal-dialog.ts", "源码未标注注入名(待协调者确认)", "仅测试引用(测试基建)"],
  ["test-helpers/storage.ts", "源码未标注注入名(待协调者确认)", "仅测试引用(测试基建)"],
];

// 待接线的遗留孤儿：旧版 laolao 注入已移植成 TS 模块但尚未接进 main.ts。
const KNOWN_LEGACY_ORPHANS: readonly OrphanEntry[] = [
  [
    "lib/agents-bridge-availability/availability-client.ts",
    "K8-2 agents-bridge 可用性(头注未标 laolao 注入名)",
    "仅被孤儿簇引用: lib/agents-bridge-availability/index.ts",
  ],
  [
    "lib/agents-bridge-availability/index.ts",
    "K8-2 agents-bridge 可用性(头注未标 laolao 注入名)",
    "无任何引用(桶文件/孤立)",
  ],
  [
    "lib/capabilities-cron/cron-panel.ts",
    "未能从源码确认(疑似 laolao-capabilities.js 同族)",
    "仅被孤儿簇引用: lib/capabilities-cron/index.ts",
  ],
  [
    "lib/capabilities-cron/index.ts",
    "未能从源码确认(疑似 laolao-capabilities.js 同族)",
    "无任何引用(桶文件/孤立)",
  ],
  [
    "lib/classic-shell/classic-shell.ts",
    "laolao-classic-shell.js",
    "仅被孤儿簇引用: lib/classic-shell/index.ts",
  ],
  [
    "lib/classic-shell/index.ts",
    "laolao-classic-shell.js (同目录推断,源码未逐文件标注)",
    "无任何引用(桶文件/孤立)",
  ],
  [
    "lib/cle-signature/classic.ts",
    "laolao-splash-metre / laolao-cle-stage(源码内提及)",
    "仅被孤儿簇引用: lib/cle-signature/index.ts, lib/cle-signature/ink.ts",
  ],
  [
    "lib/cle-signature/forms.ts",
    "laolao-splash-metre / laolao-cle-stage(源码内提及)",
    "仅被孤儿簇引用: lib/cle-signature/classic.ts, lib/cle-signature/index.ts, lib/cle-signature/ink.ts, lib/cle-signature/space.ts",
  ],
  [
    "lib/cle-signature/index.ts",
    "laolao-splash-metre / laolao-cle-stage(源码内提及)",
    "无生产引用,仅 1 个测试引用",
  ],
  [
    "lib/cle-signature/ink.ts",
    "laolao-splash-metre / laolao-cle-stage(源码内提及)",
    "仅被孤儿簇引用: lib/cle-signature/index.ts, lib/cle-signature/space.ts",
  ],
  [
    "lib/cle-signature/kit.ts",
    "laolao-splash-metre / laolao-cle-stage(源码内提及)",
    "仅被孤儿簇引用: lib/cle-signature/classic.ts, lib/cle-signature/forms.ts, lib/cle-signature/index.ts, lib/cle-signature/ink.ts, lib/cle-signature/space.ts",
  ],
  [
    "lib/cle-signature/mark-svg.ts",
    "laolao-splash-metre / laolao-cle-stage(源码内提及)",
    "仅被孤儿簇引用: lib/cle-signature/index.ts",
  ],
  [
    "lib/cle-signature/signature-geometry.ts",
    "laolao-splash-metre / laolao-cle-stage(源码内提及)",
    "仅被孤儿簇引用: lib/cle-signature/classic.ts, lib/cle-signature/index.ts, lib/cle-signature/ink.ts, lib/cle-signature/kit.ts, lib/cle-signature/space.ts, lib/cle-signature/stage-controller.ts",
  ],
  [
    "lib/cle-signature/space.ts",
    "laolao-splash-metre / laolao-cle-stage(源码内提及)",
    "仅被孤儿簇引用: lib/cle-signature/index.ts, lib/cle-signature/stage-controller.ts",
  ],
  [
    "lib/cle-signature/stage-controller.ts",
    "laolao-splash-metre / laolao-cle-stage(源码内提及)",
    "仅被孤儿簇引用: lib/cle-signature/index.ts",
  ],
  [
    "lib/cle-signature/steps.ts",
    "laolao-splash-metre / laolao-cle-stage(源码内提及)",
    "仅被孤儿簇引用: lib/cle-signature/index.ts, lib/cle-signature/stage-controller.ts",
  ],
  ["lib/compaction-glyph/index.ts", "laolao-compaction-glyph.js", "无任何引用(桶文件/孤立)"],
  [
    "lib/companion/buddy-rig.ts",
    "laolao-buddy-rig.js",
    "仅被孤儿簇引用: lib/companion/companion-controller.ts, lib/companion/index.ts",
  ],
  [
    "lib/companion/companion-controller.ts",
    "laolao-companion.js",
    "仅被孤儿簇引用: lib/companion/index.ts",
  ],
  [
    "lib/companion/index.ts",
    "laolao-buddy-rig.js (同目录推断,源码未逐文件标注)",
    "无生产引用,仅 1 个测试引用",
  ],
  [
    "lib/companion/startup-home-controller.ts",
    "laolao-startup-home.js",
    "仅被孤儿簇引用: lib/companion/index.ts",
  ],
  [
    "lib/companion/startup-home-data.ts",
    "laolao-startup-home.js",
    "仅被孤儿簇引用: lib/companion/companion-controller.ts, lib/companion/index.ts, lib/companion/startup-home-controller.ts",
  ],
  [
    "lib/composer-extensions/bang.ts",
    "laolao-composer-bang.js",
    "仅被孤儿簇引用: lib/composer-extensions/index.ts",
  ],
  [
    "lib/composer-extensions/dock.ts",
    "源码未标注注入文件;功能=运行态/工作态浮动挂件共用输入框预留槽位",
    "仅被孤儿簇引用: lib/composer-extensions/index.ts",
  ],
  [
    "lib/composer-extensions/history.ts",
    "源码未标注注入文件;功能=输入框 ↑/↓ 历史补重画(I3)",
    "仅被孤儿簇引用: lib/composer-extensions/index.ts",
  ],
  [
    "lib/composer-extensions/index.ts",
    "桶文件:汇总 bang/dock/history/live-voice/queue-steer/tray/web-gpt-collab",
    "无任何引用(桶文件/孤立)",
  ],
  [
    "lib/composer-extensions/live-voice.ts",
    "源码未标注注入文件;功能=听写发送后的回复朗读(live voice,关联 laolao-native-dictation)",
    "仅被孤儿簇引用: lib/composer-extensions/index.ts",
  ],
  [
    "lib/composer-extensions/queue-steer.ts",
    "laolao-queue-steer.js",
    "仅被孤儿簇引用: lib/composer-extensions/index.ts",
  ],
  [
    "lib/composer-extensions/shot.ts",
    "laolao-composer-shot.js",
    "仅被孤儿簇引用: lib/composer-extensions/index.ts, lib/composer-extensions/tray.ts",
  ],
  [
    "lib/composer-extensions/tray.ts",
    "源码未标注注入文件;功能=输入框下方工具箱按钮(含 laolao-composer-shot.js 的截图格)",
    "仅被孤儿簇引用: lib/composer-extensions/index.ts",
  ],
  [
    "lib/composer-extensions/web-gpt-collab.ts",
    "laolao-web-gpt-collab.js",
    "仅被孤儿簇引用: lib/composer-extensions/index.ts",
  ],
  ["lib/connectors/index.ts", "laolao-capabilities.js", "无生产引用,仅 1 个测试引用"],
  ["lib/connectors/research-toggle.ts", "laolao-capabilities.js", "无生产引用,仅 1 个测试引用"],
  ["lib/crew/index.ts", "laolao-crew.js", "无任何引用(桶文件/孤立)"],
  [
    "lib/desensitize/desensitize.ts",
    "laolao-desensitize.js",
    "仅被孤儿簇引用: lib/desensitize/index.ts",
  ],
  [
    "lib/desensitize/index.ts",
    "laolao-desensitize.js (同目录推断,源码未逐文件标注)",
    "无任何引用(桶文件/孤立)",
  ],
  ["lib/dom-watch/index.ts", "laolao-dom-watch.js", "无任何引用(桶文件/孤立)"],
  ["lib/entry-routes/index.ts", "源码未标注注入名(待协调者确认)", "无生产引用,仅 1 个测试引用"],
  [
    "lib/entry-routes/party-entry.ts",
    "源码未标注注入名(待协调者确认)",
    "仅被孤儿簇引用: lib/entry-routes/index.ts",
  ],
  [
    "lib/entry-routes/roundtable-entry.ts",
    "源码未标注注入名(待协调者确认)",
    "仅被孤儿簇引用: lib/entry-routes/index.ts",
  ],
  [
    "lib/immersion/immersion.ts",
    "laolao-plain-composer(源码内提及)",
    "仅被孤儿簇引用: lib/immersion/index.ts",
  ],
  ["lib/immersion/index.ts", "laolao-plain-composer(源码内提及)", "无生产引用,仅 1 个测试引用"],
  [
    "lib/learning-suite/devices-engine.ts",
    "laolao-learning-devices-engine.js",
    "仅被孤儿簇引用: lib/learning-suite/devices-view.ts, lib/learning-suite/index.ts",
  ],
  [
    "lib/learning-suite/devices-view.ts",
    "laolao-learning-devices-engine.js (同目录推断,源码未逐文件标注)",
    "无生产引用,仅 1 个测试引用",
  ],
  [
    "lib/learning-suite/explore.ts",
    "laolao-learning-explore.js",
    "仅被孤儿簇引用: lib/learning-suite/index.ts",
  ],
  [
    "lib/learning-suite/index.ts",
    "laolao-learning-devices-engine.js (同目录推断,源码未逐文件标注)",
    "无生产引用,仅 1 个测试引用",
  ],
  [
    "lib/learning-suite/inline.ts",
    "laolao-learning-inline.js",
    "仅被孤儿簇引用: lib/learning-suite/index.ts",
  ],
  [
    "lib/learning-suite/library.ts",
    "laolao-learning-library.js",
    "仅被孤儿簇引用: lib/learning-suite/index.ts",
  ],
  [
    "lib/learning-suite/practice.ts",
    "laolao-learning-practice.js",
    "仅被孤儿簇引用: lib/learning-suite/index.ts",
  ],
  [
    "lib/learning-suite/reminder.ts",
    "laolao-learning-reminder.js",
    "仅被孤儿簇引用: lib/learning-suite/index.ts",
  ],
  [
    "lib/learning-suite/stage.ts",
    "laolao-learning-stage.js",
    "仅被孤儿簇引用: lib/learning-suite/index.ts",
  ],
  ["lib/markdown-preview/index.ts", "laolao-markdown-preview.js", "无任何引用(桶文件/孤立)"],
  [
    "lib/markdown-preview/markdown-preview.ts",
    "laolao-markdown-preview.js",
    "仅被孤儿簇引用: lib/markdown-preview/index.ts",
  ],
  ["lib/metre-backdrop/index.ts", "laolao-startup-home(源码内提及)", "无任何引用(桶文件/孤立)"],
  [
    "lib/metre-backdrop/metre-backdrop-scene.ts",
    "laolao-startup-home(源码内提及)",
    "仅被孤儿簇引用: lib/metre-backdrop/index.ts, lib/metre-backdrop/metre-backdrop.ts",
  ],
  [
    "lib/metre-backdrop/metre-backdrop.ts",
    "laolao-startup-home(源码内提及)",
    "仅被孤儿簇引用: lib/metre-backdrop/index.ts",
  ],
  [
    "lib/metre-backstage/backstage.ts",
    "laolao-metre-backstage.js",
    "仅被孤儿簇引用: lib/metre-backstage/index.ts",
  ],
  [
    "lib/metre-backstage/index.ts",
    "laolao-metre-backstage.js (同目录推断,源码未逐文件标注)",
    "无任何引用(桶文件/孤立)",
  ],
  [
    "lib/metre-board-data/board-data.ts",
    "laolao-metre-board-data.js",
    "仅被孤儿簇引用: lib/metre-board-data/index.ts",
  ],
  [
    "lib/metre-board-data/board-rpc-client.ts",
    "laolao-metre-board-data.js (同目录推断,源码未逐文件标注)",
    "仅被孤儿簇引用: lib/metre-board-data/index.ts",
  ],
  [
    "lib/metre-board-data/index.ts",
    "laolao-metre-board-data.js (同目录推断,源码未逐文件标注)",
    "无任何引用(桶文件/孤立)",
  ],
  [
    "lib/metre-brand/index.ts",
    "laolao-metre-brand.js (同目录推断,源码未逐文件标注)",
    "无任何引用(桶文件/孤立)",
  ],
  [
    "lib/metre-brand/metre-brand.ts",
    "laolao-metre-brand.js",
    "仅被孤儿簇引用: lib/metre-brand/index.ts",
  ],
  [
    "lib/metre-cat/index.ts",
    "laolao-metre-cat.js (同目录推断,源码未逐文件标注)",
    "无任何引用(桶文件/孤立)",
  ],
  ["lib/metre-cat/metre-cat.ts", "laolao-metre-cat.js", "仅被孤儿簇引用: lib/metre-cat/index.ts"],
  ["lib/metre-cat-frames/index.ts", "源码未标注注入名(待协调者确认)", "无任何引用(桶文件/孤立)"],
  [
    "lib/metre-cat-frames/metre-cat-frames.ts",
    "源码未标注注入名(待协调者确认)",
    "仅被孤儿簇引用: lib/metre-cat-frames/index.ts",
  ],
  [
    "lib/metre-cite/index.ts",
    "laolao-metre-cite.js + laolao-session-tools.js (同目录推断,源码未逐文件标注)",
    "无任何引用(桶文件/孤立)",
  ],
  [
    "lib/metre-cite/metre-cite.ts",
    "laolao-metre-cite.js + laolao-session-tools.js",
    "仅被孤儿簇引用: lib/metre-cite/index.ts",
  ],
  [
    "lib/metre-cmdout/index.ts",
    "laolao-metre-cmdout.js (同目录推断,源码未逐文件标注)",
    "无任何引用(桶文件/孤立)",
  ],
  [
    "lib/metre-cmdout/metre-cmdout.ts",
    "laolao-metre-cmdout.js",
    "仅被孤儿簇引用: lib/metre-cmdout/index.ts",
  ],
  [
    "lib/metre-engine-upstream/index.ts",
    "laolao-metre-engine-upstream.js + laolao-metre-engine.js + laolao-model-name-util.js (同目录推断,源码未逐文件标注)",
    "无任何引用(桶文件/孤立)",
  ],
  [
    "lib/metre-engine-upstream/metre-engine-upstream.ts",
    "laolao-metre-engine-upstream.js + laolao-metre-engine.js + laolao-model-name-util.js",
    "仅被孤儿簇引用: lib/metre-engine-upstream/index.ts",
  ],
  ["lib/metre-fav/index.ts", "laolao-metre-fav.js", "无任何引用(桶文件/孤立)"],
  [
    "lib/metre-fav/metre-fav.ts",
    "laolao-metre-fav.js + laolao-metre-engine.js + laolao-model-picker.js",
    "仅被孤儿簇引用: lib/metre-fav/index.ts",
  ],
  [
    "lib/metre-files/index.ts",
    "laolao-metre-files.js + laolao-metre-perm.js (同目录推断,源码未逐文件标注)",
    "无任何引用(桶文件/孤立)",
  ],
  [
    "lib/metre-files/metre-files.ts",
    "laolao-metre-files.js + laolao-metre-perm.js",
    "仅被孤儿簇引用: lib/metre-files/index.ts",
  ],
  ["lib/metre-find/index.ts", "laolao-metre-find", "无任何引用(桶文件/孤立)"],
  ["lib/metre-find/metre-find.ts", "laolao-metre-find", "仅被孤儿簇引用: lib/metre-find/index.ts"],
  [
    "lib/metre-home/index.ts",
    "laolao-metre-prompts.js (同目录推断,源码未逐文件标注)",
    "无任何引用(桶文件/孤立)",
  ],
  [
    "lib/metre-home/metre-home.ts",
    "laolao-metre-prompts.js",
    "仅被孤儿簇引用: lib/metre-home/index.ts",
  ],
  ["lib/metre-keymap/index.ts", "源码未标注注入名(待协调者确认)", "无任何引用(桶文件/孤立)"],
  [
    "lib/metre-keymap/metre-keymap.ts",
    "源码未标注注入名(待协调者确认)",
    "仅被孤儿簇引用: lib/metre-keymap/index.ts",
  ],
  ["lib/metre-library/index.ts", "源码未标注注入名(待协调者确认)", "无任何引用(桶文件/孤立)"],
  [
    "lib/metre-library/metre-library.ts",
    "源码未标注注入名(待协调者确认)",
    "仅被孤儿簇引用: lib/metre-library/index.ts",
  ],
  [
    "lib/metre-list/index.ts",
    "laolao-metre-list.js (同目录推断,源码未逐文件标注)",
    "无任何引用(桶文件/孤立)",
  ],
  [
    "lib/metre-list/metre-list.ts",
    "laolao-metre-list.js",
    "仅被孤儿簇引用: lib/metre-list/index.ts",
  ],
  [
    "lib/metre-lock/index.ts",
    "laolao-metre-lock.js + laolao-metre-perm.js + laolao-metre-allow.js (同目录推断,源码未逐文件标注)",
    "无任何引用(桶文件/孤立)",
  ],
  [
    "lib/metre-lock/lock.ts",
    "laolao-metre-lock.js + laolao-metre-perm.js + laolao-metre-allow.js",
    "仅被孤儿簇引用: lib/metre-lock/index.ts",
  ],
  ["lib/metre-minimap/index.ts", "laolao-startup-home(源码内提及)", "无任何引用(桶文件/孤立)"],
  [
    "lib/metre-minimap/metre-minimap.ts",
    "laolao-startup-home(源码内提及)",
    "仅被孤儿簇引用: lib/metre-minimap/index.ts",
  ],
  [
    "lib/metre-notify/index.ts",
    "laolao-run-notify.js + laolao-metre-list.js + laolao-session-list.js + laolao-metre-workspace.js (同目录推断,源码未逐文件标注)",
    "无任何引用(桶文件/孤立)",
  ],
  [
    "lib/metre-notify/metre-notify.ts",
    "laolao-run-notify.js + laolao-metre-list.js + laolao-session-list.js + laolao-metre-workspace.js",
    "仅被孤儿簇引用: lib/metre-notify/index.ts",
  ],
  [
    "lib/metre-outputs/index.ts",
    "laolao-metre-outputs.js (同目录推断,源码未逐文件标注)",
    "无任何引用(桶文件/孤立)",
  ],
  [
    "lib/metre-outputs/metre-outputs.ts",
    "laolao-metre-outputs.js",
    "仅被孤儿簇引用: lib/metre-outputs/index.ts",
  ],
  [
    "lib/metre-peek/index.ts",
    "laolao-metre-peek.js (同目录推断,源码未逐文件标注)",
    "无任何引用(桶文件/孤立)",
  ],
  ["lib/metre-peek/peek.ts", "laolao-metre-peek.js", "仅被孤儿簇引用: lib/metre-peek/index.ts"],
  [
    "lib/metre-perm/index.ts",
    "laolao-metre-perm.js (同目录推断,源码未逐文件标注)",
    "无任何引用(桶文件/孤立)",
  ],
  [
    "lib/metre-perm/metre-perm.ts",
    "laolao-metre-perm.js",
    "仅被孤儿簇引用: lib/metre-perm/index.ts",
  ],
  ["lib/metre-pr/index.ts", "源码未标注注入名(待协调者确认)", "无任何引用(桶文件/孤立)"],
  [
    "lib/metre-pr/metre-pr.ts",
    "源码未标注注入名(待协调者确认)",
    "仅被孤儿簇引用: lib/metre-pr/index.ts",
  ],
  [
    "lib/metre-prefs/index.ts",
    "laolao-user-settings / laolao-metre-suggest.js(源码内提及)",
    "无任何引用(桶文件/孤立)",
  ],
  [
    "lib/metre-prefs/metre-prefs.ts",
    "laolao-user-settings / laolao-metre-suggest.js(源码内提及)",
    "仅被孤儿簇引用: lib/metre-prefs/index.ts",
  ],
  ["lib/metre-preview/index.ts", "laolao-metre-preview", "无任何引用(桶文件/孤立)"],
  [
    "lib/metre-preview/metre-preview.ts",
    "laolao-metre-preview",
    "仅被孤儿簇引用: lib/metre-preview/index.ts",
  ],
  ["lib/metre-prompts/index.ts", "源码未标注注入名(待协调者确认)", "无任何引用(桶文件/孤立)"],
  [
    "lib/metre-prompts/metre-prompts-data.ts",
    "源码未标注注入名(待协调者确认)",
    "仅被孤儿簇引用: lib/metre-prompts/metre-prompts.ts",
  ],
  [
    "lib/metre-prompts/metre-prompts.ts",
    "源码未标注注入名(待协调者确认)",
    "仅被孤儿簇引用: lib/metre-prompts/index.ts",
  ],
  [
    "lib/metre-read/index.ts",
    "laolao-metre-read.js (同目录推断,源码未逐文件标注)",
    "无任何引用(桶文件/孤立)",
  ],
  [
    "lib/metre-read/metre-read.ts",
    "laolao-metre-read.js",
    "仅被孤儿簇引用: lib/metre-read/index.ts",
  ],
  ["lib/metre-ship/index.ts", "源码未标注注入名(待协调者确认)", "无任何引用(桶文件/孤立)"],
  [
    "lib/metre-ship/metre-ship.ts",
    "源码未标注注入名(待协调者确认)",
    "仅被孤儿簇引用: lib/metre-ship/index.ts",
  ],
  [
    "lib/metre-skin/index.ts",
    "laolao-metre-skin.js (同目录推断,源码未逐文件标注)",
    "无任何引用(桶文件/孤立)",
  ],
  [
    "lib/metre-skin/metre-skin.ts",
    "laolao-metre-skin.js",
    "仅被孤儿簇引用: lib/metre-skin/index.ts",
  ],
  [
    "lib/metre-stagefx/index.ts",
    "laolao-metre-stagefx.js + laolao-metre-home.js + laolao-metre-backdrop.js (同目录推断,源码未逐文件标注)",
    "无任何引用(桶文件/孤立)",
  ],
  [
    "lib/metre-stagefx/metre-stagefx.ts",
    "laolao-metre-stagefx.js + laolao-metre-home.js + laolao-metre-backdrop.js",
    "仅被孤儿簇引用: lib/metre-stagefx/index.ts",
  ],
  ["lib/metre-suggest/index.ts", "源码未标注注入名(待协调者确认)", "无任何引用(桶文件/孤立)"],
  [
    "lib/metre-suggest/metre-suggest.ts",
    "源码未标注注入名(待协调者确认)",
    "仅被孤儿簇引用: lib/metre-suggest/index.ts",
  ],
  ["lib/metre-tasks/index.ts", "源码未标注注入名(待协调者确认)", "无任何引用(桶文件/孤立)"],
  [
    "lib/metre-tasks/metre-tasks.ts",
    "源码未标注注入名(待协调者确认)",
    "仅被孤儿簇引用: lib/metre-tasks/index.ts",
  ],
  ["lib/metre-thumbs/index.ts", "源码未标注注入名(待协调者确认)", "无任何引用(桶文件/孤立)"],
  [
    "lib/metre-thumbs/metre-thumbs.ts",
    "源码未标注注入名(待协调者确认)",
    "仅被孤儿簇引用: lib/metre-thumbs/index.ts",
  ],
  ["lib/metre-transition/index.ts", "laolao-metre-transition", "无任何引用(桶文件/孤立)"],
  [
    "lib/metre-transition/metre-transition.ts",
    "laolao-metre-transition",
    "仅被孤儿簇引用: lib/metre-transition/index.ts",
  ],
  [
    "lib/metre-usage/index.ts",
    "laolao-metre-usage.js + laolao-metre-usage.js (同目录推断,源码未逐文件标注)",
    "无任何引用(桶文件/孤立)",
  ],
  [
    "lib/metre-usage/metre-usage.ts",
    "laolao-metre-usage.js + laolao-metre-usage.js",
    "仅被孤儿簇引用: lib/metre-usage/index.ts",
  ],
  [
    "lib/metre-workspace/index.ts",
    "laolao-session-manager / laolao-session-controls(源码内提及)",
    "无任何引用(桶文件/孤立)",
  ],
  [
    "lib/metre-workspace/metre-workspace.ts",
    "laolao-session-manager / laolao-session-controls(源码内提及)",
    "仅被孤儿簇引用: lib/metre-workspace/index.ts",
  ],
  [
    "lib/metre-worktree/index.ts",
    "laolao-metre-worktree.js (同目录推断,源码未逐文件标注)",
    "无任何引用(桶文件/孤立)",
  ],
  [
    "lib/metre-worktree/metre-worktree.ts",
    "laolao-metre-worktree.js",
    "仅被孤儿簇引用: lib/metre-worktree/index.ts",
  ],
  ["lib/mode-switch/mode-session.ts", "laolao-mode-switcher.js", "无生产引用,仅 1 个测试引用"],
  [
    "lib/mode-transition/mode-transition-fx.ts",
    "laolao-mode-transition-fx.js",
    "无生产引用,仅 1 个测试引用",
  ],
  [
    "lib/model-picker/catalog-order.ts",
    "laolao-model-picker.js",
    "K6 model-picker 第一单只搬纯函数,第二单(弹层接线)接进 chat-model-controls 时删本条",
  ],
  [
    "lib/model-picker/reasoning-tiers.ts",
    "laolao-model-picker.js",
    "K6 model-picker 第一单只搬纯函数,第二单(弹层接线)接进 chat-model-controls 时删本条",
  ],
  ["lib/native-rpc/index.ts", "源码未标注注入名(待协调者确认)", "无任何引用(桶文件/孤立)"],
  [
    "lib/native-rpc/native-rpc.ts",
    "源码未标注注入名(待协调者确认)",
    "仅被孤儿簇引用: lib/native-rpc/index.ts",
  ],
  ["lib/palette-sidebar-commands/shaping.ts", "laolao-sidebar.js", "无生产引用,仅 1 个测试引用"],
  ["lib/reasoning-review/text.ts", "laolao-sidebar.js", "无生产引用,仅 1 个测试引用"],
  ["lib/rich-chart/index.ts", "源码未标注注入名(待协调者确认)", "无任何引用(桶文件/孤立)"],
  [
    "lib/rich-chart/rich-chart.ts",
    "源码未标注注入名(待协调者确认)",
    "仅被孤儿簇引用: lib/rich-chart/index.ts",
  ],
  [
    "lib/rich-math/rich-math-controller.ts",
    "laolao-rich.js (K6-19d)",
    "无生产引用,仅 1 个测试引用",
  ],
  ["lib/session-archive/choice.ts", "laolao-sidebar.js", "无生产引用,仅 1 个测试引用"],
  [
    "lib/side-layout/index.ts",
    "laolao-classic-more / laolao-classic-shell(源码内提及)",
    "无任何引用(桶文件/孤立)",
  ],
  [
    "lib/side-layout/side-layout.ts",
    "laolao-classic-more / laolao-classic-shell(源码内提及)",
    "仅被孤儿簇引用: lib/side-layout/index.ts",
  ],
  [
    "lib/sidebar-autohide/index.ts",
    "laolao-workspace-split / laolao-workspace-dock(源码内提及)",
    "无任何引用(桶文件/孤立)",
  ],
  [
    "lib/sidebar-autohide/sidebar-autohide.ts",
    "laolao-workspace-split / laolao-workspace-dock(源码内提及)",
    "仅被孤儿簇引用: lib/sidebar-autohide/index.ts",
  ],
  ["lib/sidebar-connection/status.ts", "laolao-sidebar.js", "无生产引用,仅 1 个测试引用"],
  ["lib/sidebar-project-naming/naming.ts", "laolao-sidebar.js", "无生产引用,仅 1 个测试引用"],
  ["lib/sidebar-state/state.ts", "laolao-sidebar.js", "无生产引用,仅 1 个测试引用"],
  ["lib/sidebar-tooltip/geometry.ts", "laolao-sidebar.js", "无生产引用,仅 1 个测试引用"],
  ["lib/skin/index.ts", "laolao-wallpaper (K6-27)", "无任何引用(桶文件/孤立)"],
  [
    "lib/skin/skin-catalog.ts",
    "laolao-wallpaper (K6-27)",
    "仅被孤儿簇引用: lib/mode-switch/mode-session.ts, lib/mode-transition/mode-transition-fx.ts, lib/sidebar-state/state.ts, lib/skin/index.ts",
  ],
  [
    "lib/splash-recap/handoff-bootstrap.ts",
    "laolao-recap.js (同目录推断,源码未逐文件标注)",
    "仅被孤儿簇引用: lib/splash-recap/index.ts",
  ],
  [
    "lib/splash-recap/immersion.ts",
    "laolao-recap.js (同目录推断,源码未逐文件标注)",
    "仅被孤儿簇引用: lib/splash-recap/index.ts",
  ],
  [
    "lib/splash-recap/index.ts",
    "laolao-recap.js (同目录推断,源码未逐文件标注)",
    "无生产引用,仅 1 个测试引用",
  ],
  ["lib/splash-recap/recap.ts", "laolao-recap.js", "仅被孤儿簇引用: lib/splash-recap/index.ts"],
  [
    "lib/splash-recap/splash-fx.ts",
    "laolao-recap.js (同目录推断,源码未逐文件标注)",
    "仅被孤儿簇引用: lib/splash-recap/index.ts",
  ],
  [
    "lib/splash-recap/splash.ts",
    "laolao-recap.js (同目录推断,源码未逐文件标注)",
    "仅被孤儿簇引用: lib/splash-recap/index.ts",
  ],
  [
    "lib/study-desk/board.ts",
    "laolao-study-desk-board.js",
    "仅被孤儿簇引用: lib/study-desk/index.ts",
  ],
  [
    "lib/study-desk/conversation.ts",
    "laolao-study-desk-conversation.js",
    "仅被孤儿簇引用: lib/study-desk/desk-chat.ts, lib/study-desk/index.ts",
  ],
  ["lib/study-desk/desk-chat.ts", "laolao-desk-chat.js", "仅被孤儿簇引用: lib/study-desk/index.ts"],
  ["lib/study-desk/desk-kit.ts", "laolao-desk-kit.js", "仅被孤儿簇引用: lib/study-desk/index.ts"],
  [
    "lib/study-desk/index.ts",
    "laolao-study-desk-board.js (同目录推断,源码未逐文件标注)",
    "无生产引用,仅 1 个测试引用",
  ],
  [
    "lib/study-desk/split.ts",
    "laolao-study-desk-split.js",
    "仅被孤儿簇引用: lib/study-desk/index.ts",
  ],
  [
    "lib/study-desk/study-desk-data.ts",
    "laolao-study-desk.js",
    "仅被孤儿簇引用: lib/study-desk/index.ts, lib/study-desk/study-desk.ts",
  ],
  [
    "lib/study-desk/study-desk.ts",
    "laolao-study-desk.js",
    "仅被孤儿簇引用: lib/study-desk/index.ts",
  ],
  [
    "lib/study-desk/types.ts",
    "laolao-study-desk-board.js (同目录推断,源码未逐文件标注)",
    "仅被孤儿簇引用: lib/study-desk/board.ts, lib/study-desk/conversation.ts, lib/study-desk/desk-chat.ts, lib/study-desk/desk-kit.ts, lib/study-desk/index.ts, lib/study-desk/split.ts, lib/study-desk/study-desk.ts",
  ],
  [
    "lib/study-desk-views/drill.ts",
    "laolao-study-desk-drill.js",
    "仅被孤儿簇引用: lib/study-desk-views/index.ts",
  ],
  [
    "lib/study-desk-views/handbook.ts",
    "laolao-study-desk-handbook.js",
    "仅被孤儿簇引用: lib/study-desk-views/index.ts",
  ],
  [
    "lib/study-desk-views/index.ts",
    "laolao-study-desk-drill.js (同目录推断,源码未逐文件标注)",
    "无生产引用,仅 1 个测试引用",
  ],
  [
    "lib/study-desk-views/lesson.ts",
    "laolao-study-desk-lesson.js",
    "仅被孤儿簇引用: lib/study-desk-views/index.ts",
  ],
  [
    "lib/study-desk-views/notes.ts",
    "laolao-study-desk-notes.js",
    "仅被孤儿簇引用: lib/study-desk-views/index.ts",
  ],
  [
    "lib/study-desk-views/reward.ts",
    "laolao-desk-reward.js",
    "仅被孤儿簇引用: lib/study-desk-views/drill.ts, lib/study-desk-views/index.ts",
  ],
  [
    "lib/study-desk-views/vocab.ts",
    "laolao-study-desk-vocab.js",
    "仅被孤儿簇引用: lib/study-desk-views/index.ts",
  ],
  ["lib/study-game/fx.ts", "laolao-game-fx.js", "仅被孤儿簇引用: lib/study-game/index.ts"],
  ["lib/study-game/hud.ts", "laolao-game-hud.js", "仅被孤儿簇引用: lib/study-game/index.ts"],
  [
    "lib/study-game/index.ts",
    "laolao-game-form-stage.js (同目录推断,源码未逐文件标注)",
    "无生产引用,仅 1 个测试引用",
  ],
  ["lib/study-game/sig.ts", "laolao-game-sig.js", "仅被孤儿簇引用: lib/study-game/index.ts"],
  ["lib/study-game/stage.ts", "laolao-game-stage.js", "仅被孤儿簇引用: lib/study-game/index.ts"],
  [
    "lib/study-game-modes/battle.ts",
    "laolao-game-battle.js",
    "仅被孤儿簇引用: lib/study-game-modes/index.ts, lib/study-game-modes/practice.ts",
  ],
  [
    "lib/study-game-modes/index.ts",
    "laolao-game-battle.js (同目录推断,源码未逐文件标注)",
    "无生产引用,仅 1 个测试引用",
  ],
  [
    "lib/study-game-modes/practice.ts",
    "laolao-game-practice.js",
    "仅被孤儿簇引用: lib/study-game-modes/index.ts",
  ],
  [
    "lib/study-game-modes/world.ts",
    "laolao-game-world.js",
    "仅被孤儿簇引用: lib/study-game-modes/index.ts",
  ],
  ["lib/thread-events/index.ts", "源码未标注注入名(待协调者确认)", "无任何引用(桶文件/孤立)"],
  [
    "lib/thread-events/thread-events-client.ts",
    "源码未标注注入名(待协调者确认)",
    "仅被孤儿簇引用: lib/thread-events/index.ts",
  ],
  ["lib/usage-capsule/index.ts", "laolao-usage / laolao-stats.js", "无任何引用(桶文件/孤立)"],
  [
    "lib/usage-capsule/usage-capsule.ts",
    "laolao-usage / laolao-stats.js",
    "仅被孤儿簇引用: lib/usage-capsule/index.ts",
  ],
  [
    "lib/workbench/code-editor.ts",
    "laolao-workbench-code.js",
    "仅被孤儿簇引用: lib/workbench/index.ts",
  ],
  [
    "lib/workbench/index.ts",
    "laolao-workbench-code.js (同目录推断,源码未逐文件标注)",
    "无任何引用(桶文件/孤立)",
  ],
  [
    "lib/workbench/monaco-types.ts",
    "laolao-workbench-code.js (同目录推断,源码未逐文件标注)",
    "仅被孤儿簇引用: lib/workbench/code-editor.ts, lib/workbench/index.ts",
  ],
  [
    "lib/workbench/notebook.ts",
    "laolao-workbench-code.js (同目录推断,源码未逐文件标注)",
    "仅被孤儿簇引用: lib/workbench/index.ts",
  ],
  ["lib/workbench/status-bar.ts", "laolao-workbench.js", "仅被孤儿簇引用: lib/workbench/index.ts"],
  [
    "lib/workbench/terminal.ts",
    "laolao-workbench-term.js",
    "仅被孤儿簇引用: lib/workbench/index.ts",
  ],
  [
    "lib/workbench/types.ts",
    "laolao-workbench-code.js (同目录推断,源码未逐文件标注)",
    "仅被孤儿簇引用: lib/workbench/index.ts, lib/workbench/status-bar.ts, lib/workbench/workbench-panel-term.ts, lib/workbench/workbench-scm-ext.ts, lib/workbench/workbench-search.ts, lib/workbench/workbench-shell.ts, lib/workbench/workbench.ts",
  ],
  [
    "lib/workbench/workbench-panel-term.ts",
    "laolao-workbench-code.js (同目录推断,源码未逐文件标注)",
    "仅被孤儿簇引用: lib/workbench/index.ts",
  ],
  [
    "lib/workbench/workbench-scm-ext.ts",
    "laolao-workbench-code.js (同目录推断,源码未逐文件标注)",
    "仅被孤儿簇引用: lib/workbench/index.ts",
  ],
  [
    "lib/workbench/workbench-search.ts",
    "laolao-workbench-code.js (同目录推断,源码未逐文件标注)",
    "仅被孤儿簇引用: lib/workbench/index.ts",
  ],
  [
    "lib/workbench/workbench-shell.ts",
    "laolao-workbench-code.js (同目录推断,源码未逐文件标注)",
    "仅被孤儿簇引用: lib/workbench/index.ts",
  ],
  ["lib/workbench/workbench.ts", "laolao-workbench.js", "仅被孤儿簇引用: lib/workbench/index.ts"],
  [
    "lib/workbench/workspace-focus.ts",
    "laolao-workbench-code.js (同目录推断,源码未逐文件标注)",
    "仅被孤儿簇引用: lib/workbench/index.ts",
  ],
  [
    "pages/chat/artifact-library-controller.ts",
    "laolao-checkpoint.js (同目录推断,源码未逐文件标注)",
    "无生产引用,仅 1 个测试引用",
  ],
  [
    "pages/chat/biqi-notices-controller.ts",
    "laolao-checkpoint.js (同目录推断,源码未逐文件标注)",
    "无生产引用,仅 1 个测试引用",
  ],
  ["pages/chat/checkpoint-controller.ts", "laolao-checkpoint.js", "无生产引用,仅 1 个测试引用"],
  ["pages/chat/crew-summary.ts", "laolao-crew.js", "无生产引用,仅 1 个测试引用"],
  ["pages/chat/deep-think-arm.ts", "laolao-deep-think.js", "无生产引用,仅 1 个测试引用"],
  ["pages/chat/desktop-apps-controller.ts", "laolao-desktop-apps.js", "无生产引用,仅 1 个测试引用"],
  ["pages/chat/session-cards.ts", "laolao-session-cards.js", "无生产引用,仅 1 个测试引用"],
  ["pages/chat/session-tools-mention.ts", "laolao-session-tools.js", "无生产引用,仅 1 个测试引用"],
  ["pages/chat/session-tools-paste.ts", "laolao-session-tools.js", "无生产引用,仅 1 个测试引用"],
  ["pages/chat/sidebar-effort.ts", "laolao-sidebar.js", "无生产引用,仅 1 个测试引用"],
  ["pages/chat/sidebar-new-session-shortcut.ts", "laolao-sidebar.js", "无生产引用,仅 1 个测试引用"],
  ["pages/config/feedback-panel.ts", "laolao-feedback.js", "无生产引用,仅 1 个测试引用"],
  [
    "pages/config/material-preview-paths.ts",
    "laolao-material-preview.js",
    "无生产引用,仅 1 个测试引用",
  ],
  ["pages/config/memory-panel.ts", "laolao-memory.js", "无生产引用,仅 1 个测试引用"],
  ["pages/config/model-setup-helpers.ts", "laolao-model-setup.js", "无生产引用,仅 1 个测试引用"],
  [
    "pages/config/power-settings-model.ts",
    "laolao-power-settings.js",
    "无生产引用,仅 1 个测试引用",
  ],
  ["pages/config/rest-state.ts", "laolao-rest.js", "无生产引用,仅 1 个测试引用"],
  ["pages/config/update-dialog.ts", "laolao-update-dialog.js", "无生产引用,仅 1 个测试引用"],
  ["pages/config/user-settings-rules.ts", "laolao-settings-user.js", "无生产引用,仅 1 个测试引用"],
  ["pages/usage/cache-rate.ts", "laolao-usage-cache.js", "无生产引用,仅 1 个测试引用"],
  [
    "pages/usage/local-usage-snapshot.ts",
    "laolao-usage-stats.js + laolao-usage-cache.js",
    "无生产引用,仅 1 个测试引用",
  ],
];

const KNOWN_ORPHANS: readonly OrphanEntry[] = [...KNOWN_TEST_ONLY_INFRA, ...KNOWN_LEGACY_ORPHANS];

function walk(dir: string, out: string[] = []): string[] {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) {
      walk(full, out);
    } else if (entry.isFile() && full.endsWith(".ts") && !full.endsWith(".d.ts")) {
      out.push(full);
    }
  }
  return out;
}

function relPath(absPath: string): string {
  return absPath.slice(srcRoot.length + 1).replace(/\\/g, "/");
}

function stripTsComments(ts: string): string {
  return ts.replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|[^:])\/\/.*$/gm, "$1");
}

function extractImportSpecifiers(body: string): string[] {
  const specifiers: string[] = [];
  const patterns = [
    /(?:import|export)[^'";]*?from\s+["']([^"']+)["']/g,
    /\bimport\s+["']([^"']+)["']\s*;/g,
    /\bimport\(\s*["']([^"']+)["']\s*\)/g,
  ];
  for (const pattern of patterns) {
    let match: RegExpExecArray | null;
    while ((match = pattern.exec(body)) !== null) {
      specifiers.push(match[1]);
    }
  }
  return specifiers;
}

function resolveLocalModule(fromFile: string, importPath: string): string | null {
  if (!importPath.startsWith(".")) {
    return null;
  }
  const abs = resolve(dirname(fromFile), importPath);
  const candidates = [abs.replace(/\.js$/, ".ts"), `${abs}.ts`, join(abs, "index.ts"), abs];
  for (const candidate of candidates) {
    if (candidate.endsWith(".ts") && existsSync(candidate)) {
      return candidate;
    }
  }
  return null;
}

// Vite `import.meta.glob(...)`: boot/registry.ts auto-registers boot/<NNN>-*.ts this
// way. Read from the raw source, because patterns such as "!./*.test.ts" contain "/*",
// which stripTsComments would take for the start of a block comment.
function globToRegExp(pattern: string): RegExp {
  let source = "";
  for (let i = 0; i < pattern.length; i += 1) {
    const ch = pattern[i];
    if (ch === "*") {
      source += "[^/]*";
    } else if (ch === "[") {
      const end = pattern.indexOf("]", i);
      source += pattern.slice(i, end + 1);
      i = end;
    } else {
      source += ch.replace(/[.+?^${}()|\\]/g, "\\$&");
    }
  }
  return new RegExp(`^${source}$`, "u");
}

function extractGlobImports(fromFile: string, raw: string): string[] {
  const found: string[] = [];
  const call = /import\.meta\.glob(?:<[^>]*>)?\(\s*(\[[\s\S]*?\]|"[^"]*")\s*[,)]/g;
  let match: RegExpExecArray | null;
  while ((match = call.exec(raw)) !== null) {
    const parsed = JSON.parse(match[1]) as string | string[];
    const patterns = Array.isArray(parsed) ? parsed : [parsed];
    const exclude = patterns.filter((p) => p.startsWith("!")).map((p) => globToRegExp(p.slice(1)));
    for (const pattern of patterns.filter((p) => !p.startsWith("!"))) {
      const slash = pattern.lastIndexOf("/");
      const dirPart = pattern.slice(0, slash);
      const dir = resolve(dirname(fromFile), dirPart);
      const base = globToRegExp(pattern.slice(slash + 1));
      if (existsSync(dir)) {
        for (const name of readdirSync(dir)) {
          const rel = `${dirPart}/${name}`;
          if (name.endsWith(".ts") && base.test(name) && !exclude.some((re) => re.test(rel))) {
            found.push(join(dir, name));
          }
        }
      }
    }
  }
  return found;
}

function computeReachableFromMain(): Set<string> {
  const visited = new Set<string>([mainEntry]);
  const queue = [mainEntry];
  while (queue.length > 0) {
    const current = queue.shift() as string;
    const raw = readFileSync(current, "utf8");
    const body = stripTsComments(raw);
    const targets = [
      ...extractImportSpecifiers(body).map((specifier) => resolveLocalModule(current, specifier)),
      ...extractGlobImports(current, raw),
    ];
    for (const resolved of targets) {
      if (resolved && !visited.has(resolved)) {
        visited.add(resolved);
        queue.push(resolved);
      }
    }
  }
  return visited;
}

const allTsFiles = walk(srcRoot);
const nonTestTsFiles = allTsFiles.filter((f) => !f.endsWith(".test.ts"));
const reachableFromMain = computeReachableFromMain();

describe("ui no-orphan-modules scan coverage is not vacuous", () => {
  it("found a substantial number of non-test .ts files to scan", () => {
    expect(nonTestTsFiles.length).toBeGreaterThan(100);
  });

  it("main.ts's own import graph reaches more than just itself", () => {
    expect(reachableFromMain.size).toBeGreaterThan(10);
  });

  it("follows import.meta.glob in boot/registry.ts: boot steps reachable, tests excluded", () => {
    const bootDir = join(srcRoot, "boot");
    const steps = existsSync(bootDir)
      ? readdirSync(bootDir).filter((f) => /^\d+-.+\.ts$/u.test(f) && !f.endsWith(".test.ts"))
      : [];
    expect(steps.length).toBeGreaterThan(0);
    for (const f of steps) {
      expect(reachableFromMain.has(join(bootDir, f)), f).toBe(true);
    }
    expect([...reachableFromMain].filter((f) => f.endsWith(".test.ts"))).toEqual([]);
  });
});

describe("ui zero new orphan modules: every non-test .ts file is reachable from main.ts or whitelisted", () => {
  it("has no non-test .ts file outside main.ts's import graph and the known-orphan whitelist", () => {
    const whitelist = new Set(KNOWN_ORPHANS.map(([p]) => p));
    const offenders = nonTestTsFiles
      .filter((f) => f !== mainEntry)
      .filter((f) => !reachableFromMain.has(f))
      .map((f) => relPath(f))
      .filter((rel) => !whitelist.has(rel));
    expect(offenders).toEqual([]);
  });

  function findStaleEntries(entries: readonly OrphanEntry[]): string[] {
    return entries
      .map(([rel]) => rel)
      .filter((rel) => {
        const abs = join(srcRoot, rel);
        return !existsSync(abs) || reachableFromMain.has(abs);
      });
  }

  it("the test-only-infra whitelist has no stale entries", () => {
    expect(findStaleEntries(KNOWN_TEST_ONLY_INFRA)).toEqual([]);
  });

  // 裁定 (c)(#805)：K6 接线潮期间大量条目会变陈旧，陈旧只打印不失败；新增孤儿检查仍然失败。
  // K6 收尾时由协调者另派一单改回 expect(...).toEqual([]) 并清理白名单。
  it("the legacy orphan whitelist stale entries are reported (print-only, does not fail during K6 wiring wave)", () => {
    const stale = findStaleEntries(KNOWN_LEGACY_ORPHANS);
    if (stale.length > 0) {
      console.warn(
        `[no-orphan-modules] ${stale.length} stale legacy whitelist entries (wired or deleted; remove after K6):\n${stale.join("\n")}`,
      );
    }
    expect(Array.isArray(stale)).toBe(true);
  });

  it("every whitelist entry documents its laolao injection and who wires it", () => {
    for (const [path, injection, wiredBy] of KNOWN_ORPHANS) {
      expect(injection.trim(), path).not.toBe("");
      expect(wiredBy.trim(), path).not.toBe("");
    }
  });
});
