import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
// The standalone Mac material-preview WebView inlines this script, without the
// Control UI loader. Bundle the same native renderer and its local parser and
// sanitizer; KaTeX remains the optional global supplied by the Swift host.
import { build } from "esbuild";

const repoRoot = fileURLToPath(new URL("../", import.meta.url));
const defaultOutput = path.join(repoRoot, "dist/control-ui/markdown-preview.iife.js");

export async function buildMarkdownPreviewIife(outputPath = defaultOutput) {
  const output = path.resolve(outputPath);
  const bundle = await build({
    absWorkingDir: repoRoot,
    stdin: {
      contents:
        'import { startMarkdownPreview } from "./markdown-preview-boot.ts"; startMarkdownPreview(window);',
      resolveDir: path.join(repoRoot, "ui/src/lib/markdown-preview"),
      sourcefile: "markdown-preview-iife.ts",
      loader: "ts",
    },
    bundle: true,
    platform: "browser",
    format: "iife",
    target: "safari15",
    minify: true,
    legalComments: "inline",
    write: false,
    metafile: true,
    outfile: output,
  });

  // Refuse output that cannot execute as a single classic script. No chunks,
  // runtime modules, external imports or a closing script delimiter that could
  // terminate MaterialPreview.swift's inline <script> element prematurely.
  const files = Object.values(bundle.metafile.outputs);
  if (files.length !== 1 || files[0].imports.length !== 0 || bundle.outputFiles.length !== 1) {
    throw new Error("Markdown preview must be a self-contained IIFE");
  }
  const script = bundle.outputFiles[0].text;
  if (/<\/script/i.test(script)) {
    throw new Error("Markdown preview contains an unsafe inline script delimiter");
  }
  await fs.mkdir(path.dirname(output), { recursive: true });
  await fs.writeFile(output, script, "utf8");
  return { output, bytes: Buffer.byteLength(script) };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const { output, bytes } = await buildMarkdownPreviewIife();
  console.log(`[markdown-preview] ${path.relative(repoRoot, output)} (${bytes} bytes)`);
}
