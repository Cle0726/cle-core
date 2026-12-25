// Boot step 562: expose non-destructive helper slots and mount one native shell.
import { loadWorkbenchMonaco } from "../lib/workbench/monaco-loader.ts";
import { mountNativeWorkbench } from "../lib/workbench/workbench-host.js";
import { createWorkbenchLifetime } from "../lib/workbench/workbench-lifetime.ts";
import { installWorkbenchShell } from "../lib/workbench/workbench-shell-boot.ts";
import { installWorkbenchTerm } from "../lib/workbench/workbench-term-boot.ts";

const LEGACY_SCRIPT_SELECTOR =
  'script[src*="/laolao-workbench.js"]:not([type="application/x-pinkie-legacy" i])';

function hasLegacyOwner(): boolean {
  return Boolean((window as unknown as { __pinkieWorkbench?: unknown })["__pinkieWorkbench"]);
}

export function install(): (() => void) | undefined {
  if (typeof window === "undefined") {
    return;
  }
  // A deferred Product shell snapshots the terminal once, at evaluation. Publish
  // before yielding to its tag even when the separate terminal boot step is late.
  installWorkbenchTerm();
  installWorkbenchShell();
  if (hasLegacyOwner()) {
    return;
  }
  const lifetime = createWorkbenchLifetime();
  const failedScripts = new WeakSet<HTMLScriptElement>();
  let mounted = false;
  let cleanup: (() => void) | undefined;
  const mount = () => {
    if (lifetime.disposed || mounted || !document.body || hasLegacyOwner()) {
      return;
    }
    // A deferred legacy script owns the workbench before it sets the global.
    const scripts = document.querySelectorAll<HTMLScriptElement>(LEGACY_SCRIPT_SELECTOR);
    if ([...scripts].some((tag) => !failedScripts.has(tag))) {
      return;
    }
    mounted = true;
    cleanup = mountNativeWorkbench(lifetime, loadWorkbenchMonaco);
  };
  // A script's resource error does not bubble. Only a matching active tag
  // that actually failed may release its claim on the workbench.
  lifetime.on(
    document,
    "error",
    (event) => {
      const tag = event.target;
      if (tag instanceof HTMLScriptElement && tag.matches(LEGACY_SCRIPT_SELECTOR)) {
        failedScripts.add(tag);
        mount();
      }
    },
    true,
  );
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
