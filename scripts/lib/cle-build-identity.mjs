// Build identity of C.le. Core.
//
// The published npm openclaw@2026.7.1-2 was built from upstream commit 0790d9f5
// after a publish-time version bump that was never committed to the tag. Both
// the version and the commit are embedded in the Control UI, so they decide
// every hashed chunk name that Super Pinkie patches and ships overlays for.
// While product source is untouched we build with that exact identity; once it
// changes, the build id follows HEAD so browser caches are invalidated.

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
  if (version !== UPSTREAM.version) {
    throw new Error(`package.json version must be ${UPSTREAM.version}, got ${version}`);
  }
  const commit = productSourceChanged ? head : UPSTREAM.commit;
  return {
    GIT_COMMIT: commit,
    OPENCLAW_CONTROL_UI_BUILD_ID: `${version}-${commit.slice(0, 12)}`,
  };
}
