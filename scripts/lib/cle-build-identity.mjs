// Build identity of C.le. Core.
//
// C.le. Core tracks its own release version (`CLE_CORE_VERSION`, currently 2027.1.12)
// while keeping the upstream OpenClaw import reference (`UPSTREAM`) for source diffing
// and cache-busting Control UI build IDs (`${version}-${commit.slice(0, 12)}`).

export const CLE_CORE_VERSION = "2027.1.12";

export const UPSTREAM = Object.freeze({
  version: "2026.7.1-2",
  commit: "0790d9f593ad30c940ed93b5872a8cf6d6f3cf8c",
  importCommit: "888937492cd17328ab5b7adc5af12dd2ebac3554",
});

export const PRODUCT_SOURCE_PATHSPEC = Object.freeze([
  "src",
  "ui",
  "packages",
  "extensions",
  ":(exclude,glob)**/package.json",
  ":(exclude,glob)**/npm-shrinkwrap.json",
  ":(exclude,glob)**/node_modules/**",
]);

export function resolveBuildIdentity({ version, head, productSourceChanged }) {
  if (version !== CLE_CORE_VERSION) {
    throw new Error(`package.json version must be ${CLE_CORE_VERSION}, got ${version}`);
  }
  const commit = productSourceChanged ? head : UPSTREAM.commit;
  return {
    GIT_COMMIT: commit,
    OPENCLAW_CONTROL_UI_BUILD_ID: `${version}-${commit.slice(0, 12)}`,
  };
}
