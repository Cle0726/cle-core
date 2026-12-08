// @vitest-environment node
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { build, type Rollup } from "vite";
import { describe, expect, it } from "vitest";
import controlUiViteConfig from "../../vite.config.ts";

const uiDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const stylesEntry = path.join(uiDir, "src/styles.css");

// Innermost `{ ... }` blocks of the built CSS (declaration lists; @media wrappers fall away).
function declarationBlocks(css: string): string[] {
  return [...css.matchAll(/\{([^{}]*)\}/g)].map((match) => match[1]);
}

function hasDeclaration(block: string, property: string): boolean {
  return new RegExp(`(?:^|;)\\s*${property}\\s*:`).test(block);
}

async function buildStylesCss(): Promise<string> {
  const config = controlUiViteConfig();
  const output = await build({
    configFile: false,
    root: uiDir,
    base: "./",
    logLevel: "silent",
    publicDir: false,
    resolve: config.resolve,
    build: {
      write: false,
      sourcemap: false,
      emptyOutDir: false,
      cssMinify: config.build?.cssMinify,
      rollupOptions: { input: stylesEntry },
    },
  });
  const outputs = (Array.isArray(output) ? output : [output]) as Rollup.RollupOutput[];
  const css = outputs
    .flatMap((result) => result.output)
    .filter((chunk): chunk is Rollup.OutputAsset => chunk.type === "asset")
    .filter((asset) => asset.fileName.endsWith(".css"))
    .map((asset) => String(asset.source))
    .join("\n");
  if (!css) {
    throw new Error("vite build produced no CSS for ui/src/styles.css");
  }
  return css;
}

describe("Control UI CSS minification", () => {
  it("keeps the unprefixed backdrop-filter next to every -webkit-backdrop-filter in the build", async () => {
    // The source must really contain the order that Lightning CSS collapses
    // (unprefixed first, -webkit- second), or this test proves nothing.
    const sources = fs
      .readdirSync(path.join(uiDir, "src"), { recursive: true, encoding: "utf8" })
      .filter((file) => file.endsWith(".css"))
      .map((file) => fs.readFileSync(path.join(uiDir, "src", file), "utf8"));
    const unprefixedFirst = sources.flatMap((css) =>
      declarationBlocks(css).filter((block) =>
        /(?:^|[;\s])backdrop-filter\s*:[^;]*;\s*-webkit-backdrop-filter\s*:/.test(block),
      ),
    );
    expect(unprefixedFirst.length).toBeGreaterThan(0);

    const built = await buildStylesCss();
    const prefixed = declarationBlocks(built).filter((block) =>
      hasDeclaration(block, "-webkit-backdrop-filter"),
    );
    expect(prefixed.length).toBeGreaterThan(0);
    const missing = prefixed.filter((block) => !hasDeclaration(block, "backdrop-filter"));
    expect(missing).toEqual([]);
  });
});
