// The `@deepseek-ai/dsh-tools` module surface handed to plugins: the vendored
// schema helpers (`defineTool`, JSON-schema checks) from the pinned dsh
// release plus its public constants. The registry itself is the compatibility
// `tools` service (services.ts), reached through `ctx.tools`.
export * from "./vendor/dsh-tools/schema.js";
export * from "./vendor/dsh-tools/json-schema.js";
export { HarnessError } from "./vendor/dsh-error/index.js";

/** Reserved model-facing program transport name (dsh contracts.ts). */
export const RUN_CODE_NAME = "run_code";
/** Canonical error code for cancellation after a tool body was invoked. */
export const TOOL_ABORTED = "ABORTED";
/** Canonical error code for cancellation before a tool body was invoked. */
export const TOOL_ABORTED_BEFORE_DISPATCH = "ABORTED_BEFORE_DISPATCH";
