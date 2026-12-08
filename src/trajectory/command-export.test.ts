// Trajectory command-export tests cover CLI path validation and summary output.
import fs from "node:fs/promises";
import path from "node:path";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { withTempDir } from "../test-helpers/temp-dir.js";

const exportMock = vi.hoisted(() => vi.fn());

vi.mock("./export.js", async () => {
  const actual = await vi.importActual<typeof import("./export.js")>("./export.js");
  return { ...actual, exportTrajectoryBundle: exportMock };
});

import {
  exportTrajectoryForCommand,
  formatTrajectoryCommandExportSummary,
} from "./command-export.js";

function fakeBundle(outputDir: string, types: string[] = [], supplemental: string[] = []) {
  return {
    outputDir,
    events: types.map((type) => ({ type })),
    supplementalFiles: supplemental,
    manifest: { eventCount: 7, runtimeEventCount: 4, transcriptEventCount: 3 },
  };
}

const base = { sessionFile: "/s/a.jsonl", sessionId: "s1", sessionKey: "k1" };

beforeEach(() => {
  exportMock.mockReset();
});

describe("exportTrajectoryForCommand", () => {
  it("uses an explicit outputDir without validating the workspace", async () => {
    await withTempDir({ prefix: "traj-ce-" }, async (dir) => {
      const outputDir = path.join(dir, "out");
      exportMock.mockResolvedValue(fakeBundle(outputDir));
      const summary = await exportTrajectoryForCommand({ ...base, outputDir, workspaceDir: dir });
      expect(exportMock.mock.calls[0]?.[0].outputDir).toBe(outputDir);
      expect(summary.displayPath).toBe("out");
      expect(summary.files).toEqual(["manifest.json", "events.jsonl", "session-branch.json"]);
      expect(summary.eventCount).toBe(7);
    });
  });

  it("adds prompt/tools files when a context.compiled event exists", async () => {
    await withTempDir({ prefix: "traj-ce-" }, async (dir) => {
      const outputDir = path.join(dir, "out");
      exportMock.mockResolvedValue(fakeBundle(outputDir, ["context.compiled"], ["extra.json"]));
      const summary = await exportTrajectoryForCommand({ ...base, outputDir, workspaceDir: dir });
      expect(summary.files).toEqual([
        "manifest.json",
        "events.jsonl",
        "session-branch.json",
        "system-prompt.txt",
        "tools.json",
        "extra.json",
      ]);
    });
  });

  it("falls back to the basename when the bundle is outside the workspace", async () => {
    await withTempDir({ prefix: "traj-ce-" }, async (dir) => {
      const outputDir = path.join(path.dirname(dir), "elsewhere-bundle");
      exportMock.mockResolvedValue(fakeBundle(outputDir));
      const summary = await exportTrajectoryForCommand({ ...base, outputDir, workspaceDir: dir });
      expect(summary.displayPath).toBe("elsewhere-bundle");
    });
  });

  it("defaults to a directory under .openclaw/trajectory-exports", async () => {
    await withTempDir({ prefix: "traj-ce-" }, async (dir) => {
      exportMock.mockImplementation(async (p: { outputDir: string }) => fakeBundle(p.outputDir));
      await exportTrajectoryForCommand({ ...base, workspaceDir: dir });
      const used = exportMock.mock.calls[0]?.[0].outputDir as string;
      expect(path.dirname(used)).toBe(path.join(dir, ".openclaw", "trajectory-exports"));
    });
  });

  it("resolves a relative outputPath inside the exports directory", async () => {
    await withTempDir({ prefix: "traj-ce-" }, async (dir) => {
      exportMock.mockImplementation(async (p: { outputDir: string }) => fakeBundle(p.outputDir));
      await exportTrajectoryForCommand({ ...base, outputPath: "mine/b1", workspaceDir: dir });
      expect(exportMock.mock.calls[0]?.[0].outputDir).toBe(
        path.join(dir, ".openclaw", "trajectory-exports", "mine", "b1"),
      );
    });
  });

  it("rejects absolute and home-relative output paths", async () => {
    await withTempDir({ prefix: "traj-ce-" }, async (dir) => {
      await expect(
        exportTrajectoryForCommand({ ...base, outputPath: "/abs/x", workspaceDir: dir }),
      ).rejects.toThrow(/relative to the workspace/);
      await expect(
        exportTrajectoryForCommand({ ...base, outputPath: "~/x", workspaceDir: dir }),
      ).rejects.toThrow(/relative to the workspace/);
      expect(exportMock).not.toHaveBeenCalled();
    });
  });

  it("rejects traversal and empty-relative output paths", async () => {
    await withTempDir({ prefix: "traj-ce-" }, async (dir) => {
      await expect(
        exportTrajectoryForCommand({ ...base, outputPath: "../escape", workspaceDir: dir }),
      ).rejects.toThrow(/stay inside/);
      await expect(
        exportTrajectoryForCommand({ ...base, outputPath: "a/../..", workspaceDir: dir }),
      ).rejects.toThrow(/stay inside/);
      expect(exportMock).not.toHaveBeenCalled();
    });
  });

  it("rejects a symlinked state directory", async () => {
    await withTempDir({ prefix: "traj-ce-" }, async (dir) => {
      const outside = await fs.mkdtemp(path.join(path.dirname(dir), "traj-out-"));
      try {
        await fs.symlink(outside, path.join(dir, ".openclaw"));
        await expect(exportTrajectoryForCommand({ ...base, workspaceDir: dir })).rejects.toThrow(
          /real directory inside the workspace/,
        );
      } finally {
        await fs.rm(outside, { recursive: true, force: true });
      }
    });
  });

  it("rejects an output path that routes through a symlink leaving the exports root", async () => {
    await withTempDir({ prefix: "traj-ce-" }, async (dir) => {
      const outside = await fs.mkdtemp(path.join(path.dirname(dir), "traj-out-"));
      try {
        const exportsDir = path.join(dir, ".openclaw", "trajectory-exports");
        await fs.mkdir(exportsDir, { recursive: true });
        await fs.symlink(outside, path.join(exportsDir, "link"));
        await expect(
          exportTrajectoryForCommand({ ...base, outputPath: "link/new", workspaceDir: dir }),
        ).rejects.toThrow(/real trajectory exports directory/);
      } finally {
        await fs.rm(outside, { recursive: true, force: true });
      }
    });
  });
});

describe("formatTrajectoryCommandExportSummary", () => {
  it("renders the stable multi-line CLI summary", () => {
    const text = formatTrajectoryCommandExportSummary({
      outputDir: "/w/out",
      displayPath: "out",
      sessionId: "s1",
      eventCount: 7,
      runtimeEventCount: 4,
      transcriptEventCount: 3,
      files: ["a.json", "b.jsonl"],
    });
    expect(text).toBe(
      [
        "✅ Trajectory exported!",
        "",
        "📦 Bundle: out",
        "🧵 Session: s1",
        "📊 Events: 7",
        "🧪 Runtime events: 4",
        "📝 Transcript events: 3",
        "📁 Files: a.json, b.jsonl",
      ].join("\n"),
    );
  });
});
