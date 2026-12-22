// The single DeepSeek Harness (dsh) release this compatibility layer targets.
// K7-3 fixes the target: newer dsh releases are not followed unless a new plan
// says so. Keep in sync with section 5 of the root UPSTREAM.md and VENDOR.md.
export const DSH_PIN = Object.freeze({
  repository: "deepseek-ai/deepseek-harness",
  tag: "dsh-v0.2.2-rc.5",
  version: "0.2.2-rc.5",
  commit: "9c2670d3bce5275e0d1610272958121af87787bb",
  license: "MIT",
  /** Vendored package versions at that commit. */
  cordis: "4.1.0",
  cosmokit: "1.9.0",
  schemastery: "3.19.0",
});
