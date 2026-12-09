// Default account warning tests cover shared warning text builders.
import { describe, expect, it } from "vitest";
import {
  formatChannelAccountsDefaultPath,
  formatSetExplicitDefaultInstruction,
  formatSetExplicitDefaultToConfiguredInstruction,
} from "./default-account-warnings.js";

describe("default account warnings", () => {
  it("formats the accounts.default path", () => {
    expect(formatChannelAccountsDefaultPath("telegram")).toBe("channels.telegram.accounts.default");
  });

  it("formats the explicit default instruction", () => {
    expect(formatSetExplicitDefaultInstruction("discord")).toBe(
      "Set channels.discord.defaultAccount or add channels.discord.accounts.default",
    );
  });

  it("formats the configured-accounts instruction", () => {
    expect(formatSetExplicitDefaultToConfiguredInstruction({ channelKey: "slack" })).toBe(
      "Set channels.slack.defaultAccount to one of these accounts, or add channels.slack.accounts.default",
    );
  });
});
