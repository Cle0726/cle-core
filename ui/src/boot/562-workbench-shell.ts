// Boot step 562: expose non-destructive helper slots and mount one native shell.
import { loadWorkbenchMonaco } from "../lib/workbench/monaco-loader.ts";
import { mountNativeWorkbench } from "../lib/workbench/workbench-host.js";
import { createWorkbenchLifetime } from "../lib/workbench/workbench-lifetime.ts";
import { installWorkbenchShell } from "../lib/workbench/workbench-shell-boot.ts";

export function install(): (() => void) | undefined {
  installWorkbenchShell();
  if (
    typeof window === "undefined" ||
    (window as unknown as { __pinkieWorkbench?: unknown })["__pinkieWorkbench"]
  ) {
    return;
  }
  const lifetime = createWorkbenchLifetime();
  let cleanup: (() => void) | undefined;
  const mount = () => {
    if (!lifetime.disposed) {
      cleanup = mountNativeWorkbench(lifetime, loadWorkbenchMonaco);
    }
  };
  if (document.body) {
    mount();
  } else {
    lifetime.on(document, "DOMContentLoaded", mount, { once: true });
  }
  return () => {
    cleanup?.();
    lifetime.dispose();
  };
}
