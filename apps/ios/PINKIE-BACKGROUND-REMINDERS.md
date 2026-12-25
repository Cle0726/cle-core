# 苹果 Pinkie：后台提醒方案

只是方案，还没写代码。对应任务单 #1694 第 5 件。

## 结论

要接苹果推送（APNs），由连接服务发，推送里只放固定标题，不放任何任务内容。

## 现在是怎样

- 电脑做完事或等你确认时，向连接服务发一条提醒：类型、固定的一句标题、会话编号。不带内容。
- 苹果版靠系统的后台刷新（`PinkieReminders.swift`，最早 5 分钟后）去取。什么时候跑由系统决定，所以会晚。
- 上课提醒是手机本地定时的，不受影响，也不在本方案里。

## 为什么是推送

- 后台刷新的时间 App 管不了。
- 「静默推送」也不行：苹果说它优先级低、不保证送达、每小时别超过两三条，App 被划掉后还会丢弃。
- 所以要发看得见的推送（alert）。

## 为什么由连接服务发

- 内核自带直连 APNs 的代码，但要把推送私钥（.p8）放在发送的机器上。放到每个用户的电脑上等于把私钥交出去。
- 内核自带的推送中转只认上游官方发行版，Pinkie 用不了。
- 连接服务本来就收着每一条提醒，在那里发最简单，私钥只在一台机器上。

## 要改什么

### 连接服务（super-pinkie `services/cloud-link/`，现在标着别碰，等放开再做）

1. 新增接口：手机用自己的连接凭证登记和撤销推送令牌（令牌 + 沙盒或正式环境）。
2. 设备下线、退出登录时删掉它的令牌。
3. 收到 `POST /events` 存好之后，给这个账号登记过的苹果设备发推送。发失败不影响存储，手机照旧能自己取。
4. APNs 回 410 或 `BadDeviceToken` 时删掉令牌。
5. 私钥、Key ID、Team ID 只放服务器配置里，不进仓库；令牌不写日志。

推送要带：`apns-push-type: alert`、主题为 App 的包名、`apns-collapse-id: event-<序号>`。

### 苹果端

1. 打开 Push Notifications 能力（`aps-environment`）。
2. 用户允许通知后注册推送，把令牌交给连接服务。
3. 点推送打开对应对话。
4. 后台刷新保留做兜底。本地通知用同一个编号 `event-<序号>`，避免同一件事提醒两次（要真机验）。

## 内容怎么不经过明文

**第一步（建议就停在这里）**：推送只放连接服务本来就知道的固定标题，比如「碧琪在等你确认」。苹果和服务器看不到任务内容、文件名、对话。点开 App 后，内容走现有的端到端加密通道。

**第二步（只有想在通知里直接看到详情才做）**：

1. 手机和电脑经现有加密通道约定一把只用于通知的密钥。
2. 电脑加密详情，连接服务只转发密文。
3. 推送带 `mutable-content: 1` 和一句兜底标题。苹果端加一个通知服务扩展（Notification Service Extension）解密后改写通知；来不及或失败就显示兜底标题。
4. 代价：多一个 App 扩展、密钥要在 App 和扩展间共享、电脑插件和连接服务都要改。

## 要你准备什么

- 苹果开发者计划会员（每年 99 美元）。免费账号大概率开不了推送（苹果能力表没能读出来，没核实）。
- 在开发者后台给 `cv.cle0726.pinkie` 打开 Push Notifications。
- 生成一把 APNs 密钥（.p8），记下 Key ID 和 Team ID，**自己放到服务器上**，不要发进聊天或仓库。
- 服务器能访问苹果的推送地址。
- 一台真 iPhone 验收：锁屏、App 被划掉、重装后各试一次。

## 解决不了的

- 用户关了通知或开了专注模式。
- 电脑关机或离线时本来就没有提醒。
- 苹果也不保证每条推送都立刻送达。

## 顺带发现（按仓库代码，线上没验）

电脑会用类型 `briefing` 发「早报到了 / 晚报到了」，但连接服务只收 `done`、`approval`、`failed`，所以这两条现在会被拒收，手机收不到。改推送时应一起改。

## 出处

- 苹果：[后台推送](https://developer.apple.com/documentation/usernotifications/pushing-background-updates-to-your-app)、[改写通知内容](https://developer.apple.com/library/archive/documentation/NetworkingInternet/Conceptual/RemoteNotificationsPG/ModifyingNotifications.html)、[开发者计划](https://developer.apple.com/programs/whats-included/)
- 代码：`apps/ios/Pinkie/Sources/PinkieReminders.swift`、`src/infra/push-apns.ts`、`src/gateway/server-node-events.ts`，以及 super-pinkie 的 `services/cloud-link/server.mjs`、`services/mode-architecture/phone-service.mjs`
