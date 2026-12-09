/**
 * K6 metre-tasks boot: native replacement for super-pinkie
 * `ui/injections/laolao-metre-tasks.js` (the Metre「后台任务」page and its
 * icon button on the workbench tab bar).
 *
 * Wires the typed `createMetreTasks` module to the real document / window and
 * to the host workbench the injection used (`window.__pinkieWorkbench`, read
 * lazily, never written). Publishes `Pinkie.metreTasks` with the injection's
 * shape (`open, rows, render, tabAction, state`, plus the module's helpers).
 * Like the injection it registers the tab action right away when the workbench
 * is already there, otherwise once on DOMContentLoaded (the workbench script
 * is deferred). No timers, no observers. Page styles live in
 * `styles/metre-tasks.css` (imported from styles.css).
 *
 * Inert when a legacy injection already owns `Pinkie.metreTasks`; when this
 * boot runs first the injection sees the slot taken and stays inert itself.
 */
import { createMetreTasks, rows, type MetreTasksApi, type Workbench } from "./metre-tasks.ts";

export type MetreTasksBridge = MetreTasksApi & { rows: typeof rows };

type MetreTasksTarget = Record<string, unknown> & {
  document?: Document;
};

const WORKBENCH_KEY = "__pinkieWorkbench";

/** Installs the metre-tasks bridge. Returns it, or null (no document / legacy owns it). */
export function installMetreTasks(
  target: MetreTasksTarget = globalThis as unknown as MetreTasksTarget,
): MetreTasksBridge | null {
  const doc = target.document;
  if (!doc) {
    return null;
  }
  const existing = target.Pinkie as Record<string, unknown> | null | undefined;
  if (existing !== null && existing !== undefined && typeof existing !== "object") {
    return null;
  }
  if (existing && Object.hasOwn(existing, "metreTasks")) {
    return null;
  }
  const workbench = (): Workbench | undefined => target[WORKBENCH_KEY] as Workbench | undefined;
  const tasks = createMetreTasks({
    doc,
    win: target as unknown as Window,
    workbench,
  });
  const bridge: MetreTasksBridge = Object.assign(tasks, { rows });
  const pinkie = existing ?? {};
  if (pinkie !== existing) {
    target.Pinkie = pinkie as never;
  }
  Object.defineProperty(pinkie, "metreTasks", {
    value: bridge,
    enumerable: true,
    configurable: true,
  });
  bridge.attach();
  if (!workbench()?.tabActions) {
    doc.addEventListener("DOMContentLoaded", () => bridge.attach(), { once: true });
  }
  return bridge;
}
