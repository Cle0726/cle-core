/**
 * H2 export (laolao-session-tools.js "H2 export"): the 导出会话 dialog and the
 * Markdown / PDF / 长图 export through the native bridge. The Markdown → HTML
 * renderer and the export page template are ported verbatim (no raw HTML
 * passes through; one block per turn so print breaks fall between turns).
 */
import { clip, isTemp, stamp, type SessionToolsKit } from "./session-tools-kit.ts";

const NATIVE_KEY = "__pinkieNativeBridge";
const EXPORT_LOG_KEY = "__pinkieExportLog";

export type ExportFormat = "md" | "pdf" | "png";
type NativeResult = { ok?: boolean; cancelled?: boolean; error?: string; path?: string };
type NativeBridge = {
  hasNative?: () => boolean;
  pinkieNative?: (message: Record<string, unknown>, timeout?: number) => Promise<NativeResult>;
};

export const safeName = (title: unknown): string =>
  String(title || "碧琪会话")
    .replace(/[\\/:*?"<>|\n\r\t]+/g, "-")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 60) || "碧琪会话";

const HTML_ESCAPES: Readonly<Record<string, string>> = {
  "&": "&amp;",
  "<": "&lt;",
  ">": "&gt;",
  '"': "&quot;",
  "'": "&#39;",
};
export const escapeHtml = (text: unknown): string =>
  String(text).replace(/[&<>"']/g, (ch) => HTML_ESCAPES[ch] ?? ch);

function inline(text: string): string {
  const codes: string[] = [];
  let out = escapeHtml(text).replace(/`([^`]+)`/g, (_, code: string) => {
    codes.push(code);
    return `\u0000${codes.length - 1}\u0000`;
  });
  out = out
    .replace(
      /!\[([^\]]*)\]\((data:image\/[a-z.+-]+;base64,[A-Za-z0-9+/=]+|https?:[^)\s]+)\)/g,
      (_, alt: string, src: string) => `<img alt="${alt}" src="${src}">`,
    )
    .replace(
      /\[([^\]]+)\]\((https?:[^)\s]+)\)/g,
      (_, label: string, href: string) => `<a href="${href}">${label}</a>`,
    )
    .replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>")
    .replace(/(^|[^*])\*([^*\s][^*]*)\*/g, "$1<em>$2</em>")
    .replace(/~~([^~]+)~~/g, "<del>$1</del>");
  // Verbatim port: the injection parks inline code behind NUL placeholders.
  return out.replace(
    // oxlint-disable-next-line no-control-regex
    /\u0000(\d+)\u0000/g,
    (_, index: string) => `<code>${codes[Number(index)]}</code>`,
  );
}

/** Small Markdown → HTML: headings, lists, quotes, code, tables, emphasis, links, images. */
export function markdownToHtml(markdown: unknown): string {
  const lines = String(markdown || "")
    .replace(/\r\n?/g, "\n")
    .split("\n");
  const html: string[] = [];
  let index = 0;
  const isTableSep = (line: string) =>
    /^\s*\|?\s*:?-{2,}:?\s*(\|\s*:?-{2,}:?\s*)*\|?\s*$/.test(line);
  const cells = (line: string) =>
    line
      .trim()
      .replace(/^\||\|$/g, "")
      .split("|")
      .map((cell) => inline(cell.trim()));
  while (index < lines.length) {
    const line = lines[index];
    const fence = /^\s*(```|~~~)\s*([\w+-]*)/.exec(line);
    if (fence) {
      const body: string[] = [];
      index++;
      while (index < lines.length && !lines[index].trim().startsWith(fence[1])) {
        body.push(lines[index++]);
      }
      index++;
      html.push(`<pre><code>${escapeHtml(body.join("\n"))}</code></pre>`);
      continue;
    }
    if (!line.trim()) {
      index++;
      continue;
    }
    const heading = /^(#{1,6})\s+(.*)$/.exec(line);
    if (heading) {
      html.push(`<h${heading[1].length}>${inline(heading[2])}</h${heading[1].length}>`);
      index++;
      continue;
    }
    if (/^\s*(?:---+|\*\*\*+)\s*$/.test(line)) {
      html.push("<hr>");
      index++;
      continue;
    }
    if (line.includes("|") && index + 1 < lines.length && isTableSep(lines[index + 1])) {
      const head = cells(line);
      index += 2;
      const rows: string[][] = [];
      while (index < lines.length && lines[index].includes("|") && lines[index].trim()) {
        rows.push(cells(lines[index++]));
      }
      html.push(
        `<table><thead><tr>${head.map((cell) => `<th>${cell}</th>`).join("")}</tr></thead><tbody>` +
          `${rows.map((row) => `<tr>${row.map((cell) => `<td>${cell}</td>`).join("")}</tr>`).join("")}</tbody></table>`,
      );
      continue;
    }
    if (/^\s*>/.test(line)) {
      const body: string[] = [];
      while (index < lines.length && /^\s*>/.test(lines[index])) {
        body.push(lines[index++].replace(/^\s*>\s?/, ""));
      }
      html.push(`<blockquote>${markdownToHtml(body.join("\n"))}</blockquote>`);
      continue;
    }
    const listItem = /^\s*(?:([-*+])|(\d+)[.)])\s+(.*)$/;
    if (listItem.test(line)) {
      const ordered = Boolean(listItem.exec(line)?.[2]);
      const items: string[] = [];
      while (index < lines.length && listItem.test(lines[index])) {
        let text = listItem.exec(lines[index++])?.[3] ?? "";
        while (
          index < lines.length &&
          /^\s{2,}\S/.test(lines[index]) &&
          !listItem.test(lines[index])
        ) {
          text += `\n${lines[index++].trim()}`;
        }
        items.push(`<li>${inline(text).replace(/\n/g, "<br>")}</li>`);
      }
      html.push(ordered ? `<ol>${items.join("")}</ol>` : `<ul>${items.join("")}</ul>`);
      continue;
    }
    const body: string[] = [];
    while (
      index < lines.length &&
      lines[index].trim() &&
      !/^(#{1,6}\s|\s*```|\s*>|\s*(?:[-*+]|\d+[.)])\s)/.test(lines[index])
    ) {
      body.push(lines[index++]);
    }
    html.push(`<p>${body.map(inline).join("<br>")}</p>`);
  }
  return html.join("\n");
}

export const EXPORT_CSS = `
    *{box-sizing:border-box}html,body{margin:0;background:#fffafc;color:#2b2430}
    body{font:15px/1.7 -apple-system,BlinkMacSystemFont,"PingFang SC","Microsoft YaHei","Segoe UI",sans-serif;padding:40px 48px 56px}
    .sheet{max-width:804px;margin:0 auto}
    h1.title{font-size:24px;margin:0 0 4px;color:#3a2340}
    .meta{color:#8d7a92;font-size:12.5px;margin:0 0 24px;padding-bottom:16px;border-bottom:1px solid #f1dbe7}
    .turn{margin:0 0 20px;break-inside:avoid-page}
    .who{font-size:12px;font-weight:600;letter-spacing:.04em;margin-bottom:6px;color:#b0457d}
    .turn.user .who{color:#6f6577}
    .turn.user .body{background:#f6eef3;border-radius:14px;padding:10px 14px}
    .body p{margin:0 0 10px}.body p:last-child{margin-bottom:0}
    .body img{max-width:100%;border-radius:10px;margin:6px 0}
    .tools{color:#9a8aa0;font-size:12.5px;margin:6px 0}
    pre{background:#2a2230;color:#f7eef4;padding:12px 14px;border-radius:10px;overflow:auto;font:12.5px/1.55 ui-monospace,Menlo,Consolas,monospace;white-space:pre-wrap;word-break:break-word}
    code{font-family:ui-monospace,Menlo,Consolas,monospace;font-size:.92em;background:#f3e6ee;border-radius:4px;padding:1px 4px}
    pre code{background:none;padding:0}
    blockquote{margin:8px 0;padding:2px 12px;border-left:3px solid #f0bcd6;color:#6c5f72}
    table{border-collapse:collapse;margin:8px 0;font-size:13.5px}th,td{border:1px solid #ecd6e2;padding:5px 9px;text-align:left}th{background:#fbeef5}
    a{color:#b0457d}
    .foot{margin-top:28px;color:#b9a8bf;font-size:11.5px;text-align:center}
    @page{size:A4;margin:14mm}`;

/** Backend Markdown → export page: one block per turn so print breaks fall between turns. */
export function exportHtml(markdown: unknown, title: unknown): string {
  const parts = String(markdown).split(/\n---\n/);
  const head = parts.shift() || "";
  const meta = /导出时间：[^\n]*/.exec(head)?.[0] || "";
  const body = parts.join("\n---\n");
  const turns = body.split(/^\*\*(你|碧琪)\*\*\s*$/m);
  const blocks: string[] = [];
  for (let index = 1; index < turns.length; index += 2) {
    const who = turns[index];
    const text = turns[index + 1] || "";
    const rendered = markdownToHtml(text).replace(
      /<p>（运行了 (\d+) 个命令）<\/p>/g,
      '<div class="tools">（运行了 $1 个命令）</div>',
    );
    blocks.push(
      `<section class="turn ${who === "你" ? "user" : "assistant"}"><div class="who">${who}</div><div class="body">${rendered}</div></section>`,
    );
  }
  return (
    `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>${escapeHtml(title)}</title><style>${EXPORT_CSS}</style></head>` +
    `<body><div class="sheet"><h1 class="title">${escapeHtml(title)}</h1><p class="meta">${escapeHtml(meta)}</p>${blocks.join("\n")}<p class="foot">碧琪 · 导出</p></div></body></html>`
  );
}

export interface SessionExport {
  sessionTitle(key: string): string;
  runExport(key: string, format: ExportFormat, title: string): Promise<NativeResult | undefined>;
  openExport(key?: string, title?: string): void;
}

export function createSessionExport(kit: SessionToolsKit): SessionExport {
  const { doc, win } = kit;
  const sleep = (ms: number) =>
    new Promise<void>((resolve) => {
      win.setTimeout(resolve, ms);
    });

  const sessionTitle = (key: string): string => {
    const row = [...doc.querySelectorAll<HTMLElement>(".session-row-host")].find(
      (node) => node.dataset.sessionKey === key,
    );
    return (
      row?.querySelector(".sidebar-recent-session__name")?.textContent?.trim() ||
      (isTemp(key) ? "临时会话" : "碧琪会话")
    );
  };

  const measureHeight = async (html: string, width = 900): Promise<number> => {
    const frame = kit.el("iframe", "pinkie-export-measure");
    frame.setAttribute("sandbox", "allow-same-origin");
    frame.style.cssText = `position:fixed;left:-10000px;top:0;width:${width}px;height:400px;border:0;visibility:hidden`;
    doc.body.append(frame);
    try {
      frame.srcdoc = html;
      await new Promise<void>((resolve) => {
        frame.addEventListener("load", () => resolve(), { once: true });
        win.setTimeout(resolve, 3000);
      });
      await sleep(200);
      return Math.ceil(frame.contentDocument?.documentElement?.scrollHeight || 1200);
    } catch {
      return 1200;
    } finally {
      frame.remove();
    }
  };

  const runExport: SessionExport["runExport"] = async (key, format, title) => {
    const native = kit.at<NativeBridge>(NATIVE_KEY);
    const send = native?.pinkieNative;
    if (!native?.hasNative?.() || typeof send !== "function") {
      throw new Error("导出要在碧琪 App 里用");
    }
    const fileName = `${safeName(title)}-${stamp()}`;
    if (format === "md") {
      const result = (await kit.rpcOk("pinkie.session.export", { key, format: "md" }, 60_000)) as {
        markdown?: string;
        assets?: unknown[];
        assetDir?: string;
      };
      return send.call(native, {
        type: "exportMarkdown",
        markdown: result.markdown,
        assets: result.assets || [],
        assetDir: result.assetDir || "__assets__",
        fileName: `${fileName}.md`,
      });
    }
    const result = (await kit.rpcOk(
      "pinkie.session.export",
      { key, format: "md", inlineImages: true },
      60_000,
    )) as { markdown?: string; title?: string };
    const html = exportHtml(result.markdown, result.title || title);
    const height = await measureHeight(html);
    return send.call(
      native,
      {
        type: format === "pdf" ? "exportPDF" : "exportImage",
        html,
        fileName: fileName + (format === "pdf" ? ".pdf" : ".png"),
        width: 900,
        height,
      },
      180_000,
    );
  };

  const OPTIONS: ReadonlyArray<readonly [ExportFormat, string, string]> = [
    ["md", "Markdown", "纯文本，图片放在旁边的「附件」文件夹"],
    ["pdf", "PDF", "A4 分页，适合打印和发给别人"],
    ["png", "长图", "一张竖长图片，适合手机上看"],
  ];

  const openExport: SessionExport["openExport"] = (
    key = kit.currentKey(),
    title = sessionTitle(key),
  ) => {
    if (!key) {
      kit.toast("先打开一段会话");
      return;
    }
    kit.modal(
      "导出会话",
      (box, close) => {
        box.append(
          kit.el(
            "p",
            "laolao-modal__body",
            `「${clip(title, 30)}」导出到本地文件。只包含你和碧琪的正文，工具调用压成一行，思考过程不导出。`,
          ),
        );
        const choices = kit.el("div", "pinkie-export-choices");
        const status = kit.el("p", "pinkie-export-status");
        status.setAttribute("role", "status");
        const setDisabled = (on: boolean) => {
          for (const node of choices.querySelectorAll("button")) {
            node.disabled = on;
          }
        };
        for (const [format, label, hint] of OPTIONS) {
          const choice = kit.button(
            `导出为 ${label}`,
            "pinkie-export-choice",
            async () => {
              setDisabled(true);
              status.textContent = "正在导出…";
              try {
                const result = await runExport(key, format, title);
                if (result?.cancelled) {
                  status.textContent = "";
                  setDisabled(false);
                  return;
                }
                if (result?.ok === false) {
                  throw new Error(result.error || "导出失败");
                }
                close();
                kit.toast(`已导出：${result?.path ? result.path.split(/[\\/]/).pop() : label}`);
                kit
                  .fn<(entry: unknown) => void>(kit.at(EXPORT_LOG_KEY), "push")
                  ?.call(kit.at(EXPORT_LOG_KEY), { format, result });
              } catch (error) {
                status.textContent = (error as Error)?.message || "导出失败";
                setDisabled(false);
              }
            },
            "",
          );
          choice.dataset.format = format;
          choice.append(kit.el("strong", "", label), kit.el("span", "", hint));
          choices.append(choice);
        }
        const actions = kit.el("div", "laolao-modal__buttons");
        actions.append(kit.button("取消", "laolao-modal__btn", close));
        box.append(choices, status, actions);
      },
      { className: "pinkie-export-modal" },
    );
  };

  return { sessionTitle, runExport, openExport };
}
