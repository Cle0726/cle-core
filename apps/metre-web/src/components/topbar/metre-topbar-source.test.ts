// Content-scanning contract over the raw metre-topbar.ts source -- mirrors
// src/styles/app-surface.test.ts's approach: no DOM, no rendering, so this
// runs outside jsdom (unlike topbar.test.ts, which mounts the component and
// therefore cannot resolve its own file URL under jsdom).

import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const herePath = dirname(fileURLToPath(import.meta.url));
const source = readFileSync(join(herePath, "metre-topbar.ts"), "utf8");

describe("metre-topbar source guardrails", () => {
  it("never uses !important", () => {
    expect(source).not.toMatch(/!important/);
  });

  it("carries no third-party brand word", () => {
    expect(source).not.toMatch(/碧琪|碧琪模型|OpenClaw|T3|Claw/);
  });

  it("never touches window. or document. globals directly", () => {
    expect(source).not.toMatch(/\bwindow\.|\bdocument\./);
  });
});
