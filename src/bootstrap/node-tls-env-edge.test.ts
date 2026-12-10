// Edge-case tests for Node CA env resolution: fallbacks, blank values, platform gating.
import { describe, expect, it } from "vitest";
import {
  isNodeVersionManagerRuntime,
  resolveAutoNodeExtraCaCerts,
  resolveLinuxSystemCaBundle,
} from "./node-extra-ca-certs.js";
import { resolveNodeStartupTlsEnvironment } from "./node-startup-env.js";

const DEBIAN = "/etc/ssl/certs/ca-certificates.crt";
const FEDORA = "/etc/pki/tls/certs/ca-bundle.crt";
const GENERIC = "/etc/ssl/ca-bundle.pem";
const NVM_NODE = "/home/u/.nvm/versions/node/v22/bin/node";

function allowOnly(...paths: string[]) {
  return (candidate: string) => {
    if (!paths.includes(candidate)) {
      throw new Error("ENOENT");
    }
  };
}

function denyAll() {
  throw new Error("ENOENT");
}

describe("resolveLinuxSystemCaBundle edge cases", () => {
  it("prefers the Debian bundle when several candidates are readable", () => {
    expect(
      resolveLinuxSystemCaBundle({
        platform: "linux",
        accessSync: allowOnly(DEBIAN, FEDORA, GENERIC),
      }),
    ).toBe(DEBIAN);
  });

  it("falls back to the Fedora bundle, then the generic bundle", () => {
    expect(
      resolveLinuxSystemCaBundle({ platform: "linux", accessSync: allowOnly(FEDORA, GENERIC) }),
    ).toBe(FEDORA);
    expect(resolveLinuxSystemCaBundle({ platform: "linux", accessSync: allowOnly(GENERIC) })).toBe(
      GENERIC,
    );
  });

  it("returns undefined when no candidate is readable", () => {
    expect(resolveLinuxSystemCaBundle({ platform: "linux", accessSync: denyAll })).toBeUndefined();
  });

  it.each(["darwin", "win32", "freebsd"] as const)("returns undefined on %s", (platform) => {
    expect(resolveLinuxSystemCaBundle({ platform, accessSync: allowOnly(DEBIAN) })).toBeUndefined();
  });
});

describe("isNodeVersionManagerRuntime edge cases", () => {
  it("ignores a blank NVM_DIR", () => {
    expect(isNodeVersionManagerRuntime({ NVM_DIR: "   " }, "/usr/bin/node")).toBe(false);
    expect(isNodeVersionManagerRuntime({ NVM_DIR: "" }, "/usr/bin/node")).toBe(false);
  });

  it("treats a non-blank NVM_DIR as version-managed regardless of execPath", () => {
    expect(isNodeVersionManagerRuntime({ NVM_DIR: "/home/u/.nvm" }, "/usr/bin/node")).toBe(true);
  });

  it("requires the marker to be a full path segment", () => {
    expect(isNodeVersionManagerRuntime({}, "/opt/nvm-tools/bin/node")).toBe(false);
    expect(isNodeVersionManagerRuntime({}, "/usr/local/bin/node")).toBe(false);
  });
});

describe("resolveAutoNodeExtraCaCerts edge cases", () => {
  it("treats a blank NODE_EXTRA_CA_CERTS as unset", () => {
    expect(
      resolveAutoNodeExtraCaCerts({
        env: { NODE_EXTRA_CA_CERTS: "  " },
        platform: "linux",
        execPath: NVM_NODE,
        accessSync: allowOnly(DEBIAN),
      }),
    ).toBe(DEBIAN);
  });

  it("returns undefined on non-linux platforms even for nvm node", () => {
    expect(
      resolveAutoNodeExtraCaCerts({
        env: {},
        platform: "darwin",
        execPath: NVM_NODE,
        accessSync: allowOnly(DEBIAN),
      }),
    ).toBeUndefined();
  });

  it("returns undefined when nvm node has no readable bundle", () => {
    expect(
      resolveAutoNodeExtraCaCerts({
        env: {},
        platform: "linux",
        execPath: NVM_NODE,
        accessSync: denyAll,
      }),
    ).toBeUndefined();
  });
});

describe("resolveNodeStartupTlsEnvironment edge cases", () => {
  it("returns undefined for both values on plain Linux node", () => {
    expect(
      resolveNodeStartupTlsEnvironment({
        env: {},
        platform: "linux",
        execPath: "/usr/bin/node",
        accessSync: allowOnly(DEBIAN),
      }),
    ).toEqual({ NODE_EXTRA_CA_CERTS: undefined, NODE_USE_SYSTEM_CA: undefined });
  });

  it("returns undefined for both values on win32", () => {
    expect(resolveNodeStartupTlsEnvironment({ env: {}, platform: "win32" })).toEqual({
      NODE_EXTRA_CA_CERTS: undefined,
      NODE_USE_SYSTEM_CA: undefined,
    });
  });

  it("preserves an empty-string NODE_EXTRA_CA_CERTS instead of auto-resolving", () => {
    const out = resolveNodeStartupTlsEnvironment({
      env: { NODE_EXTRA_CA_CERTS: "" },
      platform: "linux",
      execPath: NVM_NODE,
      accessSync: allowOnly(DEBIAN),
    });
    expect(out.NODE_EXTRA_CA_CERTS).toBe("");
  });

  it("preserves a user NODE_USE_SYSTEM_CA on darwin", () => {
    const out = resolveNodeStartupTlsEnvironment({
      env: { NODE_USE_SYSTEM_CA: "0" },
      platform: "darwin",
    });
    expect(out.NODE_USE_SYSTEM_CA).toBe("0");
    expect(out.NODE_EXTRA_CA_CERTS).toBe("/etc/ssl/cert.pem");
  });

  it("does not set darwin defaults on Linux", () => {
    const out = resolveNodeStartupTlsEnvironment({
      env: {},
      platform: "linux",
      execPath: NVM_NODE,
      accessSync: allowOnly(FEDORA),
    });
    expect(out).toEqual({ NODE_EXTRA_CA_CERTS: FEDORA, NODE_USE_SYSTEM_CA: undefined });
  });
});
