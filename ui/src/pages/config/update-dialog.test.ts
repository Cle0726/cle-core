// K6-18 settings family: pure helpers ported from laolao-update-dialog.js.
import { describe, expect, it } from "vitest";
import {
  downloadProgress,
  formatDuration,
  formatSize,
  isLongNotes,
  isValidNumber,
  isUpdateSupportedMode,
  notesOf,
  resolveUpdateRoute,
  stageIndex,
} from "./update-dialog.ts";

describe("isUpdateSupportedMode", () => {
  it("accepts every real mode and rejects anything else (including the old card)", () => {
    for (const mode of ["chat", "project", "thinking", "learning", "unrestricted", "metre"]) {
      expect(isUpdateSupportedMode(mode)).toBe(true);
    }
    for (const mode of ["", "settings", "unknown", null, undefined]) {
      expect(isUpdateSupportedMode(mode)).toBe(false);
    }
  });
});

describe("notesOf", () => {
  it("reads summary + details, collapsing whitespace and dropping empty lines", () => {
    expect(
      notesOf({ summary: "  fixed   a\n bug ", details: [" one ", "", "two\nthree"] }),
    ).toEqual({
      summary: "fixed a bug",
      details: ["one", "two three"],
    });
  });

  it("falls back to the first legacy notes line as summary, capped at 16 details", () => {
    const notes = Array.from({ length: 20 }, (_, i) => `line ${i}`).join("\n");
    const out = notesOf({ notes });
    expect(out.summary).toBe("line 0");
    expect(out.details).toHaveLength(16);
    expect(out.details[0]).toBe("line 1");
    expect(out.details.at(-1)).toBe("line 16");
  });

  it("returns empty for non-objects and missing fields", () => {
    expect(notesOf(null)).toEqual({ summary: "", details: [] });
    expect(notesOf({})).toEqual({ summary: "", details: [] });
  });
});

describe("isLongNotes", () => {
  it("folds more than two details or more than 90 characters, not short notes", () => {
    expect(isLongNotes({ summary: "", details: ["a", "b", "c"] })).toBe(true);
    expect(isLongNotes({ summary: "", details: ["x".repeat(91)] })).toBe(true);
    expect(isLongNotes({ summary: "hi", details: ["a", "b"] })).toBe(false);
  });
});

describe("resolveUpdateRoute", () => {
  it("honors a saved choice over the timezone", () => {
    expect(resolveUpdateRoute("mirror", "America/New_York")).toBe("mirror");
    expect(resolveUpdateRoute("official", "Asia/Shanghai")).toBe("official");
  });

  it("defaults mainland timezones to mirror and everywhere else to official", () => {
    for (const zone of [
      "Asia/Shanghai",
      "Asia/Chongqing",
      "Asia/Harbin",
      "Asia/Urumqi",
      "Asia/Kashgar",
    ]) {
      expect(resolveUpdateRoute(undefined, zone)).toBe("mirror");
    }
    for (const zone of ["Asia/Tokyo", "America/New_York", "UTC", ""]) {
      expect(resolveUpdateRoute("bad", zone)).toBe("official");
    }
  });
});

describe("formatSize / formatDuration / isValidNumber", () => {
  it("formats sizes in MiB and durations in seconds or minutes", () => {
    expect(formatSize(1048576)).toBe("1.0 MB");
    expect(formatSize(0)).toBe("0.0 MB");
    expect(formatDuration(0)).toBe("1 秒");
    expect(formatDuration(59.2)).toBe("60 秒");
    expect(formatDuration(60)).toBe("1 分钟");
    expect(formatDuration(125)).toBe("3 分钟");
  });

  it("accepts only finite non-negative numbers", () => {
    expect(isValidNumber(0)).toBe(true);
    expect(isValidNumber(1.5)).toBe(true);
    expect(isValidNumber(-1)).toBe(false);
    expect(isValidNumber(Number.NaN)).toBe(false);
    expect(isValidNumber("1")).toBe(false);
  });
});

describe("downloadProgress", () => {
  it("computes percent, speed and ETA when total is known", () => {
    const out = downloadProgress({
      downloaded: 524288,
      total: 1048576,
      bytesPerSecond: 262144,
      etaSeconds: 30,
    });
    expect(out.amount).toBe("0.5 MB / 1.0 MB");
    expect(out.percent).toBe("50%");
    expect(out.value).toBe(50);
    expect(out.left).toBe("下载速度 0.3 MB/s");
    expect(out.right).toBe("预计还要 30 秒");
  });

  it("is indeterminate when total is missing or invalid, never divides by zero", () => {
    const out = downloadProgress({ downloaded: 123, total: 0, bytesPerSecond: 0, etaSeconds: 10 });
    expect(out.value).toBeNull();
    expect(out.percent).toBe("");
    expect(out.left).toBe("正在下载");
    expect(out.right).toBe("暂时拿不到文件总大小");
    expect(out.amount).toContain("已下载");
  });

  it("stays indeterminate when downloaded exceeds total, matching the injection guard", () => {
    expect(downloadProgress({ downloaded: 20, total: 10 }).value).toBeNull();
  });
});

describe("stageIndex", () => {
  it("maps ready to the verify mark and error to its recorded stage", () => {
    expect(stageIndex("check")).toBe(0);
    expect(stageIndex("download")).toBe(1);
    expect(stageIndex("ready")).toBe(2);
    expect(stageIndex("current")).toBe(0);
    expect(stageIndex("error", 3)).toBe(3);
  });
});
