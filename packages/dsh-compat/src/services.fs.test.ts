// Tests CompatFsService path confinement, call-scoped workspace access and file operations.
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  callScope,
  CompatFsService,
  FsAccessError,
  UnsupportedHostFeatureError,
} from "./services.js";
import { Context } from "./vendor/cordis/index.js";

let root: string;
let dataDir: string;
let workspace: string;
let svc: CompatFsService;

beforeEach(async () => {
  root = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), "dsh-fs-")));
  dataDir = path.join(root, "data");
  workspace = path.join(root, "ws");
  await fs.mkdir(dataDir, { recursive: true });
  await fs.mkdir(workspace, { recursive: true });
  const ctx = new Context();
  await ctx.plugin(CompatFsService, { dataDir });
  svc = (ctx as unknown as { fs: CompatFsService }).fs;
});

afterEach(async () => {
  await fs.rm(root, { recursive: true, force: true });
});

describe("CompatFsService.resolve", () => {
  it("resolves relative paths against the data directory by default", async () => {
    const target = await svc.resolve("note.txt");
    expect(target).toEqual({
      targetKey: path.join(dataDir, "note.txt"),
      displayPath: path.join(dataDir, "note.txt"),
    });
    expect(svc.processPath(target)).toBe(path.join(dataDir, "note.txt"));
    expect(svc.fileUrl(target)).toBe(pathToFileURL(path.join(dataDir, "note.txt")).href);
  });

  it("refuses paths outside the data directory with FS_PERMISSION_DENIED", async () => {
    await expect(svc.resolve("../outside.txt")).rejects.toBeInstanceOf(FsAccessError);
    await expect(svc.resolve(path.join(root, "outside.txt"))).rejects.toMatchObject({
      code: "FS_PERMISSION_DENIED",
    });
  });

  it("allows the calling agent's workspace only inside a call scope", async () => {
    await expect(svc.resolve(path.join(workspace, "a.txt"))).rejects.toBeInstanceOf(FsAccessError);
    const target = await callScope.run({ workspaceDir: workspace }, () => svc.resolve("a.txt"));
    expect(target.targetKey).toBe(path.join(workspace, "a.txt"));
  });

  it("refuses symlinks that escape the allowed roots", async () => {
    const outside = path.join(root, "secret.txt");
    await fs.writeFile(outside, "s");
    await fs.symlink(outside, path.join(dataDir, "link.txt"));
    await expect(svc.resolve("link.txt")).rejects.toMatchObject({ code: "FS_PERMISSION_DENIED" });
  });

  it("contains reports lexical containment of targets", async () => {
    const parent = await svc.resolve(".");
    const child = await svc.resolve("sub/x.txt");
    expect(svc.contains(parent, child)).toBe(true);
    expect(svc.contains(child, parent)).toBe(false);
  });
});

describe("CompatFsService file operations", () => {
  it("writeText creates then updates, reporting before/after", async () => {
    const target = await svc.resolve("sub/n.txt");
    const created = await svc.writeText(target, "one");
    expect(created).toMatchObject({ operation: "create", before: null, after: "one" });
    const updated = await svc.writeText(target, "two");
    expect(updated).toMatchObject({ operation: "update", before: "one", after: "two" });
    await expect(svc.readText(target)).resolves.toBe("two");
  });

  it("stat reports type and size, and undefined for missing files", async () => {
    const target = await svc.resolve("f.txt");
    await expect(svc.stat(target)).resolves.toBeUndefined();
    await svc.writeText(target, "abc");
    await expect(svc.stat(target)).resolves.toMatchObject({ type: "file", size: 3 });
    await expect(svc.stat(await svc.resolve("."))).resolves.toMatchObject({ type: "directory" });
  });

  it("readBytes enforces the byte limit", async () => {
    const target = await svc.resolve("b.bin");
    await svc.writeText(target, "12345");
    const bytes = await svc.readBytes(target, undefined, 10);
    expect(Array.from(bytes)).toEqual([49, 50, 51, 52, 53]);
    await expect(svc.readBytes(target, undefined, 3)).rejects.toMatchObject({
      code: "FS_TOO_LARGE",
    });
  });

  it("listDir lists entries with types and child targets", async () => {
    await svc.writeText(await svc.resolve("a.txt"), "a");
    await fs.mkdir(path.join(dataDir, "d"));
    const entries = await svc.listDir(await svc.resolve("."));
    const byName = Object.fromEntries(entries.map((e) => [e.name, e]));
    expect(byName["a.txt"]?.type).toBe("file");
    expect(byName["d"]?.type).toBe("directory");
    expect(byName["a.txt"]?.target.targetKey).toBe(path.join(dataDir, "a.txt"));
  });

  it("deleteFile returns the previous content and tolerates missing files", async () => {
    const target = await svc.resolve("gone.txt");
    await svc.writeText(target, "bye");
    await expect(svc.deleteFile(target)).resolves.toEqual({ before: "bye" });
    await expect(svc.deleteFile(target)).resolves.toEqual({ before: null });
  });

  it("re-checks confinement on operations with a hand-built target", async () => {
    const evil = { targetKey: path.join(root, "outside.txt"), displayPath: "x" };
    await expect(svc.readText(evil)).rejects.toBeInstanceOf(FsAccessError);
    await expect(svc.writeText(evil, "x")).rejects.toBeInstanceOf(FsAccessError);
    await expect(svc.deleteFile(evil)).rejects.toBeInstanceOf(FsAccessError);
  });
});

describe("CompatFsService unsupported features", () => {
  it.each([
    "lstat",
    "streamText",
    "readByteRange",
    "editText",
    "patchText",
    "moveFile",
    "watch",
  ] as const)("%s() throws", (method) => {
    expect(() => svc[method]()).toThrow(UnsupportedHostFeatureError);
  });
});
