# K8-4-board-data：总谱投影字段核对与补齐（B1）

- 批次：kwatch 2026-12-07 09:22 UTC 派单（K8-3 缺口池 B1），对照 `K8-3-gap.md` B1 条目与
  `METRE-BOARD-SPEC.md` 第一节「五个问题」。
- 范围：只改 `src/gateway/metre-board-projection.ts`（纯事件流投影）与同目录测试文件；不碰组件 /
  `metre-app.ts`。
- 基线：`gh/main`（本分支 rebase 后为 `af937344`）。

## 一、字段表：`metre.board.snapshot` 投影现状

逐项对照 B1 要求的六块（节目单 / 小结 / 改谱 / 调音 / 用量 / 「没动静」判定）：

| 块                                      | 字段                                                                                      | 投影里已有？        | 来源事件                                                                              | 本次改动       |
| --------------------------------------- | ----------------------------------------------------------------------------------------- | ------------------- | ------------------------------------------------------------------------------------- | -------------- |
| 节目单（做到哪）                        | `plan: BoardPlanStepView[]`                                                               | 已有                | 最新一条 `plan_update` 事件，`planStepsFrom()` 解析 `steps/items`                     | 未改，核对无误 |
| 小结 / 小节（谁干了什么）               | `measures: BoardMeasureView[]`                                                            | 已有                | `measureLabel()` 把派发/提问/工具调用/结束/错误等事件映射成中文标签                   | 未改，核对无误 |
| 改谱（文件增删）                        | `changes: BoardFileChangeView[]`                                                          | 已有                | `changeFromEvent()`：补丁事件或写类工具事件，`changeCountsFromPayload()` 估算增删行数 | 未改，核对无误 |
| 调音 / 出错（基础设施 vs 业务错误分流） | `errors: BoardVoiceErrorView[]`                                                           | 已有                | `isBusinessErrorEvent()` 排除 `isInfraErrorEvent()`，只收业务错误                     | 未改，核对无误 |
| 用量                                    | `usage: BoardUsageSummary`（整板）+ 每个声部的 `voice.usage`                              | 已有                | `usageFromPayload()` 从 usage 类事件累加 input/output/total/points                    | 未改，核对无误 |
| **「没动静」判定**                      | `BoardVoiceView.lastActiveAt` / `.stale`；`MetreBoardSnapshot.staleVoiceCount` / `.stale` | **缺失 → 本次补齐** | 新增 `touchLastActive()`：取事件到达时间 `event.at` 与声部自身 `endedAt` 的较大值     | **新增**       |

六块里前五块（节目单、小结、改谱、调音、用量）在这次核对前就已经正确接线并有字段；
**唯一真实缺口是「没动静」判定**——声部本身没有记录“最后一次有事件触及它的时间”，
板级也没有汇总“有几个声部卡住了”。

## 二、本次补的字段

### `src/gateway/metre-board-projection.ts`

- `BoardVoiceView` 新增：
  - `lastActiveAt: number | null` — 这个声部最后一次有事件触及它的时间；没有事件就是 `null`。
  - `stale: boolean` — `mark === "run"` 且 `now - lastActiveAt > 90_000` 时为 `true`。**只对
    `run` 状态判定**：已经 `done`/`wait`/`fail` 的声部即使很久没有新事件，也不算“没动静”
    （那是正常的——事情已经处理完或在等人，不是卡住）。
- `MetreBoardSnapshot` 新增：
  - `staleVoiceCount: number` — 处于 `run` 状态但没动静的声部个数。
  - `stale: boolean` — `staleVoiceCount > 0`，供总览一眼判断整板是否有声部卡住。
- 新增导出常量 `STALE_VOICE_THRESHOLD_MS = 90_000`（90 秒），阈值由投影层统一定义，
  前端不用重复硬编码或自己算。
- 新增内部 helper `touchLastActive(voice, candidate)`：`lastActiveAt` 只会向大走，取
  `event.at` 与声部自身时间字段（如 `endedAt`）里的最大值，在以下三处调用：
  - 每条与某个声部相关的事件到达时（通用触达点）；
  - lifecycle 事件判定为“结束”时（`voice.endedAt` 赋值后立即同步 `lastActiveAt`）；
  - 通用结束类事件（`isEndKind`）判定为“结束”时，同上。
- `emptySnapshot()` 同步补上 `staleVoiceCount: 0` / `stale: false`，保持类型完整。

## 三、怎么测的

`src/gateway/metre-board-projection.test.ts` 新增一个 `"没动静（stale）判定"` describe 块，
共 6 条用例（原 68 条测试 + 本次 6 条 = 74 条，全部通过）：

1. **run 状态超过阈值无新事件记为没动静**——`dispatch` 后到 `now = 90_000 + 1`，断言
   `voice.mark === "run"`、`lastActiveAt` 保持在事件发生时刻、`stale === true`，
   板级 `staleVoiceCount === 1`、`stale === true`。
2. **未超过阈值不算没动静**——同样的事件在 `now = 90_000`（刚好等于阈值，不超过）时，
   断言 `stale === false`、`staleVoiceCount === 0`。
3. **`done` 状态即使长期无事件也不算没动静**——只有一条 `turn.end` 事件（没有先 `run`），
   `now` 设到很远的未来，断言 `mark === "done"`、`stale === false`。
4. **`wait` 状态即使长期无事件也不算没动静**——只有一条 `ask_user` 事件，`now` 设到很远的
   未来，断言 `mark === "wait"`、`stale === false`。
5. **`lastActiveAt` 取事件到达时间与结束时间字段中的较大值**——`dispatch`（`at: 0`）后跟一条
   `lifecycle` 结束事件（`event.at: 10`，但 payload 里 `endedAt: 50_000`），断言
   `lastActiveAt === 50_000`（取 `endedAt`，不是事件到达的 `10`）。
6. **多声部混合时 `staleVoiceCount` 与 `stale` 按“没动静的 run 声部”计数**——四个声部
   分别处于：卡住的 `run`、刚起步的 `run`（未超阈值）、已经 `done`，断言只有卡住的那个
   声部 `stale === true`，`staleVoiceCount === 1`。7.（附带）空快照的 `staleVoiceCount` / `stale` 均为默认零值。

验证命令（均在 `win/kx12-k83-b1-board-fields` 分支，rebase 到 `gh/main@af937344` 之后重跑）：

```bash
node scripts/run-vitest.mjs run --config test/vitest/vitest.gateway-core.config.ts \
  --maxWorkers=1 src/gateway/metre-board-projection.test.ts
# → Test Files 1 passed (1) / Tests 74 passed (74)

node scripts/run-oxlint.mjs apps/metre-web
# → 本次改动的两个文件零告警（仓库里其余 30 条告警均为改动前已存在的无关文件，未新增）

cd apps/metre-web && node ../../node_modules/vite/bin/vite.js build
# → built in 441ms，无错误
```

## 四、未动的范围

- 没有新建或修改 `components/` 下任何组件、`metre-app.ts`、`main.ts`——投影层改动不涉及
  界面消费方。`B2`（声部 + 节目单 + 等你 UI）、`B3`（小节/改谱/调音/记忆/排练区块组件）、
  `B4`（总谱按键）仍按原计划留给后续派单。
- 节目单 / 小结 / 改谱 / 调音 / 用量这五块字段在本次核对前已经存在且正确，没有发现需要
  补的缺口，所以没有改动对应代码——仅在上面字段表里逐条列出核对结论，避免重复劳动。
