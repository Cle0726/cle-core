// Menus reuse a recent skill root scan; runs always read the disk again.
import fsSync from "node:fs";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { bumpSkillsSnapshotVersion } from "../runtime/refresh-state.js";
import { writeSkill } from "../test-support/e2e-test-helpers.js";
import { loadVisibleWorkspaceSkillEntries, loadWorkspaceSkillEntries } from "./workspace.js";

let root = "";

beforeEach(async () => {
  root = await fs.mkdtemp(path.join(os.tmpdir(), "cle-recent-scan-"));
  await writeSkill({ dir: path.join(root, "shared", "alpha"), name: "alpha", description: "one" });
});

afterEach(async () => {
  vi.restoreAllMocks();
  vi.useRealTimers();
  await fs.rm(root, { recursive: true, force: true });
});

const menu = (workspace: string) =>
  loadVisibleWorkspaceSkillEntries(path.join(root, workspace), {
    managedSkillsDir: path.join(root, "shared"),
    bundledSkillsDir: path.join(root, "no-bundled"),
    reuseRecentScan: true,
  }).filter((entry) => entry.skill.filePath.startsWith(root));

const description = (entries: ReturnType<typeof menu>, name: string) =>
  entries.find((entry) => entry.skill.name === name)?.skill.description;

describe("recent skill root scans", () => {
  it("does not open shared skill files again for another workspace", () => {
    expect(description(menu("a"), "alpha")).toBe("one");
    const open = vi.spyOn(fsSync, "openSync");
    const read = vi.spyOn(fsSync, "readFileSync");
    expect(description(menu("b"), "alpha")).toBe("one");
    const touched = [...open.mock.calls, ...read.mock.calls].filter(([file]) =>
      String(file).includes("alpha"),
    );
    expect(touched).toEqual([]);
  });

  it("sees a skill added to or removed from the root at once", async () => {
    menu("a");
    await writeSkill({ dir: path.join(root, "shared", "beta"), name: "beta", description: "two" });
    // Coarse file clocks may give both writes the same time.
    await fs.utimes(path.join(root, "shared"), new Date(), new Date(Date.now() + 2_000));
    expect(description(menu("a"), "beta")).toBe("two");
    await fs.rm(path.join(root, "shared", "alpha"), { recursive: true });
    await fs.utimes(path.join(root, "shared"), new Date(), new Date(Date.now() + 4_000));
    expect(description(menu("a"), "alpha")).toBeUndefined();
  });

  it("sees an edited skill after a change notice or after five minutes", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    const edit = (text: string) =>
      writeSkill({ dir: path.join(root, "shared", "alpha"), name: "alpha", description: text });
    menu("a");
    await edit("two");
    bumpSkillsSnapshotVersion({ workspaceDir: path.join(root, "other"), reason: "watch" });
    expect(description(menu("a"), "alpha")).toBe("two");
    await edit("three");
    vi.setSystemTime(Date.now() + 5 * 60_000);
    expect(description(menu("a"), "alpha")).toBe("three");
  });

  it("always reads the disk when reuse is not requested", async () => {
    menu("a");
    await writeSkill({
      dir: path.join(root, "shared", "alpha"),
      name: "alpha",
      description: "fresh",
    });
    const entries = loadWorkspaceSkillEntries(path.join(root, "a"), {
      managedSkillsDir: path.join(root, "shared"),
      bundledSkillsDir: path.join(root, "no-bundled"),
    });
    expect(description(entries, "alpha")).toBe("fresh");
  });
});
