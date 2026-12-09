// Custom command config tests cover name normalization and validation issues.
import { describe, expect, it } from "vitest";
import {
  normalizeCommandDescription,
  normalizeSlashCommandName,
  resolveCustomCommands,
} from "./custom-command-config.js";

const config = {
  label: "Test",
  pattern: /^[a-z0-9_]{1,32}$/,
  patternDescription: "a-z, 0-9, _",
};

describe("normalizeSlashCommandName", () => {
  it("strips one leading slash, lowercases, and maps dashes to underscores", () => {
    expect(normalizeSlashCommandName(" /My-Command ")).toBe("my_command");
    expect(normalizeSlashCommandName("plain")).toBe("plain");
  });

  it("returns empty for blank input", () => {
    expect(normalizeSlashCommandName("   ")).toBe("");
    expect(normalizeSlashCommandName("")).toBe("");
  });
});

describe("normalizeCommandDescription", () => {
  it("trims without altering wording", () => {
    expect(normalizeCommandDescription("  Do The Thing  ")).toBe("Do The Thing");
  });
});

describe("resolveCustomCommands", () => {
  it("resolves valid commands with normalized names", () => {
    const out = resolveCustomCommands({
      commands: [{ command: "/Deploy-Now", description: " ship it " }],
      config,
    });
    expect(out).toEqual({
      commands: [{ command: "deploy_now", description: "ship it" }],
      issues: [],
    });
  });

  it("returns nothing for missing or non-array input", () => {
    expect(resolveCustomCommands({ commands: null, config })).toEqual({ commands: [], issues: [] });
    expect(resolveCustomCommands({ config })).toEqual({ commands: [], issues: [] });
  });

  it("reports missing names, invalid patterns, and missing descriptions with indexes", () => {
    const out = resolveCustomCommands({
      commands: [
        { command: "", description: "x" },
        { command: "bad name!", description: "x" },
        { command: "ok", description: "  " },
        null as never,
      ],
      config,
    });
    expect(out.commands).toEqual([]);
    expect(out.issues).toEqual([
      { index: 0, field: "command", message: "Test custom command is missing a command name." },
      {
        index: 1,
        field: "command",
        message: 'Test custom command "/bad name!" is invalid (a-z, 0-9, _).',
      },
      {
        index: 2,
        field: "description",
        message: 'Test custom command "/ok" is missing a description.',
      },
      { index: 3, field: "command", message: "Test custom command is missing a command name." },
    ]);
  });

  it("flags reserved and duplicate commands, honoring the check toggles", () => {
    const commands = [
      { command: "help", description: "d" },
      { command: "a", description: "d" },
      { command: "A", description: "d" },
    ];
    const reservedCommands = new Set(["help"]);
    const strict = resolveCustomCommands({ commands, reservedCommands, config });
    expect(strict.commands).toEqual([{ command: "a", description: "d" }]);
    expect(strict.issues.map((i) => i.message)).toEqual([
      'Test custom command "/help" conflicts with a native command.',
      'Test custom command "/a" is duplicated.',
    ]);

    const lax = resolveCustomCommands({
      commands,
      reservedCommands,
      checkReserved: false,
      checkDuplicates: false,
      config,
    });
    expect(lax.issues).toEqual([]);
    expect(lax.commands.map((c) => c.command)).toEqual(["help", "a", "a"]);
  });

  it("uses a custom prefix in messages", () => {
    const out = resolveCustomCommands({
      commands: [{ command: "x y", description: "d" }],
      config: { ...config, prefix: "!" },
    });
    expect(out.issues[0]?.message).toContain('"!x y"');
  });

  it("does not consume a name when the description is missing", () => {
    const out = resolveCustomCommands({
      commands: [
        { command: "a", description: "" },
        { command: "a", description: "ok" },
      ],
      config,
    });
    expect(out.commands).toEqual([{ command: "a", description: "ok" }]);
    expect(out.issues).toHaveLength(1);
  });
});
