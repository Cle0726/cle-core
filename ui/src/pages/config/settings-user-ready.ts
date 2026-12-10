// The old settings card sets its ownership flag from a deferred script.
// Refresh mounted native rows once after deferred scripts have finished.
export function createSettingsUserReady() {
  const observers = new Set<() => void>();
  let installed = false;
  let ready = false;
  const flush = () => {
    ready = true;
    for (const update of observers) {
      update();
    }
    observers.clear();
  };
  return {
    install(doc: Document) {
      if (installed) {
        return;
      }
      installed = true;
      if (doc.readyState === "complete") {
        flush();
      } else {
        doc.addEventListener("DOMContentLoaded", flush, { once: true });
        // A late module can run between DOMContentLoaded and load.
        doc.defaultView?.addEventListener("load", flush, { once: true });
      }
    },
    observe(update: () => void) {
      if (!ready) {
        observers.add(update);
      }
      return () => observers.delete(update);
    },
  };
}

const readiness = createSettingsUserReady();
export const installSettingsUserReady = readiness.install;
export const observeSettingsUserReady = readiness.observe;
