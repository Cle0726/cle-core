import type { ToolSummary } from "./host.js";
// User-facing text: the install preview and the tool catalog the model sees.
// No product branding appears here.
import { PERMISSION_KINDS, PERMISSION_LABEL } from "./inspect.js";
import type { InstallPreview } from "./manager.js";
import { describeResolved } from "./source.js";

const MAX_FILES_LISTED = 60;

function formatBytes(bytes: number): string {
  if (bytes < 1024) {
    return `${bytes} B`;
  }
  if (bytes < 1024 * 1024) {
    return `${(bytes / 1024).toFixed(1)} KB`;
  }
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}

export function formatInstallPreview(preview: InstallPreview): string {
  const insp = preview.inspection;
  const lines: string[] = [];
  lines.push(
    `社区插件：${insp.packageName}${insp.version ? ` ${insp.version}` : ""}（编号 ${preview.id}）`,
  );
  if (insp.description) {
    lines.push(`说明：${insp.description}`);
  }
  lines.push(`来源：${describeResolved(preview.source)}`);
  lines.push(`许可证：${insp.license || "未声明"}`);
  lines.push(`入口：${insp.entry || "（无）"}`);
  lines.push(`需要的宿主服务：${insp.requiredServices.join("、") || "（无）"}`);
  lines.push("");
  if (!insp.supported) {
    lines.push("✗ 不支持，不能安装：");
    for (const reason of insp.refusals) {
      lines.push(`  - ${reason}`);
    }
  } else if (preview.alreadyInstalled) {
    lines.push(`✗ ${preview.id} 已经装过了。社区插件不更新：要换版本请先卸载再重新安装。`);
  } else {
    lines.push("✓ 是工具类插件，可以安装。");
  }
  for (const note of insp.notes) {
    lines.push(`  · ${note}`);
  }
  lines.push("");
  const flagged = PERMISSION_KINDS.filter((kind) => insp.permissions[kind].length > 0);
  if (flagged.length === 0) {
    lines.push("权限：静态检查没有发现读写文件、联网、执行命令或读取凭据的代码。");
  } else {
    lines.push("⚠ 权限提示（安装前需要你逐项同意）：");
    for (const kind of flagged) {
      lines.push(`  [${kind}] ${PERMISSION_LABEL[kind]}`);
      for (const ev of insp.permissions[kind]) {
        lines.push(`      ${ev.file}${ev.line > 0 ? `:${ev.line}` : ""}  ${ev.text}`);
      }
    }
  }
  lines.push(
    "注意：插件代码会在内核进程里运行，能做到它源码里写的一切；上面是静态扫描的结果，不是沙盒。只安装你信任的插件。",
  );
  lines.push("");
  lines.push(`文件（${insp.files.length} 个，共 ${formatBytes(insp.totalBytes)}）：`);
  for (const file of insp.files.slice(0, MAX_FILES_LISTED)) {
    const code = /\.(?:c|m)?js$/.test(file.path) ? "  [代码]" : "";
    lines.push(
      `  ${file.path}  ${formatBytes(file.size)}  sha256:${file.sha256.slice(0, 12)}${code}`,
    );
  }
  if (insp.files.length > MAX_FILES_LISTED) {
    lines.push(`  …还有 ${insp.files.length - MAX_FILES_LISTED} 个文件`);
  }
  return lines.join("\n");
}

const MAX_SCHEMA_CHARS = 1200;
const MAX_CATALOG_CHARS = 24_000;

/** Description of the dispatcher tool: which community tools exist and how to call them. */
export function formatToolCatalog(tools: ToolSummary[]): string {
  const head = [
    "调用用户安装的社区插件工具。参数 tool 填下面列出的工具编号（插件编号/工具名），arguments 按该工具的参数格式填写。",
    "如果参数格式被省略，先用 describe: true 查询完整参数格式。",
    "",
    "可用工具：",
  ];
  let body = "";
  for (const tool of tools) {
    let entry = `- ${tool.id}：${tool.description.replace(/\s+/g, " ").trim()}`;
    if (tool.parameters) {
      const schema = JSON.stringify(tool.parameters);
      entry +=
        schema.length <= MAX_SCHEMA_CHARS
          ? `\n  参数：${schema}`
          : "\n  参数：（较长，先用 describe: true 查询）";
    }
    if (body.length + entry.length > MAX_CATALOG_CHARS) {
      body += `\n- …还有 ${tools.length - body.split("\n- ").length} 个工具，用 describe: true 查询`;
      break;
    }
    body += `${body ? "\n" : ""}${entry}`;
  }
  return [...head, body].join("\n");
}
