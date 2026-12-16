// Legacy deferred scripts can still claim the side-by-side controls while
// readyState is interactive. One shared listener pair serves all chat panes.
type Readiness = { settled: boolean; observers: Set<() => void> };
const documents = new WeakMap<Document, Readiness>();

export function installSideBySideReady(doc: Document, win?: Window): Readiness {
  const installed = documents.get(doc);
  if (installed) {
    return installed;
  }
  const state: Readiness = { settled: doc.readyState === "complete", observers: new Set() };
  documents.set(doc, state);
  if (!state.settled) {
    const finish = () => {
      doc.removeEventListener("DOMContentLoaded", finish);
      win?.removeEventListener("load", finish);
      state.settled = true;
      for (const update of state.observers) {
        update();
      }
      state.observers.clear();
    };
    doc.addEventListener("DOMContentLoaded", finish, { once: true });
    win?.addEventListener("load", finish, { once: true });
  }
  return state;
}

export function onSideBySideReady(doc: Document, win: Window | undefined, update: () => void) {
  const state = installSideBySideReady(doc, win);
  if (!state.settled) {
    state.observers.add(update);
  }
  return () => state.observers.delete(update);
}
