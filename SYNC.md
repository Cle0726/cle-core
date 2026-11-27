# C.le. 内核与超级碧琪同步待办（SYNC）

对应计划 `docs/cle-core-1120/PLAN.md` 第七节「7.1 和碧琪同步」：

1. 超级碧琪主线照常给用户更新发版；在 K5 正式切换默认内核之前，超级碧琪修内核行为仍通过 `patch/` 补丁，并同时在 OpenClaw 与 C.le. 两种内核上跑 CI。
2. 当超级碧琪新增补丁，或修改了已搬进 `cle-core` 的补丁（`pinkie-patches.json` 中的 `sha256` 不再匹配）时，在此表登记一条待办。
3. **K5 正式切换默认内核之前，本表中的待办必须清零。**

## 待办与同步记录表

核对基准（2026-11-26）：超级碧琪 `main`@`2d249524e262f5f422af3cd72fc3b3db4271c647` 上的 `patch/*.mjs` 与 `cle-core` 分支 `core/k3-27-work-first-chat`@`04a296e8c9d45e954f8c30c02ef3d652beb2d59d`（K3 分支栈栈顶）里 `pinkie-patches.json` 记录的 `sha256` 逐个比对。K3 分支均未合入 `main`，`cle-core-v2026.7.1-2-c.1` ~ `c.3` 三个 tag 都不含 K3 提交，所以下表「已同步」只表示已搬进 `cle-core` 分支，合入哪个发布版本一律「待查」。超级碧琪提交一列：「基准」是 `pinkie-patches.json` 的 `pinkieCommit`，「末改」是基准 `main` 上最后一次改该补丁文件的提交。

