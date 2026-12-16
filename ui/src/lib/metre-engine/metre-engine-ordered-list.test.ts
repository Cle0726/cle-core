import { describe, expect, it } from "vitest";
import { md } from "./metre-engine-text.ts";

describe("Metre markdown ordered list starts", () => {
  it("takes the first marker of each run and leaves subsequent numbering to the browser", () => {
    expect(md("  007. A\r\n1) B\r\n999. C\r\n\r\n0) D")).toBe(
      '<ol start="7"><li>A</li><li>B</li><li>C</li></ol><ol start="0"><li>D</li></ol>',
    );
  });

  it("restarts after a bullet, paragraph, heading or fence without numbering code", () => {
    const text = [
      "2. a",
      "* b",
      "3) c",
      "d",
      "4. e",
      "# f",
      "5) g",
      "```txt",
      "77. <h>",
      "```",
      "6. i",
    ];
    expect(md(text.join("\n"))).toBe(
      '<ol start="2"><li>a</li></ol><ul><li>b</li></ul>' +
        '<ol start="3"><li>c</li></ol><p>d</p>' +
        '<ol start="4"><li>e</li></ol><h3>f</h3>' +
        '<ol start="5"><li>g</li></ol><pre class="pk-eng-code"><code>77. &lt;h&gt;</code></pre>' +
        '<ol start="6"><li>i</li></ol>',
    );
  });

  it("preserves default lists, empty items, inline formatting and escaping", () => {
    expect(md("1. **a**\n2. \n3) `b`\n+ <x>\n0001) c")).toBe(
      "<ol><li><strong>a</strong></li><li></li><li><code>b</code></li></ol>" +
        "<ul><li>&lt;x&gt;</li></ul><ol><li>c</li></ol>",
    );
    expect(md("")).toBe("");
    expect(md("8.\n9)no space\n-3. x")).toBe("<p>8.<br>9)no space<br>-3. x</p>");
  });

  it("normalizes up to nine decimal digits and never puts oversized prefixes in attributes", () => {
    expect(md("000000042) <x>")).toBe('<ol start="42"><li>&lt;x&gt;</li></ol>');
    for (const prefix of ["0000000002", "1000000000", "9".repeat(400)]) {
      expect(md(prefix + ". item\n8. next")).toBe("<ol><li>item</li><li>next</li></ol>");
    }
  });

  it("reserves marker space only for a list reaching five or more displayed digits", () => {
    expect(md("9999. a")).toBe('<ol start="9999"><li>a</li></ol>');
    expect(md("9999. a\n1) b")).toBe(
      '<ol start="9999" style="padding-inline-start: 6ch"><li>a</li><li>b</li></ol>',
    );
    expect(md("999999999) a\n2. b")).toBe(
      '<ol start="999999999" style="padding-inline-start: 11ch"><li>a</li><li>b</li></ol>',
    );
  });
});
