/* @vitest-environment jsdom */
import { Buffer } from "node:buffer";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { TextDecoder } from "node:util";
import { describe, expect, it } from "vitest";

// K8-3 §3.1: the first paint must not rely on a runtime language patch.
// Parse the actual HTML as an inert document; never import or run main.ts.
const entry = join(dirname(fileURLToPath(import.meta.url)), "../../index.html");
const source = readFileSync(entry);
const html = new TextDecoder("utf-8", { fatal: true }).decode(source);
const page = new DOMParser().parseFromString(html, "text/html");

// HTML §4.2.5.4: the entire declaration, not just its opening, must fit.
// Slice raw bytes (including any BOM), tolerating a split character after the tag.
function hasEarlyCharset(bytes: Uint8Array): boolean {
  const prefix = new TextDecoder().decode(bytes.subarray(0, 1024), { stream: true });
  const early = new DOMParser().parseFromString(prefix, "text/html");
  return early.head.querySelector("meta[charset]") !== null;
}

describe("Metre's static document locale", () => {
  it("declares Simplified Chinese on the root element before bootstrap", () => {
    expect(page.documentElement.lang.toLowerCase()).toBe("zh-cn");
  });

  it("keeps the same language on the body and application host", () => {
    expect(page.body.matches(":lang(zh-CN)")).toBe(true);
    expect(page.body.querySelector("metre-app")?.matches(":lang(zh-CN)")).toBe(true);
  });

  it("declares UTF-8 in the source rather than relying on the parser's default", () => {
    const charsets = Array.from(page.head.querySelectorAll("meta[charset]"), (meta) =>
      meta.getAttribute("charset")?.toLowerCase(),
    );
    expect(charsets).toEqual(["utf-8"]);
    expect(hasEarlyCharset(source), "The complete meta charset must fit in 1024 bytes").toBe(true);
  });

  it("counts UTF-8 bytes up to and including the closing bracket", () => {
    const markup = '<!--中文--><meta charset="utf-8">';
    const edge = " ".repeat(1024 - Buffer.byteLength(markup)) + markup;
    expect(hasEarlyCharset(Buffer.from(edge))).toBe(true);
    expect(hasEarlyCharset(Buffer.from(" " + edge))).toBe(false);
  });
});
