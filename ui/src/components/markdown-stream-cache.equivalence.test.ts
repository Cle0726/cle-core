/* @vitest-environment jsdom */
// Streaming a reply chunk by chunk must show the same blocks as rendering the
// same text from scratch. The incremental block cache is only an optimisation.
import { describe, expect, it } from "vitest";
import { clearStreamingMarkdownCache } from "./markdown-stream-cache.ts";
import { toStreamingMarkdownParts } from "./markdown.ts";

// Whitespace between top-level blocks is not visible, so only compare the blocks.
function normalize(parts: string[]): string {
  const box = document.createElement("div");
  box.innerHTML = parts.join("");
  return [...box.childNodes]
    .map((node) =>
      node instanceof Element
        ? node.outerHTML
        : (node.textContent ?? "").replace(/\s+/g, " ").trim(),
    )
    .filter(Boolean)
    .join("\n");
}

// A render with no cached prefix to build on.
function fromScratch(text: string): string {
  clearStreamingMarkdownCache();
  return normalize(toStreamingMarkdownParts(text));
}

function prefixes(doc: string, step: number): string[] {
  const cuts = new Set<number>();
  for (let i = step; i < doc.length; i += step) {
    cuts.add(i);
  }
  for (let i = 0; i < doc.length; i += 1) {
    if (doc[i] === "\n") {
      cuts.add(i + 1);
    }
  }
  cuts.add(doc.length);
  return [...cuts].toSorted((a, b) => a - b).map((end) => doc.slice(0, end));
}

type Mismatch = { doc: string; at: number; incremental: string; scratch: string };

function firstMismatch(doc: string, step: number): Mismatch | null {
  const steps = prefixes(doc, step);
  clearStreamingMarkdownCache();
  const incremental = steps.map((text) => normalize(toStreamingMarkdownParts(text)));
  for (let i = 0; i < steps.length; i += 1) {
    const scratch = fromScratch(steps[i]);
    if (scratch !== incremental[i]) {
      return { doc, at: steps[i].length, incremental: incremental[i], scratch };
    }
  }
  return null;
}

const CASES: Record<string, string> = {
  paragraphs: "第一段。\n\n第二段。\n\n第三段。\n\n",
  boldLead: "先说结论。\n\n**原因：**一。\n\n**做法：**二。\n\n收尾。\n\n",
  tightList: "清单：\n\n- 甲\n- 乙\n- 丙\n\n清单之后。\n\n再一段。\n\n",
  looseList: "- 甲\n\n- 乙\n\n- 丙\n\n之后。\n\n",
  listContinuation: "1. 甲\n\n   甲的说明。\n\n2. 乙\n\n之后。\n\n",
  listNotFromOne: "说明。\n\n3. 丙\n4. 丁\n\n之后。\n\n",
  listInterrupt: "说明。\n- 甲\n\n  续。\n\n之后。\n\n",
  fenceBlank: "看代码。\n\n```js\nconst a = 1;\n\nconst b = 2;\n```\n\n之后。\n\n",
  fenceNoBlank: "看代码。\n\n```js\nconst a = 1;\n```\n紧接着的话。\n\n之后。\n\n",
  fenceInList: "- 甲\n\n  ```sh\n  ls\n  ```\n\n  续。\n\n- 乙\n\n之后。\n\n",
  tildeFence: "前。\n\n~~~\n```\n\n```\n~~~\n\n后。\n\n",
  indentedFour: "前。\n\n    code a\n\n    code b\n\n后。\n\n",
  indentedTab: "前。\n\n\tcode a\n\n后。\n\n",
  fullWidthIndent: "第一段。\n\n\u3000\u3000第二段缩进。\n\n第三段。\n\n",
  nbspIndent: "第一段。\n\n\u00a0\u00a0第二段缩进。\n\n第三段。\n\n",
  dollarMath: "前。\n\n$$\na = b\n\nc = d\n$$\n\n后。\n\n",
  bracketMath: "前。\n\n\\[\na = b\n\nc = d\n\\]\n\n后。\n\n",
  inlineDollars: "价格是 $$ 两个符号。\n\n后一段。\n\n",
  quote: "> 引用一\n懒续行\n\n> 引用二\n\n后。\n\n",
  table: "表：\n\n| a | b |\n| - | - |\n| 1 | 2 |\n\n后。\n\n",
  tableNoPipe: "表：\n\na | b\n--|--\n1 | 2\n\n后。\n\n",
  setext: "标题\n===\n\n正文。\n\n---\n\n后。\n\n",
  reference: "见 [这里][1]。\n\n中间。\n\n[1]: https://example.com\n\n后。\n\n",
  referenceIndented: "见 [这里][x]。\n\n  [x]: https://example.com\n\n后。\n\n",
  htmlComment: "前。\n\n<!--\n甲\n\n乙\n-->\n\n后。\n\n",
  htmlPre: "前。\n\n<pre>\n甲\n\n乙\n</pre>\n\n后。\n\n",
  taskList: "- [x] 完成\n- [ ] 未完\n\n后。\n\n",
  json: '结果：\n\n```json\n{"a": 1}\n```\n\n后。\n\n',
  autoLang: "结果：\n\n```\nfunction f() { return 1; }\n```\n\n后。\n\n",
  headings: "## 一\n\n内容。\n\n## 二\n\n内容。\n\n",
};

describe("streaming markdown matches a from-scratch render", () => {
  for (const [name, doc] of Object.entries(CASES)) {
    it(name, () => {
      expect(firstMismatch(doc, 3)).toBeNull();
    });
  }

  it("random mixes of blocks", () => {
    const pool = [
      "一段话。",
      "**加粗开头**的一段。",
      "*斜体开头*的一段。",
      "- 项\n- 项",
      "1. 一\n2. 二",
      "3) 三",
      "  缩进两格的话",
      "    缩进四格",
      "> 引用",
      "```\ncode\n\nmore\n```",
      "```ts\nlet a = 1;\n```",
      "## 标题",
      "---",
      "===",
      "| a |\n| - |\n| 1 |",
      "$$\nx\n$$",
      "\\[\ny\n\\]",
      "末尾两个空格  ",
      "2026. 年的事",
      "+ 加号项",
      "<br>",
      "[链接]: https://example.com",
    ];
    let seed = 7;
    const rand = (n: number) => {
      seed = (seed * 48271) % 2147483647;
      return seed % n;
    };
    const found = new Map<string, Mismatch>();
    for (let round = 0; round < 300; round += 1) {
      let doc = "";
      const length = 3 + rand(5);
      for (let i = 0; i < length; i += 1) {
        doc += pool[rand(pool.length)] + ["\n", "\n\n", "\n\n", "\n\n\n"][rand(4)];
      }
      const miss = firstMismatch(doc, 11);
      if (miss && found.size < 8) {
        found.set(JSON.stringify(doc.slice(0, miss.at)).slice(0, 400), miss);
      }
    }
    for (const [doc, miss] of found) {
      console.log(
        `MISMATCH ${doc}\n  incremental=${JSON.stringify(miss.incremental).slice(0, 500)}\n  scratch=${JSON.stringify(miss.scratch).slice(0, 500)}`,
      );
    }
    expect(found.size).toBe(0);
  }, 30_000);
});
