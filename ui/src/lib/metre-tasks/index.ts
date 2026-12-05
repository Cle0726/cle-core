/**
 * Barrel module for metre-tasks: re-exports the public surface of
 * metre-tasks.ts.
 *
 * Importing this module has zero side effects — nothing touches `document`/
 * `window`, and nothing registers with the host workbench, until
 * `createMetreTasks(deps).attach()` is called.
 */

export * from "./metre-tasks.ts";
