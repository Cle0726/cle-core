import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const here = path.dirname(fileURLToPath(import.meta.url));
const uiSrc = path.resolve(here, "../..");
const read = (rel: string) => readFileSync(path.join(uiSrc, rel), "utf8");

describe("high-refresh CPU pacing invariants", () => {
  it("steps pinkie-ic-breathe with steps(16) instead of continuous ease-in-out", () => {
    const css = read("styles/boot/824-pinkie-icons.css");
    expect(css).toMatch(/pinkie-ic-breathe\s+2\.6s\s+steps\(16\)\s+infinite/);
    expect(css).toMatch(/pinkie-ic-breathe\s+3\.2s\s+steps\(16\)\s+0\.5s\s+infinite/);
    expect(css).not.toMatch(/pinkie-ic-breathe[^;]*ease-in-out/);
  });

  it("steps cle-picker-night-letterflow with steps(96) instead of linear", () => {
    const css = read("pages/chat/components/chat-model-controls-artwork.css");
    expect(css).toMatch(
      /cle-picker-night-letterflow\s+var\(--pinkie-night-text-speed\)\s+steps\(96\)\s+infinite/,
    );
    expect(css).not.toMatch(/cle-picker-night-letterflow[^;]*\blinear\b/);
  });

  it("keeps ambient canvas at 12 fps via setTimeout waking a single rAF", () => {
    const src = read("lib/companion/companion-controller.ts");
    expect(src).toMatch(
      /Math\.max\(1,\s*Math\.min\(12,\s*tuned\("effects\.ambientFps",\s*12\)\)\)/,
    );
    expect(src).toMatch(
      /timer = win\.setTimeout\([\s\S]*?raf = win\.requestAnimationFrame\(draw\)/,
    );
  });
});