| 补丁文件 | 超级碧琪提交 | 改动原因 | 状态（待同步 / 已同步） | 预计或实际合入的 `cle-core` 版本 |
|---|---|---|---|---|
| （K1 初始化，无补丁） | — | K1 初始化完成，补丁搬家将在 K3 按 `docs/cle-core-1120/PATCH-MAP.md` 逐个推进 | — | `cle-core-v2026.7.1-2-c.1` |
| `patch/apply-brand-text.mjs` | `dd20fab7750cf7117ba12a11f2acbc816b82709d`（K4 新增，碧琪 PR #84，合并提交 `47d027da`）；文件 sha256 `bd550d111d951eaab8b98a108d95f34d653f772e7f2c44550657410735ba0184` | 碧琪新增补丁：控制台里用户看得到的文字不再出现 OpenClaw，改为 `C.le.`；不改技术名字。不在 PATCH-MAP 的 35 个补丁里；`cle-core` 各分支未搬（`pinkie-patches.json` 无此条，`ui/src/components/app-sidebar.ts` 仍是 `OpenClaw`） | 待同步 | 待查（`cle-core` 尚无 K4 界面文字提交） |
| `patch/apply-overflow-compaction-events.mjs` | 基准 `71806012`；之后碧琪又改 `9a45e96f8d49853330aedacd8317184119ad01b4`、`78517c7e6a98ae077abd7f3d3ebf64d5bd7ec0b4`（碧琪 PR #149，合并提交 `df00e8e2`） | 补丁升到 v2：单帧超限只压缩 1 次并明白停下，帧超限只认 aws-quick 网关文字。`cle-core` 只搬了 v1 事件部分；sha256 记录 `f0ac45c85b36…`，当前 `5396ebb540c5bebcb47404fa8904b1720714899a1baf71d4165486218759d5dc`，不再匹配 | 待同步（v1 已搬：`core/k3-08-overflow-compaction-events`@`f4ff512d`；v2 未搬） | 待查 |
| `patch/apply-same-session-recovery.mjs` | 基准 `71806012`；末改 `0412ecec` | K3 #01：压缩失败时留在当前会话 | 已同步（sha256 匹配） | 未发布；`core/k3-01-same-session-recovery`@`db2e27bb`；版本待查 |
| `patch/apply-loopback-model-reliability.mjs` | 基准 `71806012`；末改 `f3b255ad` | K3 #02：本地中继不让 SDK 重复重试 | 已同步（sha256 匹配） | 未发布；`core/k3-02-loopback-model-reliability`@`f218c65b`；版本待查 |
| `patch/apply-work-thinking.mjs` | 基准 `71806012`；末改 `1143d566` | K3 #03：空 tool_calls 不截断思考 | 已同步（sha256 匹配） | 未发布；`core/k3-03-work-thinking`@`90c8b6ab`；版本待查 |
| `patch/apply-control-ui-cache.mjs` | 基准 `71806012`；末改 `15eafddc` | K3 #04：控制台静态文件加 ETag，命中回 304 | 已同步（sha256 匹配） | 未发布；`core/k3-04-control-ui-cache`@`05cf69b8`；版本待查 |
| `patch/apply-material-preview-csp.mjs` | 基准 `71806012`；末改 `7f94a809` | K3 #05：控制台 CSP 允许桌面壳的本地讲义预览 | 已同步（sha256 匹配） | 未发布；`core/k3-05-material-preview-csp`@`4aec0962`；版本待查 |
| `patch/apply-pinkie-managed-skills.mjs` | 基准 `71806012`；末改 `3f752c0e` | K3 #06：App 打包技能参与上游搜寻 | 已同步（sha256 匹配） | 未发布；`core/k3-06-pinkie-managed-skills`@`a1151f99`；版本待查 |
| `patch/apply-preflight-compaction-events.mjs` | 基准 `71806012`；末改 `bc7482b2` | K3 #07：发送前压缩也通知控制台 | 已同步（sha256 匹配） | 未发布；`core/k3-07-preflight-compaction-events`@`a675facb`；版本待查 |
| `patch/apply-chat-linebreaks.mjs` | 基准 `95f87e34`（v4；首搬时为 `b503b912`）；末改 `95f87e34` | K3 #09：单独的 `<br>` 换行、中文标点加粗、渲染失败显示可读文字；碧琪升 v4 后 `80c9912e` 跟登 sha256 | 已同步（sha256 匹配） | 未发布；`core/k3-09-chat-linebreaks`@`80c9912e`（源码 `44ad0a32`）；版本待查 |
| `patch/apply-retry-user-preservation.mjs` | 基准 `71806012`；末改 `ba2c0a64` | K3 #15：finalize 要求改写后重试，不丢第一条真实用户消息 | 已同步（sha256 匹配） | 未发布；`core/k3-15-retry-user-preservation`@`ad9b5ab1`；版本待查 |
| `patch/apply-retry-single-user.mjs` | 基准 `71806012`；末改 `ae380b95` | K3 #16：回复前失败自动重试，用户那句话不再写两遍 | 已同步（sha256 匹配） | 未发布；`core/k3-16-retry-single-user`@`88bfc292`；版本待查 |
| `patch/apply-compaction-boundary-recovery.mjs` | 基准 `71806012`；末改 `25f98333` | K3 #17：压缩准备里没有真实对话时只保留最近几轮 | 已同步（sha256 匹配） | 未发布；`core/k3-17-compaction-boundary-recovery`@`c5db9a29`；版本待查 |
| `patch/apply-context-budget.mjs` | 基准 `71806012`；末改 `a7eac34f` | K3 #18：压缩触发和保留量按窗口比例算 | 已同步（sha256 匹配） | 未发布；`core/k3-18-context-budget`@`c85ee994`；版本待查 |
| `patch/apply-history-image-thumbnails.mjs` | 基准 `71806012`；末改 `334f8ece` | K3 #19：超大带图用户消息在历史里保留文字、图片换缩图 | 已同步（sha256 匹配） | 未发布；`core/k3-19-history-image-thumbnails`@`d11b475a`；版本待查 |
| `patch/apply-thinking-capabilities.mjs` | 基准 `71806012`；末改 `3221054a` | K3 #20：逐路线显式声明的思考档位优先 | 已同步（sha256 匹配） | 未发布；`core/k3-20-thinking-capabilities`@`6f70c084`；版本待查 |
| `patch/apply-steer-images.mjs` | 基准 `71806012`；末改 `b2ada14d` | K3 #22：运行中追加把这一轮图片一起送进会话 | 已同步（sha256 匹配） | 未发布；`core/k3-22-steer-images`@`66dea270`；版本待查 |
| `patch/apply-steer-fallback-wait.mjs` | 基准 `71806012`；末改 `453233e5` | K3 #23：追加被接受后 chat.send 兜底写入等正在跑的那一轮 | 已同步（sha256 匹配） | 未发布；`core/k3-23-steer-fallback-wait`@`11edc467`；版本待查 |
| `patch/apply-work-first-media-gate.mjs` | 基准 `71806012`；末改 `b2ada14d` | K3 #24：带媒体的 final / block 发出前再过一次 before_message_write | 已同步（sha256 匹配） | 未发布；`core/k3-24-work-first-media-gate`@`05a0f6e8`；版本待查 |
| `patch/apply-queue-unconfirmed.mjs` | 基准 `71806012`；末改 `23a2fa6e` | K3 #28：「送达未确认」队列项刷新后保留并改为手动重试 | 已同步（sha256 匹配） | 未发布；`core/k3-28-queue-unconfirmed`@`cfbaf4b7`；版本待查 |
| `patch/apply-control-ui-workspace-media.mjs` | 基准 `71806012`；末改 `24fb5bcc` | K3 #29：附件预检放行主目录下普通文件交给网关校验 | 已同步（sha256 匹配） | 未发布；`core/k3-29-control-ui-workspace-media`@`eaf63522`；版本待查 |
| `patch/apply-image-access.mjs` | 基准 `71806012`；末改 `05a6d93f` | K3 #30：assertLocalMediaAllowed 放行产品允许的媒体根 | 已同步（sha256 匹配） | 未发布；`core/k3-30-image-access`@`261336e6`；版本待查 |
| `patch/apply-local-unrestricted-policy.mjs` | 基准 `71806012`；末改 `7703fe62` | K3 #31：`CLE_KK_LOCAL_UNRESTRICTED=1` 时不再对非 owner 去掉 cron/gateway/nodes | 已同步（sha256 匹配） | 未发布；`core/k3-31-local-unrestricted-policy`@`86bd1a0f`；版本待查 |
| `patch/apply-fake-ip-benchmark-v6.mjs` | 基准 `71806012`；末改 `b5cc95cd` | K3 #32：基准段放行同时放行 IPv6 `2001:2::/48` | 已同步（sha256 匹配） | 未发布；`core/k3-32-fake-ip-benchmark-v6`@`ef10249b`；版本待查 |
| `patch/apply-metre-lock.mjs` | 基准 `71806012`；末改 `59663725` | K3 #33：网关入口在正式版拦截未解锁的 Metre 请求 | 已同步（sha256 匹配） | 未发布；`core/k3-33-metre-lock`@`20a2881b`；版本待查 |
| `patch/apply-chat-timeline.mjs` | 基准 `71806012`；末改 `6890089b` | K3 #25：时间线投影、早回显、同发折叠与按记录时间排序 | 已同步（sha256 匹配） | 未发布；`core/k3-25-chat-timeline`@`292f4485`；版本待查 |
| `patch/apply-optimistic-user-reconcile.mjs` | 基准 `71806012`；末改 `16c46f12` | K3 #26：按发送 runId 对账，删掉乐观用户行 | 已同步（sha256 匹配） | 未发布；`core/k3-26-optimistic-user-reconcile`@`5fef8ade`；版本待查 |
| `patch/apply-work-first-chat.mjs` | 基准 `71806012`；末改 `fb37826a` | K3 #27：工作会话里 assistant-media 镜像替换它复制的原生回复 | 已同步（sha256 匹配） | 未发布；`core/k3-27-work-first-chat`@`04a296e8`；版本待查 |
