// Covers the per-path exclusive write gate for the commitments store.
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { runExclusiveCommitmentsStoreWrite } from "./store-writer.js";

describe("runExclusiveCommitmentsStoreWrite", () => {
  const tmpDirs: string[] = [];
  afterEach(async () => {
    await Promise.all(tmpDirs.splice(0).map((d) => fs.rm(d, { recursive: true, force: true })));
  });
  const mkStore = async () => {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), "commitments-writer-"));
    tmpDirs.push(dir);
    return path.join(dir, "nested", "commitments.json");
  };

  it("creates the parent dir and returns the callback result", async () => {
    const storePath = await mkStore();
    const result = await runExclusiveCommitmentsStoreWrite(storePath, async () => "ok");
    expect(result).toBe("ok");
    expect((await fs.stat(path.dirname(storePath))).isDirectory()).toBe(true);
  });

  it("serializes concurrent writes for the same store path", async () => {
    const storePath = await mkStore();
    const events: string[] = [];
    const run = (id: string, ms: number) =>
      runExclusiveCommitmentsStoreWrite(storePath, async () => {
        events.push(`start:${id}`);
        await new Promise<void>((r) => {
          setTimeout(r, ms);
        });
        events.push(`end:${id}`);
      });
    await Promise.all([run("a", 30), run("b", 1)]);
    expect(events).toEqual(["start:a", "end:a", "start:b", "end:b"]);
  });

  it("propagates errors and keeps the queue usable", async () => {
    const storePath = await mkStore();
    await expect(
      runExclusiveCommitmentsStoreWrite(storePath, async () => {
        throw new Error("boom");
      }),
    ).rejects.toThrow("boom");
    await expect(runExclusiveCommitmentsStoreWrite(storePath, async () => 7)).resolves.toBe(7);
  });
});
