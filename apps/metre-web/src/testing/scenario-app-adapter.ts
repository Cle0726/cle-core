// K8-3 scenario-mode adapter: maps the §5.3 fixture-driven
// `ScenarioAppSnapshot` (testing/scenario-app-model.ts) onto the shapes the
// *live* UI components (<metre-timeline>, <metre-diff-panel>,
// <metre-recap-bar>) already consume, plus the pure URL-query decision that
// picks a scenario snapshot in the first place.
//
// Split out of components/metre-app.ts (W0, K8-3 dispatch 12-07): these five
// functions are the scenario<->live glue the component's `render()`/
// `renderScenario*()` methods call, but none of them touch DOM/LitElement,
// so they belong beside the rest of the framework-free testing/ fixture
// logic rather than in the shell component file. No behavior change.
//
// Pure, DOM-free, brand-word-free: same contract as the functions' original
// home in metre-app.ts.

import type { RecapBarModel } from "../components/shell/index.js";
import type { ThreadTurnItem } from "../state/thread-store.js";
import { parseScenarioQuery, loadScenarioFixture } from "./scenario-loader.js";
import {
  buildScenarioAppSnapshot,
  type AppTurnItem,
  type RecapBarModel as ScenarioRecapBarModel,
  type DiffModel,
  type ScenarioAppSnapshot,
} from "./scenario-app-model.js";

/**
 * Resolves what this component should load on mount/update when no
 * `scenarioSnapshot` has been supplied yet: parses the given query string
 * once, and builds a snapshot only when it explicitly names a known §5.3
 * scenario id. Returns null for everything else (no `scenario` param, an
 * unrecognized one, or an invalid theme/motion/contrast value) so callers
 * never fabricate a snapshot from a bad or missing query -- the zero-overhead
 * production default. Pure string-in/snapshot-out: no `window`/`location`
 * read happens here, only in the one call site in metre-app.ts's
 * `willUpdate()`.
 */
export function resolveScenarioFromQuery(search: string): ScenarioAppSnapshot | null {
  if (!search) {
    return null;
  }
  if (!new URLSearchParams(search).has("scenario")) {
    return null;
  }
  const query = parseScenarioQuery(search);
  if (!query.ok || query.scenarioId === null) {
    return null;
  }
  const loaded = loadScenarioFixture(query.scenarioId, {
    theme: query.theme,
    reducedMotion: query.reducedMotion,
    highContrast: query.highContrast,
    viewportHint: query.viewportHint,
  });
  return buildScenarioAppSnapshot(loaded);
}

const SCENARIO_TURN_KIND_MAP: Readonly<Record<Exclude<AppTurnItem["kind"], "session-divider">, string>> =
  Object.freeze({
    message: "assistant_message",
    "user-message": "user_message",
    thinking: "agent_thinking",
    "tool-call": "tool_call",
    "command-output": "command_output.delta",
  });

/** Maps one scenario-fixture turn-item onto the real thread-store shape
 * <metre-timeline>/<metre-turn-item> render, so scenario mode can feed the
 * exact same component the live gateway path uses and display localized
 * Chinese event-kind labels. `sequence`/`threadId` are irrelevant for a
 * static scenario render (no replay/reconciliation happens in this mode)
 * and are filled with inert placeholders. */
export function toThreadTurnItem(item: AppTurnItem): ThreadTurnItem {
  if (item.kind === "session-divider") {
    return {
      type: "session_replaced",
      id: item.id,
      sequence: 0,
      threadId: "",
      reason: "new_session",
      previousSessionKey: null,
      newSessionKey: null,
      label: "切换记录",
      text: item.summaryZh,
    };
  }
  const mappedKind = SCENARIO_TURN_KIND_MAP[item.kind];
  return {
    type: "event",
    id: item.id,
    sequence: 0,
    threadId: "",
    kind: mappedKind,
    envelope: { sequence: 0, threadId: "", kind: mappedKind, at: item.atMs, payload: item.summaryZh },
  };
}

/** Strips any trailing chevron glyph already baked into a fixture tempo label
 * so the separate `[data-testid="tempo-arrow"]` indicator never renders a
 * duplicate arrow (K8-3 #839). */
export function stripTempoArrow(label: string): string {
  return label.replace(/[\s∨⌄▾▼]+$/u, "");
}

/** Builds deterministic valid unified-diff text from a §5.3 DiffModel so
 * `<metre-diff-panel>` renders real file-tree entries and hunks rather than
 * an empty placeholder. Pure, deterministic, and brand-word-free. */
export function buildScenarioDiffText(model: DiffModel): string {
  const count = Math.max(model.fileCount, model.fileTreeStatusesZh.length);
  if (count <= 0) {
    return "";
  }
  const hunksPerModified = Math.max(1, model.hunkCount);
  const sections: string[] = [];
  for (let index = 0; index < count; index += 1) {
    const letter = String.fromCharCode(97 + (index % 26));
    const suffix = index >= 26 ? `-${index + 1}` : "";
    const filePath = `src/${letter}${suffix}.ts`;
    const status = model.fileTreeStatusesZh[index] ?? "修改";
    if (status.includes("新增")) {
      sections.push(
        [
          `diff --git a/${filePath} b/${filePath}`,
          "new file mode 100644",
          "--- /dev/null",
          `+++ b/${filePath}`,
          "@@ -0,0 +1,2 @@",
          "+export const status = \"新增文件\";",
          "+export const ready = true;",
        ].join("\n"),
      );
    } else if (status.includes("删除")) {
      sections.push(
        [
          `diff --git a/${filePath} b/${filePath}`,
          "deleted file mode 100644",
          `--- a/${filePath}`,
          "+++ /dev/null",
          "@@ -1,2 +0,0 @@",
          "-export const legacy = \"待清理内容\";",
          "-export const enabled = false;",
        ].join("\n"),
      );
    } else {
      const hunkBlocks: string[] = [];
      for (let h = 0; h < hunksPerModified; h += 1) {
        const start = h * 10 + 1;
        hunkBlocks.push(
          [
            `@@ -${start},3 +${start},3 @@`,
            " 未改动行",
            "-旧内容",
            "+新内容",
          ].join("\n"),
        );
      }
      sections.push(
        [
          `diff --git a/${filePath} b/${filePath}`,
          `--- a/${filePath}`,
          `+++ b/${filePath}`,
          ...hunkBlocks,
        ].join("\n"),
      );
    }
  }
  return sections.join("\n");
}

/** Maps the scenario fixture's own recap-bar fields onto the real
 * `shell/metre-recap-bar.ts` model (a different, simpler shape: this file's
 * `RecapBarModel` import is the live one; the fixture's is aliased
 * `ScenarioRecapBarModel` to avoid the name collision). */
export function toShellRecapBarModel(bar: ScenarioRecapBarModel): RecapBarModel {
  const lines = [bar.collapsedLabelZh, bar.expandedLabelZh].filter(
    (line, index, all) => line.length > 0 && all.indexOf(line) === index,
  );
  return { month: "", lines, short: lines.length <= 1 };
}
