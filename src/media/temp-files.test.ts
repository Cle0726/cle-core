// Temp file helper tests cover best-effort cleanup behavior.
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { unlinkIfExists } from "./temp-files.js";

describe("unlinkIfExists", () => {
  it("ignores empty paths", async () => {
    await expect(unlinkIfExists(undefined)).resolves.toBeUndefined();
    await expect(unlinkIfExists(null)).resolves.toBeUndefined();
    await expect(unlinkIfExists("")).resolves.toBeUndefined();
  });

  it("removes an existing file", async () => {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), "temp-files-"));
    const file = path.join(dir, "a.bin");
    await fs.writeFile(file, "x");
    await unlinkIfExists(file);
    await expect(fs.stat(file)).rejects.toThrow();
    await fs.rm(dir, { recursive: true, force: true });
  });

  it("does not throw for missing files", async () => {
    const missing = path.join(os.tmpdir(), "temp-files-missing-" + Date.now());
    await expect(unlinkIfExists(missing)).resolves.toBeUndefined();
  });
});
