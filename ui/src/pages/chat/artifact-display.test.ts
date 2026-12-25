// K6-16 artifact display pure-helper tests.
import { describe, expect, it } from "vitest";
import {
  ARTIFACT_KINDS,
  ARTIFACT_KIND_LABEL,
  artifactAgentFor,
  artifactRevealLabel,
  formatArtifactSize,
  formatArtifactWhen,
} from "./artifact-display.ts";

describe("formatArtifactSize", () => {
  it("matches the injected thresholds", () => {
    expect(formatArtifactSize(0)).toBe("0 B");
    expect(formatArtifactSize(1023)).toBe("1023 B");
    expect(formatArtifactSize(1024)).toBe("1.0 KB");
    expect(formatArtifactSize(10_239)).toBe("10.0 KB");
    expect(formatArtifactSize(10_240)).toBe("10 KB");
    expect(formatArtifactSize(1024 * 1024)).toBe("1.0 MB");
    expect(formatArtifactSize("bad")).toBe("0 B");
  });

  it("uses the existing zero-byte fallback for negative or non-finite sizes", () => {
    for (const bytes of [-1, "-2048", Number.NaN, Infinity, -Infinity, "1e999"]) {
      expect(formatArtifactSize(bytes)).toBe("0 B");
    }
  });

  it("keeps numeric string thresholds without treating unrelated metadata as a size", () => {
    expect(formatArtifactSize(" 1024 ")).toBe("1.0 KB");
    expect(formatArtifactSize("10240")).toBe("10 KB");
    expect(formatArtifactSize("1048576")).toBe("1.0 MB");
    for (const bytes of [null, undefined, true, [1024], {}]) {
      expect(formatArtifactSize(bytes)).toBe("0 B");
    }
  });
});

describe("formatArtifactWhen", () => {
  const now = new Date(2026, 11, 4, 15, 30);

  it("shows HH:MM for today", () => {
    expect(formatArtifactWhen(new Date(2026, 11, 4, 9, 5).getTime(), now)).toBe("09:05");
  });

  it("shows M月D日 for another day this year", () => {
    expect(formatArtifactWhen(new Date(2026, 2, 7, 12, 0).getTime(), now)).toBe("3月7日");
  });

  it("shows Y/M/D for another year", () => {
    expect(formatArtifactWhen(new Date(2024, 0, 2).getTime(), now)).toBe("2024/1/2");
  });

  it("returns empty for missing/invalid input", () => {
    expect(formatArtifactWhen(0, now)).toBe("");
    expect(formatArtifactWhen("bad", now)).toBe("");
  });

  it("treats serialized zero and blank timestamps like a missing numeric timestamp", () => {
    for (const ms of ["0", " 000 ", "-0", "0.0", " ", "\t\n"]) {
      expect(formatArtifactWhen(ms, now)).toBe("");
    }
  });

  it("does not manufacture a date from malformed metadata or out-of-range values", () => {
    for (const ms of [null, undefined, true, [], [123], {}, "1e999", 9e15]) {
      expect(formatArtifactWhen(ms, now)).toBe("");
    }
  });

  it("preserves pre-epoch dates and local boundaries for numeric strings", () => {
    const early = new Date(1968, 1, 29, 13, 0);
    expect(formatArtifactWhen(early.getTime(), now)).toBe("1968/2/29");
    expect(formatArtifactWhen(String(early.getTime()), now)).toBe("1968/2/29");
    expect(formatArtifactWhen(early, now)).toBe("1968/2/29");
    const midnight = new Date(2026, 0, 1);
    expect(formatArtifactWhen(String(midnight.getTime()), midnight)).toBe("00:00");
    expect(formatArtifactWhen(String(midnight.getTime() - 1), midnight)).toBe("2025/12/31");
  });
});

describe("labels", () => {
  it("keeps the injected kind labels and order", () => {
    expect(ARTIFACT_KINDS).toEqual([
      "all",
      "html",
      "image",
      "doc",
      "slides",
      "sheet",
      "video",
      "audio",
    ]);
    expect(ARTIFACT_KIND_LABEL.audio).toBe("音频");
    expect(ARTIFACT_KIND_LABEL.slides).toBe("幻灯片");
  });

  it("picks the OS-specific reveal wording", () => {
    expect(artifactRevealLabel("Windows")).toBe("在文件夹中显示");
    expect(artifactRevealLabel("MacIntel")).toBe("在访达中显示");
  });
});

describe("artifactAgentFor", () => {
  it("maps modes first, then falls back to the session key agent", () => {
    expect(artifactAgentFor("project", "agent:main:x")).toBe("project");
    expect(artifactAgentFor("metre", null)).toBe("metre");
    expect(artifactAgentFor(undefined, "agent:learning:x")).toBe("learning");
    expect(artifactAgentFor("unknown", "bad-key")).toBe("main");
  });
});
