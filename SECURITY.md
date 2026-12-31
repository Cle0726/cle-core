# 安全政策（C.le. Core）

感谢你关注 **C.le. Core** 与 **超級碧琪（Super Pinkie）** 的安全性。

## 安全模型

C.le. Core 是面向个人设备的**本地优先** AI 运行内核与跨端协同引擎：

- 本地网关默认仅服务于本机操作者，请勿在未配置隔离与鉴权的情况下直接将本机网关端口暴露到公网。
- 手机端与电脑端的远程连接采用端到端加密通道与按设备独立签发的凭据，单台设备可在账户或客户端中随时移除吊销。
- 电脑端提供分级执行权限与审批机制，高风险命令或跨目录改动可配置为改前确认。

## 报告安全漏洞

如果你发现了真实可复现的安全漏洞（例如权限绕过、加密通道缺陷、凭据泄漏或远程命令执行等），请勿在公开 Issue 中直接披露利用细节：

- 优先通过 GitHub **Security Advisories（私密漏洞报告）** 提交给 [`Cle0726/cle-core`](https://github.com/Cle0726/cle-core/security/advisories/new) 或 [`Cle0726/super-pinkie`](https://github.com/Cle0726/super-pinkie/security/advisories/new)。
- 报告时请尽量附上复现步骤、影响版本与预期修复建议，我们会尽快核实并在确认后发布安全更新。
