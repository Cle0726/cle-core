import hljs from "highlight.js/lib/core";
import bash from "highlight.js/lib/languages/bash";
import cpp from "highlight.js/lib/languages/cpp";
import css from "highlight.js/lib/languages/css";
import diff from "highlight.js/lib/languages/diff";
import go from "highlight.js/lib/languages/go";
import java from "highlight.js/lib/languages/java";
import javascript from "highlight.js/lib/languages/javascript";
import json from "highlight.js/lib/languages/json";
import python from "highlight.js/lib/languages/python";
import rust from "highlight.js/lib/languages/rust";
import sql from "highlight.js/lib/languages/sql";
import typescript from "highlight.js/lib/languages/typescript";
import xml from "highlight.js/lib/languages/xml";
import yaml from "highlight.js/lib/languages/yaml";

const grammars = {
  cpp,
  bash,
  css,
  diff,
  go,
  java,
  javascript,
  json,
  python,
  rust,
  sql,
  typescript,
  xml,
  yaml,
};
for (const [name, fn] of Object.entries(grammars)) {
  hljs.registerLanguage(name, fn);
}
const names: Record<string, string> = {
  c: "cpp",
  h: "cpp",
  hpp: "cpp",
  sh: "bash",
  js: "javascript",
  jsx: "javascript",
  ts: "typescript",
  tsx: "typescript",
  py: "python",
  rs: "rust",
  yml: "yaml",
  patch: "diff",
};
self.addEventListener("message", ({ data }: { data: { code: string; ext: string } }) => {
  const language = names[data.ext] ?? data.ext;
  // Return plain token runs. No document markup crosses the worker boundary.
  const runs: Array<[string, string]> = [];
  if (hljs.getLanguage(language)) {
    const html = hljs.highlight(data.code, { language, ignoreIllegals: true }).value;
    const stack: string[] = [];
    for (const match of html.matchAll(/<span class="([\w -]+)">|<\/span>|([^<]+)/g)) {
      if (match[1]) {
        stack.push(match[1]);
      } else if (match[2]) {
        runs.push([
          stack.at(-1) ?? "",
          match[2].replace(
            /&(lt|gt|quot|#x27|amp);/g,
            (_, entity: string) =>
              (({ lt: "<", gt: ">", quot: '"', "#x27": "'", amp: "&" }) as Record<string, string>)[
                entity
              ],
          ),
        ]);
      } else {
        stack.pop();
      }
      if (runs.length > 12000) {
        runs.length = 0;
        break;
      }
    }
  }
  // oxlint-disable-next-line unicorn/require-post-message-target-origin -- Worker，没有 targetOrigin
  self.postMessage(runs);
});
