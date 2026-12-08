// Boot auto-register: every `boot/<NNN>-name.ts` exporting `install()` runs in filename order.
// New wiring adds its own boot file (and `styles/boot/<NNN>-name.css`); main.ts stays untouched.

export type BootModule = { install?: unknown; default?: unknown };

/** Resolve the install function of a boot module (named `install`, else default export). */
export function resolveInstall(mod: BootModule): (() => unknown) | null {
  if (typeof mod.install === "function") {
    return mod.install as () => unknown;
  }
  if (typeof mod.default === "function") {
    return mod.default as () => unknown;
  }
  return null;
}

/** Runs install() of each module in filename order. Returns the ordered list of paths that ran. */
export function runBootModules(modules: Record<string, BootModule>): string[] {
  const ran: string[] = [];
  for (const key of Object.keys(modules).toSorted()) {
    const install = resolveInstall(modules[key]);
    if (install) {
      install();
      ran.push(key);
    }
  }
  return ran;
}

// Digit-prefixed files only: registry.ts is not a boot module, and digit-prefixed
// tests (e.g. 010-night-mode.test.ts) must never be bundled into the entry.
const bootModules = import.meta.glob<BootModule>(["./[0-9]*.ts", "!./*.test.ts"], {
  eager: true,
});
// Boot stylesheets land at the END of the cascade: after all of styles.css and the
// app-host.ts chain (not at their former @import spot in styles.css), in filename
// order among themselves. That is safe only while boot CSS keeps to its own
// namespaced selectors and custom properties (.pinkie-crew*, .pk-mlib-*,
// --pk-mlib-*), so its position cannot change which rule wins for anything else.
import.meta.glob("../styles/boot/*.css", { eager: true });

export function installBootModules(): string[] {
  return runBootModules(bootModules);
}
