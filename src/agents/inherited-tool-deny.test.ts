/** Tests inherited tool allow/deny normalization and ACP compatibility checks. */
import { describe, expect, it } from "vitest";
import {
  findAcpUnsupportedInheritedToolAllow,
  findAcpUnsupportedInheritedToolDeny,
  formatAcpInheritedToolAllowError,
  formatAcpInheritedToolDenyError,
  inheritedToolAllowPatch,
  inheritedToolDenyPatch,
  normalizeInheritedToolAllowlist,
  normalizeInheritedToolDenylist,
} from "./inherited-tool-deny.js";

describe("normalizeInheritedToolDenylist", () => {
  it("returns [] for non-arrays", () => {
    expect(normalizeInheritedToolDenylist(undefined)).toEqual([]);
    expect(normalizeInheritedToolDenylist("exec")).toEqual([]);
    expect(normalizeInheritedToolDenylist({})).toEqual([]);
  });

  it("lowercases, resolves aliases, drops non-strings/blanks and dedupes", () => {
    expect(
      normalizeInheritedToolDenylist(["Bash", "EXEC", "apply-patch", 3, null, "  ", "Read"]),
    ).toEqual(["exec", "apply_patch", "read"]);
  });

  it("allowlist normalizer behaves identically", () => {
    expect(normalizeInheritedToolAllowlist(["Bash", "x", "x"])).toEqual(["exec", "x"]);
  });
});

describe("inherited tool patches", () => {
  it("omits the key when the list normalizes to empty", () => {
    expect(inheritedToolDenyPatch([])).toEqual({});
    expect(inheritedToolDenyPatch(undefined)).toEqual({});
    expect(inheritedToolAllowPatch(["", 1])).toEqual({});
  });

  it("includes normalized lists when non-empty", () => {
    expect(inheritedToolDenyPatch(["Bash"])).toEqual({ inheritedToolDeny: ["exec"] });
    expect(inheritedToolAllowPatch(["READ"])).toEqual({ inheritedToolAllow: ["read"] });
  });
});

describe("findAcpUnsupportedInheritedToolDeny", () => {
  it("returns undefined when nothing is denied", () => {
    expect(findAcpUnsupportedInheritedToolDeny(undefined)).toBeUndefined();
    expect(findAcpUnsupportedInheritedToolDeny([])).toBeUndefined();
  });

  it("returns undefined when denied tools are unrelated to ACP", () => {
    expect(findAcpUnsupportedInheritedToolDeny(["web_search"])).toBeUndefined();
  });

  it("returns the first denied ACP tool in canonical order", () => {
    expect(findAcpUnsupportedInheritedToolDeny(["write", "exec"])).toBe("exec");
    expect(findAcpUnsupportedInheritedToolDeny(["bash"])).toBe("exec");
  });

  it("honors glob deny patterns", () => {
    expect(findAcpUnsupportedInheritedToolDeny(["fs_*"])).toBe("fs_delete");
  });
});

describe("findAcpUnsupportedInheritedToolAllow", () => {
  it("returns undefined for empty or missing allowlists", () => {
    expect(findAcpUnsupportedInheritedToolAllow(undefined)).toBeUndefined();
    expect(findAcpUnsupportedInheritedToolAllow([])).toBeUndefined();
  });

  it("returns the first required tool missing from the allowlist", () => {
    expect(findAcpUnsupportedInheritedToolAllow(["read", "write"])).toBe("edit");
    expect(findAcpUnsupportedInheritedToolAllow(["edit", "exec", "process", "read"])).toBe(
      "apply_patch",
    );
  });

  it("lets a write allow entry cover apply_patch", () => {
    expect(
      findAcpUnsupportedInheritedToolAllow(["edit", "exec", "process", "read", "write"]),
    ).toBeUndefined();
  });

  it("returns undefined when all required tools are allowed", () => {
    expect(
      findAcpUnsupportedInheritedToolAllow([
        "apply_patch",
        "edit",
        "exec",
        "process",
        "read",
        "write",
      ]),
    ).toBeUndefined();
  });

  it("accepts aliases and wildcard allow", () => {
    expect(
      findAcpUnsupportedInheritedToolAllow([
        "apply-patch",
        "edit",
        "bash",
        "process",
        "read",
        "write",
      ]),
    ).toBeUndefined();
    expect(findAcpUnsupportedInheritedToolAllow(["*"])).toBeUndefined();
  });
});

describe("ACP error formatters", () => {
  it("mention the tool and suggest the subagent runtime", () => {
    expect(formatAcpInheritedToolDenyError("exec")).toBe(
      'runtime="acp" is unavailable because the requester denies exec. Use runtime="subagent".',
    );
    expect(formatAcpInheritedToolAllowError("read")).toBe(
      'runtime="acp" is unavailable because the requester does not allow read. Use runtime="subagent".',
    );
  });
});
