/**
 * 碧琪步骤行的工具说明中文化。
 *
 * 步骤行没有存下参数时（刷新后的历史、实时事件没赶上），会退回去读工具行
 * `.chat-tool-msg-summary__names` 里的说明。那段说明出自英文共用显示层
 * （`src/agents/tool-display-common.ts` / `tool-display-exec.ts`），会带
 * `for "…"`、`from …`、`in …`、`on …`、`with …` 这类英文连接词，放在
 * 「搜了 1 次网页」后面就成了中英混排。这里只按整句认那几种固定句式改写，
 * 认不出的原样返回（路径、命令、用户原文都不动）。
 */

const QUOTED_LIST = /^"(.*)"(…)?$/s;

/** `"a", "b"…` → `a、b…`；不是这种形状就原样返回。 */
function unquoteList(text: string): string {
  const m = QUOTED_LIST.exec(text);
  if (!m) {
    return text;
  }
  return m[1].split('", "').join("、") + (m[2] ?? "");
}

function lineRange(from: string, to: string): string {
  return from === to ? `第 ${from} 行` : `第 ${from}–${to} 行`;
}

/** `mode text, max 5000 chars` → `模式 text，最多 5000 字` */
function fetchSuffix(suffix: string): string {
  return suffix
    .split(", ")
    .map((part) => {
      const mode = /^mode (.+)$/.exec(part);
      if (mode) {
        return `模式 ${mode[1]}`;
      }
      const max = /^max (\d+) chars$/.exec(part);
      return max ? `最多 ${max[1]} 字` : part;
    })
    .join("，");
}

type Rule = [RegExp, (...groups: string[]) => string];

const RULES: Rule[] = [
  // web_search：for "q" (top 5) / for "a", "b"…
  [/^for (.+) \(top (\d+)\)$/s, (q, n) => `${unquoteList(q)}（前 ${n} 条）`],
  [/^for (.+)$/s, (q) => unquoteList(q)],
  // read
  [/^lines? (\d+)-(\d+) from (.+)$/s, (a, b, p) => `${p} ${lineRange(a, b)}`],
  [/^from line (\d+) in (.+)$/s, (n, p) => `${p} 第 ${n} 行起`],
  [/^first (\d+) lines? of (.+)$/s, (n, p) => `${p} 前 ${n} 行`],
  // web_fetch / attach / read
  [/^from (.+) \(((?:mode |max )[^()]*)\)$/s, (u, s) => `${u}（${fetchSuffix(s)}）`],
  [/^from (.+)$/s, (p) => p],
  // write / edit
  [/^(?:to|in) (.+) \((\d+) chars\)$/s, (p, n) => `${p}（${n} 字）`],
  // exec 摘要（tool-display-exec）
  [/^search (".*") in (.+)$/s, (q, t) => `在 ${t} 里搜 ${q}`],
  [/^find files named (".*") in (.+)$/s, (n, p) => `在 ${p} 里找名为 ${n} 的文件`],
  [/^find files in (.+)$/s, (p) => `在 ${p} 里找文件`],
  [/^list files in (.+)$/s, (t) => `列出 ${t} 里的文件`],
  [/^run git command in (.+)$/s, (c) => `在 ${c} 里运行 git 命令`],
  [/^run sed on (.+)$/s, (t) => `对 ${t} 运行 sed`],
  [/^print lines (\d+)-(\d+) from (.+)$/s, (a, b, t) => `${t} ${lineRange(a, b)}`],
  [/^print line (\d+) from (.+)$/s, (n, t) => `${t} 第 ${n} 行`],
  // 其余前缀
  [/^(?:to|in|on) (.+)$/s, (p) => p],
  [/^with (.+)$/s, (x) => x],
];

/**
 * 把共用显示层的英文工具说明改写成中文；认不出的原样返回。
 * exec 摘要末尾的 ` (in <cwd>)` 也一并改成 `（在 <cwd>）`。
 */
export function localizeToolDetailZh(detail: string): string {
  let text = detail.trim();
  // 工具行有输出正文时，说明位只放一个占位词 `output`，不是参数，不往步骤行上带
  if (!text || text === "output") {
    return "";
  }
  let tail = "";
  const cwd = /^(.+) \(in ([^()]+)\)$/s.exec(text);
  if (cwd) {
    text = cwd[1];
    tail = `（在 ${cwd[2]}）`;
  }
  for (const [re, render] of RULES) {
    const m = re.exec(text);
    if (m) {
      return render(...m.slice(1)) + tail;
    }
  }
  return cwd ? text + tail : text;
}
