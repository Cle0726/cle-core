import type { RunNotifyMarks } from "./run-notify-host.ts";

/** The retained session-list injection rebuilds this host outside Lit. Native notification
 * state still belongs to the page controller; only project it onto those foreign rows. */
export function paintLegacyRunNotifyRows(
  root: ParentNode,
  marks: RunNotifyMarks,
  beats: ReadonlySet<string>,
): void {
  for (const row of root.querySelectorAll<HTMLElement>(
    "#laolao-session-manager .sidebar-recent-session[data-session-key]",
  )) {
    const key = row.dataset.sessionKey;
    const mark = key && Object.hasOwn(marks, key) ? marks[key] : undefined;
    if (mark) {
      if (row.dataset.pinkieRun !== mark) {
        row.dataset.pinkieRun = mark;
      }
    } else {
      delete row.dataset.pinkieRun;
    }
    if (mark === "running" && key && beats.has(key)) {
      if (row.dataset.pinkieBeat !== "1") {
        row.dataset.pinkieBeat = "1";
      }
    } else {
      delete row.dataset.pinkieBeat;
    }
  }
}
