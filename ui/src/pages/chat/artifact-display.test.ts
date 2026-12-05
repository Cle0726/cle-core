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
});

describe("labels", () => {
  it("keeps the injected kind labels and order", () => {
    expect(ARTIFACT_KINDS).toEqual(["all", "html", "image", "doc", "slides", "sheet", "video"]);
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
