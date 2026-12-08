import { describe, expect, it } from "vitest";
import {
  normalizeCommandDescription,
  normalizeSlashCommandName,
  resolveCustomCommands,
  type CustomCommandConfig,
} from "./custom-command-config.js";

const config: CustomCommandConfig = {
  label: "Test",
  pattern: /^[a-z0-9_]{1,32}$/,
  patternDescription: "use a-z, 0-9, underscore",
};

describe("normalizeSlashCommandName", () => {
  it("strips the leading slash, lowercases and converts hyphens", () => {
    expect(normalizeSlashCommandName(" /Foo-Bar ")).toBe("foo_bar");
    expect(normalizeSlashCommandName("plain")).toBe("plain");
  });

  it("returns empty for blank input", () => {
    expect(normalizeSlashCommandName("   ")).toBe("");
    expect(normalizeSlashCommandName("")).toBe("");
  });
});

describe("normalizeCommandDescription", () => {
  it("only trims", () => {
    expect(normalizeCommandDescription("  Do Thing  ")).toBe("Do Thing");
  });
});

describe("resolveCustomCommands", () => {
  it("resolves valid commands", () => {
    expect(
      resolveCustomCommands({
        commands: [{ command: "/Run-It", description: " Run it " }],
        config,
      }),
    ).toEqual({ commands: [{ command: "run_it", description: "Run it" }], issues: [] });
  });

  it("treats missing or non-array commands as empty", () => {
    expect(resolveCustomCommands({ commands: null, config })).toEqual({ commands: [], issues: [] });
    expect(resolveCustomCommands({ config })).toEqual({ commands: [], issues: [] });
  });

  it("reports missing names, invalid patterns and missing descriptions", () => {
    const result = resolveCustomCommands({
      commands: [
        { command: "", description: "x" },
        { command: "bad name", description: "x" },
        { command: "ok", description: "  " },
      ],
      config,
    });
    expect(result.commands).toEqual([]);
    expect(result.issues).toEqual([
      { index: 0, field: "command", message: "Test custom command is missing a command name." },
      {
        index: 1,
        field: "command",
        message: 'Test custom command "/bad name" is invalid (use a-z, 0-9, underscore).',
      },
      {
        index: 2,
        field: "description",
        message: 'Test custom command "/ok" is missing a description.',
      },
    ]);
  });

  it("flags reserved and duplicate commands", () => {
    const result = resolveCustomCommands({
      commands: [
        { command: "help", description: "x" },
        { command: "a", description: "x" },
        { command: "A", description: "y" },
      ],
      reservedCommands: new Set(["help"]),
      config,
    });
    expect(result.commands).toEqual([{ command: "a", description: "x" }]);
    expect(result.issues.map((i) => i.message)).toEqual([
      'Test custom command "/help" conflicts with a native command.',
      'Test custom command "/a" is duplicated.',
    ]);
  });

  it("allows reserved and duplicate commands when checks are disabled", () => {
    const result = resolveCustomCommands({
      commands: [
        { command: "help", description: "x" },
        { command: "help", description: "y" },
      ],
      reservedCommands: new Set(["help"]),
      checkReserved: false,
      checkDuplicates: false,
      config,
    });
    expect(result.issues).toEqual([]);
    expect(result.commands).toHaveLength(2);
  });

  it("uses a custom prefix in messages and tolerates null entries", () => {
    const result = resolveCustomCommands({
      commands: [{ command: "BAD!", description: "x" }, null as never],
      config: { ...config, prefix: "!" },
    });
    expect(result.issues[0]?.message).toBe(
      'Test custom command "!bad!" is invalid (use a-z, 0-9, underscore).',
    );
    expect(result.issues[1]).toMatchObject({ index: 1, field: "command" });
  });
});
