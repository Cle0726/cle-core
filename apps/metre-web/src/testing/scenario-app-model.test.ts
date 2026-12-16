import { describe, expect, it } from "vitest";
import { loadScenarioFixture } from "./scenario-loader.js";
import { SCENARIO_IDS, type ScenarioId } from "./scenarios.js";
import { buildScenarioAppSnapshot, type ScenarioAppSnapshot } from "./scenario-app-model.js";

// Same §5.3 "pure brand zero-leak" acceptance line as scenarios.test.ts /
// scenario-loader.test.ts.
const FORBIDDEN_BRAND_WORDS = ["T3", "OpenClaw", "OpenMaus", "Artifacts"];

function collectStrings(value: unknown, out: string[] = []): string[] {
  if (typeof value === "string") {
    out.push(value);
  } else if (Array.isArray(value)) {
    for (const item of value) {
      collectStrings(item, out);
    }
  } else if (value !== null && typeof value === "object") {
    for (const nested of Object.values(value as Record<string, unknown>)) {
      collectStrings(nested, out);
    }
  }
  return out;
}

function buildFor(id: ScenarioId): ScenarioAppSnapshot {
  return buildScenarioAppSnapshot(loadScenarioFixture(id));
}

describe("buildScenarioAppSnapshot: always-present base fields", () => {
  it("builds every one of the 12 §5.3 scenario ids without throwing", () => {
    for (const id of SCENARIO_IDS) {
      expect(() => buildFor(id)).not.toThrow();
    }
  });

  it("every scenario carries a non-empty session list and a valid selectedKey", () => {
    for (const id of SCENARIO_IDS) {
      const snapshot = buildFor(id);
      expect(snapshot.sessions.length).toBeGreaterThan(0);
      expect(snapshot.sessions.some((session) => session.key === snapshot.selectedKey)).toBe(
        true,
      );
    }
  });

  it("every scenario carries a valid connectionState", () => {
    for (const id of SCENARIO_IDS) {
      const snapshot = buildFor(id);
      expect(["online", "offline", "reconnecting"]).toContain(snapshot.connectionState);
    }
  });

  it("mw-offline-recover reports connectionState=reconnecting; all others report online", () => {
    expect(buildFor("mw-offline-recover").connectionState).toBe("reconnecting");
    for (const id of SCENARIO_IDS) {
      if (id !== "mw-offline-recover") {
        expect(buildFor(id).connectionState).toBe("online");
      }
    }
  });
});

describe("buildScenarioAppSnapshot: mw-ensemble-all session list", () => {
  it("projects all 16 fixture rows into the session list, keyed by row id", () => {
    const snapshot = buildFor("mw-ensemble-all");
    expect(snapshot.sessions.length).toBe(16);
    expect(snapshot.sessions[0]).toEqual({
      key: "session-1",
      labelZh: "会话 1",
      statusZh: "运行中",
      usageLabelZh: "120 词元",
    });
    expect(snapshot.selectedKey).toBe("session-1");
  });
});

describe("buildScenarioAppSnapshot: mw-timeline-stream turn items", () => {
  it("projects messages, thinking, tool-call, command-output and the session divider, sorted by time", () => {
    const snapshot = buildFor("mw-timeline-stream");
    const kinds = snapshot.turnItems.map((item) => item.kind);
    expect(kinds).toContain("message");
    expect(kinds).toContain("user-message");
    expect(kinds).toContain("thinking");
    expect(kinds).toContain("tool-call");
    expect(kinds).toContain("command-output");
    expect(kinds).toContain("session-divider");
    expect(snapshot.turnItems.length).toBe(6);

    const timestamps = snapshot.turnItems.map((item) => item.atMs);
    const sorted = timestamps.toSorted((a, b) => a - b);
    expect(timestamps).toEqual(sorted);
  });

  it("maps role=user fixture messages to user-message, assistant ones to message", () => {
    const items = buildFor("mw-timeline-stream").turnItems;
    expect(items.find((i) => i.id === "m1")?.kind).toBe("user-message");
    expect(items.find((i) => i.id === "m2")?.kind).toBe("message");
  });

  it("mw-split-board opens with a user-message turn", () => {
    const items = buildFor("mw-split-board").fullShell?.turnItems ?? [];
    expect(items[0]?.kind).toBe("user-message");
    expect(items[1]?.kind).toBe("message");
  });

  it("other scenarios carry an empty turnItems list", () => {
    for (const id of SCENARIO_IDS) {
      if (id !== "mw-timeline-stream") {
        expect(buildFor(id).turnItems).toEqual([]);
      }
    }
  });
});

