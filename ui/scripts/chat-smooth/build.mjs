import fs from "node:fs";
import path from "node:path";
import { build } from "vite";
import config from "../../vite.config.ts";

// 仅为回放构建临时页面。生产代码和已安装程序不会加载这些探针。
const dir = path.resolve(process.argv[2]);
const options = config();
options.plugins = options.plugins.filter((p) => p.name !== "control-ui-service-worker-build-id");
if (process.argv[3]) {
  const alias = (file) => path.resolve(process.argv[3], file).replaceAll("\\", "/");
  options.resolve.alias.unshift(
    { find: "katex/contrib/mhchem", replacement: alias("dist/contrib/mhchem.mjs") },
    { find: /^katex$/, replacement: alias("dist/katex.mjs") },
    { find: "katex", replacement: alias(".") },
  );
}
const probes = [
  [
    "components/markdown.ts",
    "const stableHtml = toSanitizedMarkdownHtml(stableMarkdown, options);",
    "if(window.measuring&&window.variant==='plain')return {stableHtml:'',tailHtml:toEscapedPlainTextHtml(input)};",
  ],
  [
    "components/markdown.ts",
    "rendered = md.render(appendMarkdownTruncationNotice(truncated), renderOptions);",
    "if(window.measuring){window.m.parse++;window.m.chars+=truncated.text.length;}",
  ],
  [
    "components/markdown.ts",
    "const highlighted = highlightCode(text, lang);",
    "if(window.measuring){window.m.highlight++;if(window.variant==='highlight')return '<pre><code>'+escapeHtml(text)+'</code></pre>';}",
  ],
  [
    "lib/rich-math/render-markdown-math.ts",
    'const tex = node.getAttribute("data-pk-tex")',
    "if(window.measuring){window.m.math++;if(window.variant==='math')return;}",
  ],
  [
    "pages/chat/scroll.ts",
    "if (host.chatScrollFrame) {",
    "if(window.measuring){window.m.scroll++;if(window.variant==='scroll')return;}",
  ],
  [
    "pages/chat/chat-viewport.ts",
    "if (!snapshot) {",
    "if(window.measuring&&window.variant==='scroll')return false;",
  ],
  ["pages/chat/chat-pane.ts", "override render() {", "if(window.measuring)window.m.pane++;", true],
  [
    "pages/chat/components/chat-thread.ts",
    "export function renderChatThread(input: ChatThreadProps) {",
    "if(window.measuring)window.m.thread++;",
    true,
  ],
  [
    "pages/chat/components/chat-thread.ts",
    "const row = renderTimelineGroup(",
    "if(window.measuring)window.m.history++;",
  ],
];
if (process.argv.includes("--probe")) {
  options.plugins.push({
    name: "smooth-probe",
    enforce: "pre",
    transform(code, id) {
      for (const [file, match, add, after] of probes) {
        if (!id.endsWith("/src/" + file)) continue;
        if (!code.includes(match)) throw Error("探针位置变化 " + file + " " + match);
        code = code.replace(match, after ? match + add : add + match);
      }
      return code;
    },
  });
}
options.build.sourcemap = false;
options.build.outDir = path.join(dir, "site");
options.build.emptyOutDir = false;
await build({
  ...options,
  configFile: false,
  root: path.resolve(import.meta.dirname, "../.."),
  logLevel: "error",
});
if (!fs.existsSync(path.join(dir, "site/index.html"))) throw Error("缺少回放入口");
