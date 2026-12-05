/**
 * Barrel module for metre-pr: re-exports the public surface of metre-pr.ts.
 *
 * Importing this module has zero side effects — nothing touches `document`/
 * `window`, and nothing registers with the host workbench, until
 * `createMetrePr(deps).start()` is called.
 */

export * from "./metre-pr.ts";
