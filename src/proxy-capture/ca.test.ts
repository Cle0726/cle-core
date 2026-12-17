// Proxy capture CA tests cover cert reuse and missing-openssl failure paths.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const resolveSystemBin = vi.hoisted(() => vi.fn());
vi.mock("../infra/resolve-system-bin.js", () => ({ resolveSystemBin }));

import { ensureDebugProxyCa } from "./ca.js";

describe("ensureDebugProxyCa", () => {
  let tmp: string;

  beforeEach(() => {
    tmp = fs.mkdtempSync(path.join(os.tmpdir(), "g26-ca-"));
    resolveSystemBin.mockReset();
  });

  afterEach(() => {
    fs.rmSync(tmp, { recursive: true, force: true });
  });

  it("reuses existing cert and key without invoking openssl", async () => {
    const certDir = path.join(tmp, "certs");
    fs.mkdirSync(certDir, { recursive: true });
    fs.writeFileSync(path.join(certDir, "root-ca.pem"), "cert");
    fs.writeFileSync(path.join(certDir, "root-ca-key.pem"), "key");

    const result = await ensureDebugProxyCa(certDir);

    expect(result).toEqual({
      certPath: path.join(certDir, "root-ca.pem"),
      keyPath: path.join(certDir, "root-ca-key.pem"),
    });
    expect(resolveSystemBin).not.toHaveBeenCalled();
  });

  it("creates the cert dir and throws when openssl is unavailable", async () => {
    const certDir = path.join(tmp, "nested", "certs");
    resolveSystemBin.mockReturnValue(null);

    await expect(ensureDebugProxyCa(certDir)).rejects.toThrow(/openssl is required/);
    expect(fs.existsSync(certDir)).toBe(true);
  });

  it("regenerates when only one of cert/key exists", async () => {
    const certDir = path.join(tmp, "certs");
    fs.mkdirSync(certDir, { recursive: true });
    fs.writeFileSync(path.join(certDir, "root-ca.pem"), "cert");
    resolveSystemBin.mockReturnValue(null);

    await expect(ensureDebugProxyCa(certDir)).rejects.toThrow(/openssl is required/);
    expect(resolveSystemBin).toHaveBeenCalledWith("openssl");
  });
});
