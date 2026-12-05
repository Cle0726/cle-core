// apps/metre-web/src/components/permissions/allowlist-store.test.ts
import { describe, expect, it, vi } from "vitest";
import {
  MAX_PATTERN_LENGTH,
  addAllowlistEntry,
  allowlistIsLive,
  allowlistLevelNote,
  entriesOf,
  hasBareStarEntry,
  isBareStarPattern,
  loadAllowlistView,
  removeAllowlistEntry,
  validateNewPattern,
} from "./allowlist-store.js";
import type { ExecApprovalsFile, ExecApprovalsGateway, ExecApprovalsSnapshot } from "./perm-policy.js";

function makeGateway(initialFile: ExecApprovalsFile, initialHash = "h0") {
  let file = initialFile;
  let hash = initialHash;
  const gateway: ExecApprovalsGateway = {
    get: vi.fn(async (): Promise<ExecApprovalsSnapshot> => ({ file, hash })),
    set: vi.fn(async ({ file: nextFile, baseHash }) => {
      if (baseHash !== hash) {
        throw new Error("base hash changed since last load");
      }
      file = nextFile;
      hash = hash + "+1";
      return { file, hash };
    }),
  };
  return { gateway, getFile: () => file };
}

const liveFile: ExecApprovalsFile = { version: 1, agents: { metre: { security: "allowlist", ask: "on-miss" } } };

describe("entriesOf", () => {
  it("returns [] when there is no allowlist", () => {
    expect(entriesOf({ version: 1 })).toEqual([]);
    expect(entriesOf(null)).toEqual([]);
  });

  it("filters out malformed entries (no pattern, non-string pattern, empty/whitespace pattern)", () => {
    const file: ExecApprovalsFile = {
      version: 1,
      agents: {
        metre: {
          allowlist: [
            { pattern: "git" },
            // @ts-expect-error intentionally malformed for the robustness test
            { pattern: 42 },
            { pattern: "   " },
            // @ts-expect-error intentionally malformed for the robustness test
            null,
            { pattern: "npm", argPattern: "install" },
          ],
        },
      },
    };
    expect(entriesOf(file).map((e) => e.pattern)).toEqual(["git", "npm"]);
  });
});

describe("isBareStarPattern / hasBareStarEntry", () => {
  it("a bare '*' with no argPattern is the wildcard", () => {
    expect(isBareStarPattern("*")).toBe(true);
    expect(isBareStarPattern(" * ")).toBe(true);
    expect(isBareStarPattern("*git")).toBe(false);
  });

  it("'*' with an argPattern is NOT the wildcard (only a bare * counts)", () => {
    const file: ExecApprovalsFile = { version: 1, agents: { metre: { allowlist: [{ pattern: "*", argPattern: "install" }] } } };
    expect(hasBareStarEntry(file)).toBe(false);
  });

  it("a genuinely bare '*' entry is detected", () => {
    const file: ExecApprovalsFile = { version: 1, agents: { metre: { allowlist: [{ pattern: "*" }] } } };
    expect(hasBareStarEntry(file)).toBe(true);
  });
});

describe("allowlistIsLive / allowlistLevelNote", () => {
  it("is live only under security=allowlist and ask!=always", () => {
    expect(allowlistIsLive(liveFile)).toBe(true);
    expect(allowlistIsLive({ version: 1, agents: { metre: { security: "full", ask: "off" } } })).toBe(false);
    expect(allowlistIsLive({ version: 1, agents: { metre: { security: "deny", ask: "off" } } })).toBe(false);
    expect(allowlistIsLive({ version: 1, agents: { metre: { security: "allowlist", ask: "always" } } })).toBe(false);
  });

  it("gives the right Chinese note for deny / always-ask / auto(not-live) / live-with-wildcard / live-plain", () => {
    expect(allowlistLevelNote({ version: 1, agents: { metre: { security: "deny", ask: "off" } } })).toContain("不跑命令");
    expect(allowlistLevelNote({ version: 1, agents: { metre: { security: "allowlist", ask: "always" } } })).toContain("每条命令都先问");
    expect(allowlistLevelNote({ version: 1, agents: { metre: { security: "full", ask: "off" } } })).toContain("自动");
    expect(allowlistLevelNote({ version: 1, agents: { metre: { security: "allowlist", ask: "on-miss", allowlist: [{ pattern: "*" }] } } })).toContain("全部命令");
    expect(allowlistLevelNote(liveFile)).toContain("清单外的先问你");
  });
});

describe("validateNewPattern", () => {
  it("rejects empty, newline-containing, overlong, and duplicate patterns", () => {
    expect(validateNewPattern("", [])).not.toBe("");
    expect(validateNewPattern("git\nnpm", [])).not.toBe("");
    expect(validateNewPattern("a".repeat(MAX_PATTERN_LENGTH + 1), [])).not.toBe("");
    expect(validateNewPattern("git", [{ pattern: "git" }])).not.toBe("");
  });

  it("accepts a fresh, reasonable pattern", () => {
    expect(validateNewPattern("pnpm", [{ pattern: "git" }])).toBe("");
  });
});

