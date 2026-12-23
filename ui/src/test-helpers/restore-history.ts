import { beforeEach } from "vitest";

// Other suites share this jsdom worker and infer the active session from the URL.
export function restoreHistoryAfterEach(): void {
  beforeEach(() => {
    const previousUrl = window.location.href;
    const previousState: unknown = window.history.state;
    return () => window.history.replaceState(previousState, "", previousUrl);
  });
}
