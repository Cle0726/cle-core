// Pure state for the "Andante ∨" tempo chip's thinking-tier popover (#839, K8-3 composer).
// No DOM, no Lit -- just tier data, navigation and the aria-valuetext string,
// so the component layer can stay a thin render shim over this module.

import { describe, expect, it } from "vitest";
import {
  TEMPO_TIER_ORDER,
  TEMPO_PERIOD_MS,
  TEMPO_TIER_LABEL,
  tempoValueText,
  stepTempoTier,
  tempoTierAtEdge,
  tempoTierFromThinkingLevel,
  thinkingLevelForTempoTier,
} from "./composer-tempo.js";

describe("TEMPO_TIER_ORDER", () => {
  it("has exactly the nine documented tiers in ascending order", () => {
    expect(TEMPO_TIER_ORDER).toEqual([
      "off",
      "minimal",
      "low",
      "medium",
      "high",
      "xhigh",
      "adaptive",
      "max",
      "ultra",
    ]);
  });
});

describe("TEMPO_PERIOD_MS", () => {
  it("matches the documented pulse period per tier", () => {
    expect(TEMPO_PERIOD_MS.off).toBe(0);
    expect(TEMPO_PERIOD_MS.minimal).toBe(750);
    expect(TEMPO_PERIOD_MS.low).toBe(910);
    expect(TEMPO_PERIOD_MS.medium).toBe(1110);
    expect(TEMPO_PERIOD_MS.high).toBe(1360);
    expect(TEMPO_PERIOD_MS.xhigh).toBe(1820);
    expect(TEMPO_PERIOD_MS.adaptive).toBe(1900);
    expect(TEMPO_PERIOD_MS.max).toBe(2310);
    expect(TEMPO_PERIOD_MS.ultra).toBe(2600);
  });

  it("has a period entry for every tier, no more and no less", () => {
    expect(Object.keys(TEMPO_PERIOD_MS).toSorted()).toEqual([...TEMPO_TIER_ORDER].toSorted());
  });
});

describe("tempoValueText", () => {
  it("matches the confirmed design-doc wording for high", () => {
    expect(tempoValueText("high")).toBe("Andante · 高思考");
  });

  it("produces a label+思考 reading for every tier", () => {
    for (const tier of TEMPO_TIER_ORDER) {
      expect(tempoValueText(tier)).toBe(`Andante · ${TEMPO_TIER_LABEL[tier]}思考`);
    }
  });
});

describe("stepTempoTier", () => {
  it("ArrowRight moves one tier forward", () => {
    expect(stepTempoTier("low", "next")).toBe("medium");
  });

  it("ArrowLeft moves one tier backward", () => {
    expect(stepTempoTier("medium", "prev")).toBe("low");
  });

  it("clamps at the top tier on next", () => {
    expect(stepTempoTier("ultra", "next")).toBe("ultra");
  });

  it("clamps at the bottom tier on prev", () => {
    expect(stepTempoTier("off", "prev")).toBe("off");
  });
});

describe("tempoTierAtEdge", () => {
  it("Home jumps to the first tier", () => {
    expect(tempoTierAtEdge("home")).toBe("off");
  });

  it("End jumps to the last tier", () => {
    expect(tempoTierAtEdge("end")).toBe("ultra");
  });
});

describe("tempoTierFromThinkingLevel / thinkingLevelForTempoTier", () => {
  it("maps known gateway levels to tiers and unknown/empty to off", () => {
    expect(tempoTierFromThinkingLevel("high")).toBe("high");
    expect(tempoTierFromThinkingLevel("bogus")).toBe("off");
    expect(tempoTierFromThinkingLevel(undefined)).toBe("off");
    expect(tempoTierFromThinkingLevel(null)).toBe("off");
  });

  it("clears the override for off and passes other tiers through", () => {
    expect(thinkingLevelForTempoTier("off")).toBeNull();
    expect(thinkingLevelForTempoTier("xhigh")).toBe("xhigh");
  });
});