describe("buildScenarioAppSnapshot: exactly-one-slot-populated contract", () => {
  const SLOT_KEYS = [
    "recapBar",
    "tempoChip",
    "engineMenu",
    "workbench",
    "approvalQueue",
    "askUser",
    "ensemble",
    "compare",
    "diff",
    "offline",
    "lockCurtain",
  ] as const;

  const EXPECTED_NON_NULL: Readonly<Record<ScenarioId, readonly (typeof SLOT_KEYS)[number][]>> = {
    "mw-home-recap": ["recapBar"],
    "mw-timeline-stream": [],
    "mw-tempo-chip": ["tempoChip"],
    "mw-engine-menu-esc": ["engineMenu", "workbench"],
    "mw-approval-queue": ["approvalQueue"],
    "mw-ask-user": ["askUser"],
    "mw-split-board": ["workbench"],
    "mw-ensemble-all": ["ensemble"],
    "mw-side-by-side": ["compare"],
    "mw-diff-panel": ["diff"],
    "mw-offline-recover": ["offline"],
    "mw-lock-curtain": ["lockCurtain"],
  };

  it("only the scenario's own slot(s) are non-null; every other slot is null", () => {
    for (const id of SCENARIO_IDS) {
      const snapshot = buildFor(id);
      const expectedNonNull = new Set(EXPECTED_NON_NULL[id]);
      for (const key of SLOT_KEYS) {
        if (expectedNonNull.has(key)) {
          expect(snapshot[key], `${id}.${key} should be non-null`).not.toBeNull();
        } else {
          expect(snapshot[key], `${id}.${key} should be null`).toBeNull();
        }
      }
    }
  });
});

describe("buildScenarioAppSnapshot: mw-home-recap", () => {
  it("projects the recap bar without covering the stage", () => {
    const snapshot = buildFor("mw-home-recap");
    expect(snapshot.recapBar).not.toBeNull();
    expect(snapshot.recapBar?.collapsedHeightPx).toBe(52);
    expect(snapshot.recapBar?.stageOverlapPx).toBe(0);
    expect(snapshot.recapBar?.stageMinHeightPx).toBeGreaterThanOrEqual(180);
  });
});

describe("buildScenarioAppSnapshot: mw-tempo-chip", () => {
  it("projects all three chip states and the zero-clip contract", () => {
    const snapshot = buildFor("mw-tempo-chip");
    expect(snapshot.tempoChip?.clipPx).toBe(0);
    expect(snapshot.tempoChip?.arrowLeftEdgeGreaterThanTextRightEdge).toBe(true);
    expect(snapshot.tempoChip?.quietLabelZh.length).toBeGreaterThan(0);
    expect(snapshot.tempoChip?.hoverLabelZh.length).toBeGreaterThan(0);
    expect(snapshot.tempoChip?.expandedLabelZh.length).toBeGreaterThan(0);
  });
});

describe("buildScenarioAppSnapshot: mw-engine-menu-esc", () => {
  it("projects the menu as closed and neither opens the drawer nor the summary board", () => {
    const snapshot = buildFor("mw-engine-menu-esc");
    expect(snapshot.engineMenu?.open).toBe(false);
    expect(snapshot.engineMenu?.rewarmDelayMs).toBe(4600);
    expect(snapshot.workbench?.open).toBe(false);
  });
});

describe("buildScenarioAppSnapshot: mw-split-board", () => {
  it("projects the workbench as open, using real data and never a placeholder image", () => {
    const snapshot = buildFor("mw-split-board");
    expect(snapshot.workbench?.open).toBe(true);
    expect(snapshot.workbench?.usesRealData).toBe(true);
    expect(snapshot.workbench?.usesPlaceholderImage).toBe(false);
    expect(snapshot.workbench?.navToggleHittable).toBe(true);
    expect(snapshot.workbench?.tabsZh.length).toBeGreaterThan(0);
  });

  it("carries the composer engine/model pick and a usage reading for the full shell", () => {
    const snapshot = buildFor("mw-split-board");
    expect(snapshot.fullShell?.composerEngine).toEqual({
      engineId: "metre",
      engineLabel: "Metre",
      modelId: "gemini-3.6-flash",
      modelLabel: "gemini-3.6-flash",
    });
    expect(snapshot.fullShell?.composerUsageRatio).toBe(0.13);
  });
});

