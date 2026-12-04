// Session-scoped bridge for components that need to invoke a native comparison.
// The public functions are exposed through the existing enginesSync namespace.
type SideBySideRuntime = {
  matches: (key: string) => boolean;
  active: () => boolean;
  start: (entryId: string, anchorKey: string) => void;
  changed?: () => void;
};

const runtimes = new Set<SideBySideRuntime>();

export function notifySideBySideRuntimeChanged(): void {
  for (const runtime of runtimes) {
    runtime.changed?.();
  }
}

export function registerSideBySideRuntime(runtime: SideBySideRuntime): () => void {
  runtimes.add(runtime);
  return () => {
    runtimes.delete(runtime);
  };
}

export function sideBySideRuntimeActive(key: string): boolean {
  return [...runtimes].some((runtime) => runtime.matches(key) && runtime.active());
}

export function startSideBySideRuntimeEntry(
  key: string,
  entryId: string,
  anchorKey: string,
): boolean {
  const runtime = [...runtimes].find((candidate) => candidate.matches(key));
  if (!runtime) {
    return false;
  }
  runtime.start(entryId, anchorKey);
  return true;
}
