// Local media access tests cover workspace path authorization.
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { resolveStateDir } from "../config/paths.js";
import {
  assertLocalMediaAllowed,
  LocalMediaAccessError,
  resetExtraMediaRootsCacheForTest,
} from "./local-media-access.js";

const { hoistedRoots } = vi.hoisted(() => ({ hoistedRoots: [] as string[] }));

vi.mock("./local-roots.js", () => ({
  getDefaultMediaLocalRoots: () => hoistedRoots,
}));

describe("assertLocalMediaAllowed", () => {
  it("allows managed inbound media paths before explicit root checks", async () => {
    const stateDir = resolveStateDir();
    const id = `managed-local-${Date.now()}-${Math.random().toString(36).slice(2)}.png`;
    const filePath = path.join(stateDir, "media", "inbound", id);
    await fs.mkdir(path.dirname(filePath), { recursive: true });
    await fs.writeFile(filePath, Buffer.from("png"));

    try {
      await expect(assertLocalMediaAllowed(filePath, [])).resolves.toBeUndefined();
    } finally {
      await fs.rm(filePath, { force: true });
    }
  });

  it("does not allow nested inbound paths as managed media", async () => {
    const stateDir = resolveStateDir();
    const filePath = path.join(stateDir, "media", "inbound", "nested", "hidden.png");
    await fs.mkdir(path.dirname(filePath), { recursive: true });
    await fs.writeFile(filePath, Buffer.from("png"));

    try {
      let accessError: unknown;
      try {
        await assertLocalMediaAllowed(filePath, []);
      } catch (error) {
        accessError = error;
      }
      expect(accessError).toBeInstanceOf(LocalMediaAccessError);
      if (!(accessError instanceof LocalMediaAccessError)) {
        throw new Error("expected LocalMediaAccessError");
      }
      expect(accessError.name).toBe("LocalMediaAccessError");
      expect(accessError.code).toBe("path-not-allowed");
      expect(accessError.message).toBe(
        `Local media path is not under an allowed directory: ${filePath}`,
      );
    } finally {
      await fs.rm(path.dirname(filePath), { recursive: true, force: true });
    }
  });

  it("rejects workspace-* sibling paths when localRoots is undefined (unscoped)", async () => {
    const tmpDir = path.join(
      os.tmpdir(),
      `ocl-local-media-${Date.now()}-${Math.random().toString(36).slice(2)}`,
    );
    const workspaceDir = path.join(tmpDir, "workspace");
    const workspaceXiaoqianDir = path.join(tmpDir, "workspace-xiaoqian");
    await fs.mkdir(workspaceDir, { recursive: true });
    await fs.mkdir(workspaceXiaoqianDir, { recursive: true });

    const mediaPath = path.join(workspaceXiaoqianDir, "report.html");
    await fs.writeFile(mediaPath, "<html>test</html>");

    hoistedRoots.length = 0;
    hoistedRoots.push(workspaceDir);

    try {
      let accessError: unknown;
      try {
        await assertLocalMediaAllowed(mediaPath, undefined);
      } catch (error) {
        accessError = error;
      }
      expect(accessError).toBeInstanceOf(LocalMediaAccessError);
      if (!(accessError instanceof LocalMediaAccessError)) {
        throw new Error("expected LocalMediaAccessError");
      }
      expect(accessError.code).toBe("path-not-allowed");
    } finally {
      hoistedRoots.length = 0;
      await fs.rm(tmpDir, { recursive: true, force: true });
    }
  });

  it("allows workspace-* paths when scoped localRoots include the agent workspace", async () => {
    const tmpDir = path.join(
      os.tmpdir(),
      `ocl-local-media-${Date.now()}-${Math.random().toString(36).slice(2)}`,
    );
    const workspaceDir = path.join(tmpDir, "workspace");
    const workspaceXiaoqianDir = path.join(tmpDir, "workspace-xiaoqian");
    await fs.mkdir(workspaceDir, { recursive: true });
    await fs.mkdir(workspaceXiaoqianDir, { recursive: true });

    const mediaPath = path.join(workspaceXiaoqianDir, "report.html");
    await fs.writeFile(mediaPath, "<html>test</html>");

    try {
      // Simulate scoped roots that include the agent's workspace-* directory
      await expect(
        assertLocalMediaAllowed(mediaPath, [workspaceDir, workspaceXiaoqianDir]),
      ).resolves.toBeUndefined();
    } finally {
      await fs.rm(tmpDir, { recursive: true, force: true });
    }
  });
});

