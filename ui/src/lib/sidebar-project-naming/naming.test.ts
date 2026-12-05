import { describe, expect, it } from "vitest";
import {
  findDuplicateFolderOwner,
  findProjectByFolder,
  placementProjectNameBase,
  sameFolder,
  sessionLabelBase,
  uniquePlacementProjectName,
  uniqueProjectName,
  uniqueSessionLabel,
} from "./naming.js";

describe("sameFolder", () => {
  it("is case-insensitive", () => {
    expect(sameFolder("C:/Users/me/Proj", "c:/users/me/proj")).toBe(true);
  });

  it("ignores a single trailing slash or backslash", () => {
    expect(sameFolder("C:/Users/me/Proj/", "C:/Users/me/Proj")).toBe(true);
    expect(sameFolder("C:\\Users\\me\\Proj\\", "C:\\Users\\me\\Proj")).toBe(true);
  });

  it("treats mixed slash styles the same once trailing slashes are stripped", () => {
    expect(sameFolder("C:/Users/me/Proj", "C:/Users/me/Proj")).toBe(true);
  });

  it("is false for genuinely different paths", () => {
    expect(sameFolder("C:/a", "C:/b")).toBe(false);
  });

  it("treats null/undefined as the empty string", () => {
    expect(sameFolder(undefined, null)).toBe(true);
    expect(sameFolder(undefined, "x")).toBe(false);
  });
});

describe("uniqueProjectName", () => {
  it("returns the base name unchanged when it is not taken", () => {
    expect(uniqueProjectName("Acme", new Set())).toBe("Acme");
  });

  it("falls back to 新项目 for empty/whitespace-only/missing base", () => {
    expect(uniqueProjectName("", new Set())).toBe("新项目");
    expect(uniqueProjectName("   ", new Set())).toBe("新项目");
    expect(uniqueProjectName(undefined, new Set())).toBe("新项目");
  });

  it("trims the base before comparing", () => {
    expect(uniqueProjectName("  Acme  ", new Set(["Acme"]))).toBe("Acme 2");
  });

  it("appends an incrementing number on collision", () => {
    expect(uniqueProjectName("Acme", new Set(["Acme"]))).toBe("Acme 2");
    expect(uniqueProjectName("Acme", new Set(["Acme", "Acme 2"]))).toBe("Acme 3");
    expect(uniqueProjectName("Acme", new Set(["Acme", "Acme 2", "Acme 3"]))).toBe("Acme 4");
  });

  it("handles unicode base names", () => {
    expect(uniqueProjectName("新项目", new Set(["新项目"]))).toBe("新项目 2");
  });
});

describe("findDuplicateFolderOwner", () => {
  it("finds the project already owning the exact path", () => {
    expect(findDuplicateFolderOwner("C:/a", { Acme: "C:/a", Beta: "C:/b" })).toBe("Acme");
  });

  it("returns null when no project owns the path", () => {
    expect(findDuplicateFolderOwner("C:/z", { Acme: "C:/a" })).toBeNull();
  });

  it("excludes the named project from the search (re-pointing its own folder)", () => {
    expect(findDuplicateFolderOwner("C:/a", { Acme: "C:/a" }, "Acme")).toBeNull();
  });

  it("is an exact string match, not case/slash-normalized like sameFolder", () => {
    expect(findDuplicateFolderOwner("c:/a", { Acme: "C:/a" })).toBeNull();
  });
});

describe("sessionLabelBase", () => {
  it("includes the project name when scoped to a project", () => {
    expect(sessionLabelBase("Acme")).toBe("Acme · 新会话");
  });

  it("is plain 新会话 when not scoped to a project", () => {
    expect(sessionLabelBase(undefined)).toBe("新会话");
    expect(sessionLabelBase("")).toBe("新会话");
    expect(sessionLabelBase(null)).toBe("新会话");
  });
});

describe("uniqueSessionLabel", () => {
  it("returns the base label unchanged when it is not taken", () => {
    expect(uniqueSessionLabel("新会话", new Set())).toBe("新会话");
  });

  it("appends an incrementing number starting at 2 on collision", () => {
    expect(uniqueSessionLabel("新会话", new Set(["新会话"]))).toBe("新会话 2");
    expect(uniqueSessionLabel("新会话", new Set(["新会话", "新会话 2"]))).toBe("新会话 3");
  });

  it("skips past multiple taken numbers", () => {
    const taken = new Set(["新会话", "新会话 2", "新会话 3", "新会话 4"]);
    expect(uniqueSessionLabel("新会话", taken)).toBe("新会话 5");
  });
});

describe("findProjectByFolder", () => {
  it("finds a project whose folder matches via sameFolder (case/slash-insensitive)", () => {
    expect(findProjectByFolder("c:/users/me/proj/", { Acme: "C:/Users/me/Proj" })).toBe("Acme");
  });

  it("returns null when no project's folder matches", () => {
    expect(findProjectByFolder("C:/z", { Acme: "C:/a" })).toBeNull();
  });
});

describe("placementProjectNameBase", () => {
  it("prefers the backend-reported project name", () => {
    expect(placementProjectNameBase("My Project", "C:/some/folder")).toBe("My Project");
  });

  it("falls back to the folder's last path segment (forward slash)", () => {
    expect(placementProjectNameBase(undefined, "C:/a/b/leaf")).toBe("leaf");
  });

  it("falls back to the folder's last path segment (backslash)", () => {
    expect(placementProjectNameBase(undefined, "C:\\a\\b\\leaf")).toBe("leaf");
  });

  it("ignores a trailing slash when finding the last segment", () => {
    expect(placementProjectNameBase(undefined, "C:/a/b/leaf/")).toBe("leaf");
  });

  it("falls back to 项目 when both project and folder are empty", () => {
    expect(placementProjectNameBase(undefined, undefined)).toBe("项目");
    expect(placementProjectNameBase("", "")).toBe("项目");
  });

  it("caps the result at 80 characters", () => {
    const long = "x".repeat(200);
    expect(placementProjectNameBase(long, undefined)).toHaveLength(80);
    expect(placementProjectNameBase(long, undefined)).toBe("x".repeat(80));
  });

  it("handles unicode project/folder names", () => {
    expect(placementProjectNameBase("我的项目", undefined)).toBe("我的项目");
    expect(placementProjectNameBase(undefined, "C:/工作/我的文件夹")).toBe("我的文件夹");
  });
});

describe("uniquePlacementProjectName", () => {
  it("returns the base unchanged when neither a folder nor a non-empty session list exists for it", () => {
    expect(uniquePlacementProjectName("Acme", {}, {})).toBe("Acme");
  });

  it("appends full-width-parenthesized numbers on folder collision", () => {
    expect(uniquePlacementProjectName("Acme", { Acme: "C:/a" }, {})).toBe("Acme（2）");
  });

  it("appends full-width-parenthesized numbers on non-empty session-list collision", () => {
    expect(uniquePlacementProjectName("Acme", {}, { Acme: ["k1"] })).toBe("Acme（2）");
  });

  it("does not treat an empty session list as a collision", () => {
    expect(uniquePlacementProjectName("Acme", {}, { Acme: [] })).toBe("Acme");
  });

  it("keeps incrementing past multiple taken names", () => {
    const projectFolders = { Acme: "C:/a", "Acme（2）": "C:/b" };
    expect(uniquePlacementProjectName("Acme", projectFolders, {})).toBe("Acme（3）");
  });
});
