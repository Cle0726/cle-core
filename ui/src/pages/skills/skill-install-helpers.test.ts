// K6-15 skill-install pure helper tests.
import { describe, expect, it } from "vitest";
import {
  SKILL_INSTALL_MESSAGES,
  errorMessage,
  installedMessage,
  isScriptFile,
  normalizePreview,
  pickedSkillNames,
  statusText,
} from "./skill-install-helpers.ts";

describe("statusText", () => {
  it("keeps messages and states verbatim", () => {
    expect(statusText("", "idle")).toEqual({ text: "", state: "idle" });
    expect(statusText(SKILL_INSTALL_MESSAGES.previewing, "busy")).toEqual({
      text: "正在预览…",
      state: "busy",
    });
  });
});

describe("normalizePreview", () => {
  it("handles missing/partial preview results", () => {
    expect(normalizePreview(null)).toEqual({
      token: "",
      files: [],
      skills: [],
      mcp: [],
      mcpWarnings: [],
    });
    expect(normalizePreview({})).toEqual({
      token: "",
      files: [],
      skills: [],
      mcp: [],
      mcpWarnings: [],
    });
    expect(
      normalizePreview({
        token: "t1",
        files: [{ path: "SKILL.md", isScript: false }],
        skills: [{ name: "demo" }],
      }),
    ).toEqual({
      token: "t1",
      files: [{ path: "SKILL.md", isScript: false }],
      skills: [{ name: "demo" }],
      mcp: [],
      mcpWarnings: [],
    });
  });
});

describe("pickedSkillNames", () => {
  const skills = [{ name: "a" }, { name: "b" }, { name: "c" }];

  it("defaults every skill to checked", () => {
    expect(pickedSkillNames(skills, {})).toEqual(["a", "b", "c"]);
  });

  it("filters unchecked skills", () => {
    expect(pickedSkillNames(skills, { b: false })).toEqual(["a", "c"]);
  });
});

describe("file/script rendering helpers", () => {
  it("only true isScript counts as a script", () => {
    expect(isScriptFile({ path: "x.sh", isScript: true })).toBe(true);
    expect(isScriptFile({ path: "x.sh" })).toBe(false);
    expect(isScriptFile({ path: "x.sh", isScript: false })).toBe(false);
  });

  it("formats the installed list with the injected separator", () => {
    expect(installedMessage(["a", "b"])).toBe("已安装：a、b");
  });
});

describe("errorMessage", () => {
  it("prefers an Error message and otherwise uses the fallback", () => {
    expect(errorMessage(new Error("网关超时"), SKILL_INSTALL_MESSAGES.previewFailed)).toBe(
      "网关超时",
    );
    expect(errorMessage("string error", SKILL_INSTALL_MESSAGES.installFailed)).toBe(
      "安装没有完成，再试一次。",
    );
  });
});