describe("C.le. image access extra media roots", () => {
  let home: string;
  let stateRoot: string;

  beforeEach(async () => {
    const base = await fs.mkdtemp(path.join(os.tmpdir(), "cle-image-access-"));
    home = path.join(base, "home");
    stateRoot = path.join(base, "state");
    for (const dir of [
      "Desktop",
      "Downloads",
      "Documents",
      ".workbuddy",
      "WorkBuddy",
      "Desktop2",
      ".ssh",
      ".openclaw/workspace",
      ".openclaw/workspace-foo",
      ".openclaw/workspace_evil",
      ".openclaw/credentials",
    ]) {
      await fs.mkdir(path.join(home, dir), { recursive: true });
    }
    await fs.mkdir(path.join(stateRoot, "project-scope"), { recursive: true });
    // Worker threads keep a private process.env copy, so os.homedir() must be stubbed directly.
    vi.spyOn(os, "homedir").mockReturnValue(home);
    vi.stubEnv("HOME", home);
    vi.stubEnv("USERPROFILE", home);
    vi.stubEnv("PINKIE_STATE_ROOT", stateRoot);
    hoistedRoots.length = 0;
    resetExtraMediaRootsCacheForTest();
  });

  afterEach(async () => {
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
    resetExtraMediaRootsCacheForTest();
    await fs.rm(path.dirname(home), { recursive: true, force: true });
  });

  async function writeBindings(bindings: Record<string, unknown>) {
    const file = path.join(stateRoot, "project-scope", "bindings.json");
    await fs.writeFile(file, JSON.stringify(bindings));
    const stamp = new Date(Date.now() + Math.floor(Math.random() * 1_000_000));
    await fs.utimes(file, stamp, stamp);
  }

  async function expectRejected(mediaPath: string, roots: readonly string[] | undefined) {
    let accessError: unknown;
    try {
      await assertLocalMediaAllowed(mediaPath, roots);
    } catch (error) {
      accessError = error;
    }
    expect(accessError).toBeInstanceOf(LocalMediaAccessError);
    expect((accessError as LocalMediaAccessError).code).toBe("path-not-allowed");
  }

  it.each([
    "Desktop/shot.png",
    "Downloads/shot.png",
    "Documents/a/b/shot.png",
    ".workbuddy/shot.png",
    "WorkBuddy/shot.png",
    ".openclaw/workspace/shot.png",
    ".openclaw/workspace-foo/out/shot.png",
  ])("allows ~/%s for explicit and default roots", async (rel) => {
    const mediaPath = path.join(home, rel);
    await expect(assertLocalMediaAllowed(mediaPath, [])).resolves.toBeUndefined();
    await expect(assertLocalMediaAllowed(mediaPath, undefined)).resolves.toBeUndefined();
  });

  it("allows files under a bound project root and picks up new bindings", async () => {
    const project = path.join(path.dirname(home), "projects", "shop");
    const later = path.join(path.dirname(home), "projects", "later");
    await writeBindings({ a: { root: project } });
    await expect(
      assertLocalMediaAllowed(path.join(project, "dist", "shot.png"), []),
    ).resolves.toBeUndefined();
    await expectRejected(path.join(later, "shot.png"), []);

    await writeBindings({ a: { root: project }, b: { root: later } });
    await expect(
      assertLocalMediaAllowed(path.join(later, "shot.png"), []),
    ).resolves.toBeUndefined();
  });

  it.each([
    ".openclaw",
    ".openclaw/openclaw.json",
    ".openclaw/credentials/token.json",
    ".openclaw/workspace_evil/shot.png",
    ".openclaw/workspace-missing/shot.png",
    ".ssh/id_rsa",
    "Desktop/../.ssh/id_rsa",
    "Desktop2/shot.png",
    "notes.png",
    "",
  ])("keeps ~/%s outside the extra roots", async (rel) => {
    await expectRejected(path.join(home, rel), []);
  });

  it("ignores bindings that point at the home folder or a filesystem root", async () => {
    await writeBindings({
      home: { root: home },
      fsRoot: { root: path.parse(home).root },
      bad: { root: 42 },
      none: null,
    });
    await expectRejected(path.join(home, "notes.png"), []);
    await expectRejected(path.join(path.dirname(home), "outside.png"), []);
  });

  it("ignores a malformed bindings file", async () => {
    await fs.writeFile(path.join(stateRoot, "project-scope", "bindings.json"), "{not json");
    await expectRejected(path.join(path.dirname(home), "projects", "shop", "shot.png"), []);
  });

  it("keeps paths outside every root rejected", async () => {
    await expectRejected(path.join(path.dirname(home), "elsewhere", "shot.png"), []);
    await expectRejected(path.join(path.dirname(home), "elsewhere", "shot.png"), undefined);
  });
});
