import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { appendFileSync, realpathSync, statSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

// Only executable screenshot scenarios are selected; these support files are not scenarios.
export function isScenario(file) {
  return (
    /^tools\/pr-shots\/(?:[a-zA-Z0-9_-]+\/)*[a-zA-Z0-9_-]+\.mjs$/.test(file) &&
    // metre-web-suite.mjs captures apps/metre-web's own §5.3 scenario/gallery
    // fixtures against a pre-built dist/metre-web -- it does not follow the
    // captureShots/lib.mjs mock-gateway contract this matrix assumes (no
    // `--dist` is ever passed by the workflow), so it must stay excluded
    // like lib.mjs/select-scripts.mjs or pr-shots.yml's Capture step breaks
    // on it for any PR that only touches tools/pr-shots/.
    ![
      "lib.mjs",
      "select-scripts.mjs",
      "metre-web-suite.mjs",
      // The K8 cross-layer E2E does not produce screenshots.
      "k8-real-page-crosslayer-e2e.mjs",
    ].includes(path.posix.basename(file)) &&
    !file.endsWith(".test.mjs")
  );
}

export function matrixEntry(file) {
  if (!isScenario(file)) {
    throw new Error(`Invalid screenshot script: ${file}`);
  }
  const root = realpathSync("tools/pr-shots");
  const actual = realpathSync(file);
  if (!actual.startsWith(root + path.sep) || !statSync(actual).isFile()) {
    throw new Error(`Script must be a file inside tools/pr-shots: ${file}`);
  }
  const name = path.posix.basename(file, ".mjs");
  const hash = createHash("sha256").update(file).digest("hex").slice(0, 8);
  return { script: file, artifact: `pr-shots-${name}-${hash}` };
}

function main() {
  const files = process.env.SHOTS_SCRIPT
    ? [process.env.SHOTS_SCRIPT]
    : execFileSync(
        "git",
        [
          "diff",
          "--name-only",
          "--diff-filter=AMRC",
          "-z",
          `${process.env.BASE_SHA}...${process.env.HEAD_SHA}`,
          "--",
          "tools/pr-shots/",
        ],
        { encoding: "utf8" },
      )
        .split("\0")
        .filter(isScenario);
  const include = [...new Set(files)].map(matrixEntry);
  appendFileSync(
    process.env.GITHUB_OUTPUT,
    `matrix=${JSON.stringify({ include })}\nhas_scripts=${include.length > 0}\n`,
  );
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main();
}
