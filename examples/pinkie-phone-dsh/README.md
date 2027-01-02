# 手机通知与单页提纲 → 电脑 DSH（隔离示例，默认不安装）

手机仍用原生界面，不要求手机安装 Node。这里只处理手机预览后发出的「整理活动文档」、「整理本页提纲」与「修改文档」，不接管普通聊天或任意文件操作。单独检出示例不会修改网关配置。请勿在正在发版的实例上试用。

## 先做无账号测试

从仓库根目录运行，Node 24.15+（24.x）。普通模式不需要下载依赖：

```powershell
node --test examples/pinkie-phone-dsh/adapter.test.mjs
node --test examples/pinkie-phone-dsh/plan.test.mjs
```

完整测试在仓库外的**独立、可信、空目录**中准备 SDK，安装与运行分开。不要复用工作区、用户的 DSH 主目录或全局安装。保留安装生成的锁文件以便复验。

```powershell
$testRoot = Join-Path ([IO.Path]::GetTempPath()) ("pinkie-sdk-" + [guid]::NewGuid())
New-Item -ItemType Directory -Path $testRoot | Out-Null
Push-Location $testRoot
try {
  npm init -y
  npm install --save-exact --ignore-scripts --no-audit --no-fund "@deepseek-ai/dsh@0.3.0-rc.2" "debug@4.4.3" "ms@2.1.3" "@modelcontextprotocol/client@2.2.0" "@modelcontextprotocol/server@2.2.0"
  $env:TEST_DSH = (Resolve-Path "./node_modules/@deepseek-ai/dsh").Path
} finally {
  Pop-Location
}
node --test --test-reporter=spec examples/pinkie-phone-dsh/adapter.test.mjs
```

已有同版本独立安装时只设 `TEST_DSH`。适配器测试为 **11 通过、0 跳过**。三项用实际 DSH SDK 的 initialize → session/query → assistant/message → turn/end，通知还会启动本地 stdio MCP 子进程。**模拟网关和模型**，不读取登录凭据、不使用付费接口。另有 2 项计划卡检查，核对双端配色、文字对比度和两处聊天入口。这些检查不代替设备 UI 测试。

## 仅供隔离开发网关联调

这是有会话读取权限的本地代码。只在无私人对话的测试实例安装，检查插件及 SDK 目录的所有者，宿主需能直接用 Node 启动子进程；未验证打包后的桌面程序。SDK 根目录是 **包含该 SDK package.json 与 lib/bin.js 的目录**。加载路径指向本例的 plugin 子目录，不是 examples 根目录。以下是独立测试实例的配置片段，不要覆盖现有配置：

```json
{
  "plugins": {
    "load": { "paths": ["C:/dev/cle-core/examples/pinkie-phone-dsh/plugin"] },
    "entries": {
      "pinkie-phone-dsh": {
        "enabled": true,
        "hooks": { "allowConversationAccess": true, "timeouts": { "before_agent_reply": 80000 } },
        "config": {
          "enabled": true,
          "sessionKey": "agent:main:pinkie-phone",
          "sdkRoot": "C:/dev/pinkie-test-sdk/node_modules/@deepseek-ai/dsh",
          "useLocalMcp": true
        }
      }
    }
  }
}
```

- 如测试实例已有插件允许名单，需单独核准此插件。非内置插件未显式允许会话访问就不会收到此钩子。只接受指定手机会话、webchat 和用户消息。会话键是路由条件，不是设备身份证明；有权在该会话说话的人也能触发此格式。不要对公共会话启用。
- 真网关会使用宿主默认模型及计费。只在默认智能体对应的测试会话且已批准模型用量时验证。不要为此扩大宿主的模型权限。未加载、会话不匹配、被更早的钩子接管或宿主钩子超时，均可能走原有电脑聊天；不能把普通回复当作 DSH 执行证据。
- 手机直聊「＋」选文本或使用草稿，例如「读书会 / 2027年9月8日 下午3:00」。核对活动名和时间，点「交给电脑整理文档…」再次确认。在电脑工作目录检查新增的 notice-UUID.txt、星期和正文，在手机检查回执与附件。不要带私人原文。关闭时从隔离实例移除本例配置并停止实例，不影响手机本地待办。
- 或在阅读页点「提纲」，确认只发当前页。按「发送给电脑」才派出任务；这会把整页交给电脑及在线模型，也可能保留在电脑会话历史中。检查新增的 outline-UUID.txt。手机收到完整、可内联的纯文本时，可展开并点「保存副本」。核对 UTF-8 正文与电脑文件一致。取消系统保存不会另行派活。

- 收到过完整文档才在「＋」下显示最近文档。历史中同种同文只显示最新一份，清空聊天后不另存索引。可在聊天文档或最近文档点「改一版」填写单行要求。确认后只派出所选正文和调整要求，不读原路径；电脑另建 revision-UUID.txt，原稿不覆盖。普通聊天上下文不拼入文档回执，包括缺少结尾标记的半截正文。

## 边界与验收

- 手机直聊派到电脑的每个任务只创建一次内部执行键，形如 `agent:main:subagent:pinkie-phone:work-<uuid>`。用户建的子聊天仍是 `agent:main:pinkie-phone-<roomUuid>`，其执行键则是 `agent:main:subagent:pinkie-phone-<roomUuid>:work-<uuid>`。插件只认配置指定的手机会话及其精确匹配的执行键，不对其他子聊天通配。键是路由条件，不是身份凭据。
- 仅往内部键投递一次 chat.send。agent.wait 核对同一 runId 后读取执行结果，终态才向该键发送 sessions.patch(archived=true)，不删除历史、不操作用户房间。等待超时、断线、应用被杀或电脑拒绝归档时不承诺远端回收；新任务仍使用新键。需要联调确认目标电脑支持这些 RPC 和权限。不能把归档当作销毁文本。

- 通知只发固定要求、标题及开始时间。MCP 开启时由适配器调用本地只读星期核对工具，只收一个时刻；未开启按相同规则本地计算。提纲只发固定要求和一页 JSON 字符串（不超过 900 个 UTF-16 单元），不使用 MCP，不附其他页面、原文件、文件名或路径。
- 每份文档一个临时目录和一个 DSH 进程。只允许一次带随机凭据的回环模型调用；传入宿主的是固定提示与对应资料，不转发 SDK 私有配置、系统提示或工具。拒绝 SDK 操作审批，文档由适配器在工作目录独占新建，不覆盖旧文件。这些限制不构成操作系统沙箱。
- 附件和手机副本是两条路径。短纯文本可附在回执中，超长或含不支持字符时只提示在电脑查看。手机只从匹配的电脑回执另存纯文本，不执行指令、不请求远程路径。普通文字、缺少末尾标记的回执不提供保存按钮。卡片不是身份或文件完整性的证明。此示例不会伪造分步进度，只有会话实际提供计划时才显示计划卡。
- 同会话、工作目录和内容的并发请求合并。成功结果在本进程缓存 5 分钟，最多 32 份；不会自动重试。重启、换会话或过期后不保证去重。文档返回为 mediaUrl，另附受限纯文本预览；计量仅使用宿主实际提供的总量。不要将测试桩的计量视为真实费用。
- 65 秒内部超时，网关关闭时中断。手机点停止只表示已请求停止，不能保证取消已在执行的插件钩子。真实联网、重连、后台、停止、输出附件的网关转发和双端打开仍需联调。
