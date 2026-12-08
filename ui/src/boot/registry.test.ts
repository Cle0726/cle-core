import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it, vi } from "vitest";
import { resolveInstall, runBootModules } from "./registry.ts";

const here = path.dirname(fileURLToPath(import.meta.url));

describe("boot registry", () => {
  it("runs install() in filename order regardless of insertion order", () => {
    const calls: string[] = [];
    const mk = (id: string) => ({ install: () => calls.push(id) });
    const ran = runBootModules({
      "./030-c.ts": mk("c"),
      "./010-a.ts": mk("a"),
      "./020-b.ts": mk("b"),
    });
    expect(calls).toEqual(["a", "b", "c"]);
    expect(ran).toEqual(["./010-a.ts", "./020-b.ts", "./030-c.ts"]);
  });

  it("accepts a default-exported install and skips modules without one", () => {
    const def = vi.fn();
    const named = vi.fn();
    const ran = runBootModules({
      "./010-a.ts": { default: def },
      "./020-b.ts": { install: named },
      "./030-none.ts": {},
    });
    expect(def).toHaveBeenCalledTimes(1);
    expect(named).toHaveBeenCalledTimes(1);
    expect(ran).toEqual(["./010-a.ts", "./020-b.ts"]);
    expect(resolveInstall({})).toBeNull();
  });

  it("every real boot file exports install() and numeric prefixes are unique", async () => {
    const files = readdirSync(here)
      .filter((f) => /^\d+-.+\.ts$/.test(f) && !f.endsWith(".test.ts"))
      .toSorted();
    expect(files.length).toBeGreaterThanOrEqual(18);
    const prefixes = files.map((f) => f.split("-")[0]);
    expect(new Set(prefixes).size).toBe(prefixes.length);
    expect(new Set(prefixes.map((p) => p.length)).size).toBe(1);
    for (const f of files) {
      const mod = (await import(`./${f}`)) as { install?: unknown };
      expect(typeof mod.install, f).toBe("function");
    }
  });

  it("keeps the exact legacy main.ts install order", () => {
    const files = readdirSync(here)
      .filter((f) => /^\d+-.+\.ts$/.test(f) && !f.endsWith(".test.ts"))
      .toSorted();
    expect(files).toEqual([
      "010-night-mode.ts",
      "020-engines-sync.ts",
      "030-dom-watch.ts",
      "040-format.ts",
      "050-tuning.ts",
      "060-page-warmup.ts",
      "070-motion.ts",
      "080-crew.ts",
      "090-compaction-glyph.ts",
      "100-model-name-util.ts",
      "110-icons.ts",
      "120-platform-surface.ts",
      "130-selection-actions.ts",
      "140-image-viewer.ts",
      "150-first-person.ts",
      "160-composer-bang.ts",
      "170-session-list.ts",
      "180-metre-library.ts",
    ]);
  });

  it("main.ts has no hand-written install calls and styles.css has no boot imports", () => {
    const main = readFileSync(path.resolve(here, "../main.ts"), "utf8");
    expect(main).not.toMatch(/\binstall(?!BootModules)[A-Z]\w*\(/u);
    const css = readFileSync(path.resolve(here, "../styles.css"), "utf8");
    expect(css).not.toContain("styles/boot/");
    expect(css).not.toContain("crew.css");
    expect(css).not.toContain("metre-library.css");
  });

  it("the production boot glob excludes digit-prefixed test files", () => {
    const src = readFileSync(path.resolve(here, "registry.ts"), "utf8");
    const call = src.match(/import\.meta\.glob<BootModule>\(\s*(\[.*?\])\s*[,)]/su);
    expect(call?.[1]).toBeDefined();
    const patterns = JSON.parse(call![1]) as string[];
    expect(patterns).toContain("./[0-9]*.ts");
    expect(patterns).toContain("!./*.test.ts");
  });

  it("boot stylesheets sort stably by filename", () => {
    const css = readdirSync(path.resolve(here, "../styles/boot")).filter((f) => f.endsWith(".css"));
    expect(css.toSorted()).toEqual(["010-crew.css", "020-metre-library.css"]);
  });
});
