// A provider may omit the label or send untrusted text. Never use the shell
// command, a document excerpt or a URL as the fallback sentence.
export function cleanPurpose(value: unknown): string {
  if (typeof value !== "string" || value.length > 120) return "";
  const text = value
    .trim()
    .replace(/^正在\s*/u, "")
    .replace(/[，。！？.!…]+$/u, "");
  if (
    !text ||
    text.length > 46 ||
    !/[\u3400-\u9fff]/u.test(text) ||
    /[\r\n\x60<>|$\\/=;]|[\u202a-\u202e\u2066-\u2069]|\S+@\S+|[\w-]{24,}|密钥|密码|令牌|token|secret|已完成|已成功|已经|执行成功/iu.test(
      text,
    )
  )
    return "";
  return text.replace(/\s+/gu, " ");
}

export function toolPurpose(
  name: string,
  args: Record<string, unknown> | null | undefined,
  kind: string,
): string {
  const fromModel = cleanPurpose(args?.pinkieStatus);
  if (fromModel) return fromModel;
  if (name === "pinkie_whiteboard") {
    if (args?.action === "mindmap") return "整理白板思维导图";
    if (args?.action === "draw") return "在白板上绘图";
    if (args?.action === "read") return "查看白板内容";
    if (args?.action === "add_notes") return "添加白板便签";
    if (args?.action === "delete") return "删除白板元素";
    if (args?.action === "link") return "连接白板元素";
    if (args?.action === "group") return "给白板元素分组";
    return "更新白板";
  }
  if (name === "web_gpt") {
    if (args?.action === "status") return "查询网页任务进度";
    if (args?.action === "cancel") return "取消网页任务";
    if (args?.action === "account") return "检查网页登录状态";
    if (args?.action === "options") return "检查网页模型和思考选项";
    if (args?.output === "video") return "请求网页生成视频";
    if (args?.output === "image" || args?.action === "image") return "请求网页生成图片";
    return "处理网页协作请求";
  }
  const raw = args?.command ?? args?.cmd;
  const cmd = typeof raw === "string" ? raw.trim() : "";
  if (/^gh\s+run\s+view\b.*--log-failed\b/u.test(cmd)) return "查看构建失败日志";
  if (/^git\s+(?:diff|status)\b/u.test(cmd)) return "检查代码改动";
  if (/^(?:npm|pnpm|yarn|bun)\s+(?:run\s+)?test\b/u.test(cmd)) return "运行项目测试";
  if (/^(?:ps|top)\b/u.test(cmd)) return "查看进程资源占用";
  if (/^codesign\s+.*--verify\b/u.test(cmd)) return "验证应用签名";
  if (/^(?:rg|grep|git grep)\s/u.test(cmd)) return "搜索相关代码";
  if (kind === "test") return "运行项目测试";
  if (kind === "exec") return name === "process" ? "检查后台任务" : "执行命令";
  if (kind === "tool") return "调用工具";
  if (kind === "browse") return "操作浏览器";
  if (kind === "fetch") return "读取网页内容";
  if (kind === "image") return "处理图片";
  if (kind === "build") return "构建项目";
  return "";
}

export function compactTime(ms: number): string {
  if (ms < 1000) return "<1 秒";
  const seconds = Math.floor(ms / 1000);
  if (seconds < 60) return seconds + " 秒";
  return Math.floor(seconds / 60) + " 分" + (seconds % 60 ? " " + (seconds % 60) + " 秒" : "");
}
