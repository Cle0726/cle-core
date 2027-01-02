# Pinkie DSH · 已配对手机的文档执行端

这是随 C.le. 打包的网关插件，不需要加载 examples 下的钩子，不截获聊天。只有启用插件后才能使用。不要同时安装早期 pinkie-phone-dsh 示例。

## 独立部署

1. 使用带有 dist/extensions/pinkie-dsh 的 C.le. 构建。使用独立的测试网关和状态目录，Node 24.15+（24.x）。不要覆盖发布中的安装包。
2. 在该网关的状态目录下创建新的、只有网关账户可写的 `pinkie-dsh/runtime` 目录。在此空目录运行下列命令；审核并保留生成的锁文件，后续相同部署请用 `npm ci --ignore-scripts`。SDK 不装进用户工作区；网关启动和任务执行时均不下载依赖。
   ```
   npm init -y
   npm install --save-exact --ignore-scripts --no-audit --no-fund @deepseek-ai/dsh@0.3.0-rc.2 debug@4.4.3 ms@2.1.3
   ```
3. 在该实例的 plugins.entries 下启用 `"pinkie-dsh": { "enabled": true }`，若使用插件白名单按现有策略允许这个 ID。只使用宿主原本允许的模型，不改模型、账户或工具权限。重启隔离网关。未部署 SDK、无模型权限或未启用时任务不会改发到普通聊天。
4. 从已配对的手机发出「提纲」「修改文档」「活动通知」或一份纯文本写作任务。在该实例的 `pinkie-dsh/documents` 核对新建 TXT。模型使用宿主账号与额度。停用插件并重启即可停止接受新任务，不会删除已交付文件。

## 协议和回收

- `pinkie.dsh.submit`：operator.write，必须携带经网关验证的设备身份。参数 runId、匹配的内部 sessionKey、kind（document/draft）及单份 message。拒绝用户聊天键、文件名、路径、工具或模型选择。每设备最多一个在执行，单进程总计最多两个。
- `pinkie.dsh.status`：operator.read，只有原设备可以用 runId 查询。长轮询，不需要保持手机在线。`cancel` 和 `ack` 需要 operator.write。取消只作用于本任务。终态确认前不承诺已停止。
- 电脑只在任务期间启动独立 SDK 工作进程，临时主目录、会话和工作目录用完释放。SDK 使用本机一次性中转，宿主不会把实际密钥交给它。无模型工具、无自动重试，不提供命令行、任意路径访问或系统控制。不是操作系统级沙箱。
- SDK 任务不用普通会话存储。只保存 24 小时的任务标识、去重摘要、状态及待领取的回执，手机落盘确认后去除回执正文。电脑侧交付文件独立保留。若电脑进程崩溃，不会靠重放输入继续计费，未完成记录显示为中断。普通电脑任务仍走单独的 subagent 路径，不能把网关会话归档和 SDK 回收混为一谈。

## 回归

在仓库根目录执行 `node --test extensions/pinkie-dsh/runtime.test.mjs`。设置 TEST_DSH 为上述 runtime/node_modules/@deepseek-ai/dsh 的绝对路径可同时运行四种任务的实际 SDK 回归。测试使用模拟网关与模拟模型，不使用正式实例。