describe("buildScenarioAppSnapshot: mw-approval-queue", () => {
  it("projects the main card, queued cards, and the zero-overlap / pixel-perfect contracts", () => {
    const snapshot = buildFor("mw-approval-queue");
    expect(snapshot.approvalQueue?.queuedCardTitlesZh.length).toBe(2);
    expect(snapshot.approvalQueue?.pixelPerfectCenter).toBe(true);
    expect(snapshot.approvalQueue?.buttonOverlapPx).toBe(0);
  });
});

describe("buildScenarioAppSnapshot: mw-ask-user", () => {
  it("projects single-choice, multi-choice and the deferred-answer labels", () => {
    const snapshot = buildFor("mw-ask-user");
    expect(snapshot.askUser?.singleChoiceOptionsZh.length).toBeGreaterThan(0);
    expect(snapshot.askUser?.multiChoiceOptionsZh.length).toBeGreaterThan(0);
    expect(snapshot.askUser?.answerLaterLabelZh.length).toBeGreaterThan(0);
    expect(snapshot.askUser?.skipLabelZh.length).toBeGreaterThan(0);
  });
});

describe("buildScenarioAppSnapshot: mw-ensemble-all slot", () => {
  it("projects columns, the > 12-row count, and stable column alignment", () => {
    const snapshot = buildFor("mw-ensemble-all");
    expect(snapshot.ensemble?.rowCount).toBeGreaterThan(12);
    expect(snapshot.ensemble?.columnsZh.length).toBeGreaterThan(0);
    expect(snapshot.ensemble?.columnAlignmentStable).toBe(true);
  });
});

describe("buildScenarioAppSnapshot: mw-side-by-side", () => {
  it("projects both columns and the keep-one-side action labels", () => {
    const snapshot = buildFor("mw-side-by-side");
    expect(snapshot.compare?.leftColumnLabelZh.length).toBeGreaterThan(0);
    expect(snapshot.compare?.rightColumnLabelZh.length).toBeGreaterThan(0);
    expect(snapshot.compare?.keepThisSideLabelZh.length).toBeGreaterThan(0);
    expect(snapshot.compare?.keepNeitherLabelZh.length).toBeGreaterThan(0);
  });
});

describe("buildScenarioAppSnapshot: mw-diff-panel", () => {
  it("projects the file tree count and the hunk count", () => {
    const snapshot = buildFor("mw-diff-panel");
    expect(snapshot.diff?.fileCount).toBe(3);
    expect(snapshot.diff?.fileTreeStatusesZh.length).toBe(3);
    expect(snapshot.diff?.hunkCount).toBe(1);
  });
});

describe("buildScenarioAppSnapshot: mw-offline-recover", () => {
  it("projects the disabled write button and the banner/voice labels", () => {
    const snapshot = buildFor("mw-offline-recover");
    expect(snapshot.offline?.writeButtonDisabled).toBe(true);
    expect(snapshot.offline?.bannerLabelZh.length).toBeGreaterThan(0);
    expect(snapshot.offline?.voiceHintZh.length).toBeGreaterThan(0);
  });
});

describe("buildScenarioAppSnapshot: mw-lock-curtain", () => {
  it("projects the curtain title, password placeholder, and cooldown seconds", () => {
    const snapshot = buildFor("mw-lock-curtain");
    expect(snapshot.lockCurtain?.curtainTitleZh.length).toBeGreaterThan(0);
    expect(snapshot.lockCurtain?.passwordPlaceholderZh.length).toBeGreaterThan(0);
    expect(snapshot.lockCurtain?.cooldownRemainingSeconds).toBeGreaterThan(0);
  });
});

describe("buildScenarioAppSnapshot: determinism", () => {
  it("is idempotent: two calls for the same scenario are deep-equal", () => {
    for (const id of SCENARIO_IDS) {
      const a = buildFor(id);
      const b = buildFor(id);
      expect(a).toEqual(b);
    }
  });

  it("returns an independent object each call (mutating one does not affect the other)", () => {
    const first = buildFor("mw-ensemble-all") as unknown as {
      sessions: Array<{ labelZh: string }>;
    };
    const originalLabel = first.sessions[0]!.labelZh;
    first.sessions[0]!.labelZh = "打乱了";
    const second = buildFor("mw-ensemble-all");
    expect(second.sessions[0]!.labelZh).toBe(originalLabel);
  });
});

describe("buildScenarioAppSnapshot: zero third-party brand words", () => {
  it("carries zero forbidden brand words in any built snapshot", () => {
    for (const id of SCENARIO_IDS) {
      const snapshot = buildFor(id);
      const haystack = collectStrings(snapshot).join("\n");
      for (const word of FORBIDDEN_BRAND_WORDS) {
        expect(haystack).not.toContain(word);
      }
    }
  });
});