describe("addAllowlistEntry", () => {
  it("adds a normal pattern directly, with baseHash retry plumbing, and dedupes case-sensitively by trimmed text", async () => {
    const { gateway, getFile } = makeGateway({ version: 1, agents: { metre: { security: "allowlist", ask: "on-miss" } } });
    const outcome = await addAllowlistEntry(gateway, "  pnpm  ");
    expect(outcome.added).toBe(true);
    expect(outcome.needsBareStarConfirm).toBe(false);
    expect(entriesOf(getFile()).map((e) => e.pattern)).toEqual(["pnpm"]);
  });

  it("requires two-step confirmation for a bare '*' and does not write on the first call", async () => {
    const { gateway, getFile } = makeGateway({ version: 1, agents: { metre: { security: "allowlist", ask: "on-miss" } } });
    const first = await addAllowlistEntry(gateway, "*");
    expect(first.added).toBe(false);
    expect(first.needsBareStarConfirm).toBe(true);
    expect(entriesOf(getFile())).toEqual([]);

    const second = await addAllowlistEntry(gateway, "*", { confirmed: true });
    expect(second.added).toBe(true);
    expect(entriesOf(getFile()).map((e) => e.pattern)).toEqual(["*"]);
  });

  it("rejects a duplicate before ever calling gateway.set", async () => {
    const { gateway } = makeGateway({ version: 1, agents: { metre: { allowlist: [{ pattern: "git" }] } } });
    const outcome = await addAllowlistEntry(gateway, "git");
    expect(outcome.added).toBe(false);
    expect(outcome.note).not.toBe("");
    expect(gateway.set).not.toHaveBeenCalled();
  });

  it("preserves security/ask and other agents while adding an entry", async () => {
    const { gateway, getFile } = makeGateway({
      version: 1,
      defaults: { security: "full", ask: "off" },
      agents: { metre: { security: "allowlist", ask: "on-miss" }, codex: { security: "deny" } },
    });
    await addAllowlistEntry(gateway, "git");
    const file = getFile();
    expect(file.agents?.metre?.security).toBe("allowlist");
    expect(file.agents?.codex).toEqual({ security: "deny" });
    expect(file.defaults).toEqual({ security: "full", ask: "off" });
  });
});

describe("removeAllowlistEntry", () => {
  it("removes by pattern text when no id is present", async () => {
    const { gateway, getFile } = makeGateway({ version: 1, agents: { metre: { allowlist: [{ pattern: "git" }, { pattern: "npm" }] } } });
    await removeAllowlistEntry(gateway, { pattern: "git" });
    expect(entriesOf(getFile()).map((e) => e.pattern)).toEqual(["npm"]);
  });

  it("removes by id when present, even if two entries share the same pattern text", async () => {
    const { gateway, getFile } = makeGateway({
      version: 1,
      agents: { metre: { allowlist: [{ id: "a", pattern: "git" }, { id: "b", pattern: "git", argPattern: "push" }] } },
    });
    await removeAllowlistEntry(gateway, { id: "a", pattern: "git" });
    const remaining = entriesOf(getFile());
    expect(remaining).toHaveLength(1);
    expect(remaining[0]?.id).toBe("b");
  });

  it("is idempotent — removing a pattern that is not present does not throw and leaves the list untouched", async () => {
    const { gateway, getFile } = makeGateway({ version: 1, agents: { metre: { allowlist: [{ pattern: "git" }] } } });
    await expect(removeAllowlistEntry(gateway, { pattern: "does-not-exist" })).resolves.toBeUndefined();
    expect(entriesOf(getFile()).map((e) => e.pattern)).toEqual(["git"]);
  });

  it("deletes the allowlist key entirely once the last entry is removed (not an empty array)", async () => {
    const { gateway, getFile } = makeGateway({ version: 1, agents: { metre: { security: "allowlist", allowlist: [{ pattern: "git" }] } } });
    await removeAllowlistEntry(gateway, { pattern: "git" });
    expect(getFile().agents?.metre?.allowlist).toBeUndefined();
  });
});

describe("loadAllowlistView", () => {
  it("combines entries/isLive/hasBareStar/note into one snapshot", async () => {
    const { gateway } = makeGateway({ version: 1, agents: { metre: { security: "allowlist", ask: "on-miss", allowlist: [{ pattern: "git" }] } } });
    const view = await loadAllowlistView(gateway);
    expect(view.entries.map((e) => e.pattern)).toEqual(["git"]);
    expect(view.isLive).toBe(true);
    expect(view.hasBareStar).toBe(false);
    expect(view.note).toContain("清单外的先问你");
  });
});
