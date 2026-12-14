/* @vitest-environment jsdom */
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { TextDecoder } from "node:util";
import { describe, expect, it } from "vitest";

// K8-3 §3.1: the first paint must not rely on a runtime language patch.
// Parse the actual HTML as an inert document; never import or run main.ts.
const entry = join(dirname(fileURLToPath(import.meta.url)), "../../index.html");
const html = new TextDecoder("utf-8", { fatal: true }).decode(readFileSync(entry));
const page = new DOMParser().parseFromString(html, "text/html");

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
  });
});
