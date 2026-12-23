import type { loadWorkbenchMonaco } from "./monaco-loader.ts";
import type { createWorkbenchLifetime } from "./workbench-lifetime.ts";
/** Installs the positional Product API, returning cleanup only if this shell won ownership. */
export function mountNativeWorkbench(
  lifetime: ReturnType<typeof createWorkbenchLifetime>,
  loader: typeof loadWorkbenchMonaco,
): (() => void) | undefined;
