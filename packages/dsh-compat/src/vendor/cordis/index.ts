// @ts-nocheck -- vendored third-party source, kept byte-for-byte apart from import specifiers.
// Source: deepseek-ai/deepseek-harness@9c2670d3bce5275e0d1610272958121af87787bb (dsh-v0.2.2-rc.5) vendor/cordis/src/index.ts
// License: MIT, see ./LICENSE. Do not edit by hand; see ../../../VENDOR.md.
/** Core context type and root context implementation. */
export * from './context.ts'
/** Event bus, dispatch modes, and event augmentation types. */
export * from './events.ts'
/** Plugin fiber lifecycle, effects, and config validation helpers. */
export * from './fiber.ts'
/** Logger facade, logger service, message, exporter, and formatting types. */
export * from './logger.ts'
/** Plugin registry, dependency injection, and plugin entrypoint types. */
export * from './registry.ts'
/** Base service class and service lifecycle symbols. */
export * from './service.ts'
/** Shared internal helpers used by context, services, and plugin fibers. */
export * from './utils.ts'
/** Readonly references returned by volatile config schemas. */
export type { Volatile, VolatileSnapshot } from '../cosmokit/index.ts'
