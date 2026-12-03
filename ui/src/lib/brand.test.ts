// C.le. brand text tests (Super Pinkie patch apply-brand-text).
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { buildBuiltinChatCommands } from "../../../src/auto-reply/commands-registry.shared.js";
import * as translate from "../i18n/lib/translate.ts";
import { createStorageMock } from "../test-helpers/storage.ts";
import { BRAND_NAME, brandText } from "./brand.ts";
import { buildFallbackSlashCommands } from "./chat/commands.ts";

const here = path.dirname(fileURLToPath(import.meta.url));

describe("C.le. brand text (Super Pinkie patch apply-brand-text)", () => {
  beforeEach(async () => {
    vi.stubGlobal("localStorage", createStorageMock());
    vi.stubGlobal("navigator", { language: "en-US" } as Navigator);
    localStorage.clear();
    await translate.i18n.setLocale("en");
  });

  afterEach(async () => {
    await translate.i18n.setLocale("en");
    vi.unstubAllGlobals();
  });

  it("replaces standalone OpenClaw words only", () => {
    expect(BRAND_NAME).toBe("C.le.");
    expect(brandText("OpenClaw mobile")).toBe("C.le. mobile");
    expect(brandText("Owned by OpenClaw.")).toBe("Owned by C.le.");
    expect(brandText("Restart OpenClaw. Now")).toBe("Restart C.le. Now");
    expect(brandText("Offizielle mobile OpenClaw-Apps")).toBe("Offizielle mobile C.le.-Apps");
    expect(brandText("OpenClawKit openclaw.json")).toBe("OpenClawKit openclaw.json");
    expect(brandText("no brand here")).toBe("no brand here");
  });

  it("shows the brand name in English and generated locale copy", async () => {
    expect(translate.t("nodes.pairing.title")).toBe("C.le. mobile");
    expect(translate.t("worktrees.subtitle")).toBe("Isolated repository checkouts owned by C.le.");
    await translate.i18n.setLocale("zh-CN");
    expect(translate.t("nodes.pairing.title")).toBe("C.le. 移动版");
  });

  it("leaves user data passed as params untouched", () => {
    expect(translate.t("overview.stats.cronNext", { time: "OpenClaw" })).toBe("Next wake OpenClaw");
  });

  it("brands slash command copy in the Control UI but not in the shared registry", () => {
    const commands = buildFallbackSlashCommands();
    expect(commands.find((command) => command.key === "mcp")?.description).toBe(
      "Show or set C.le. MCP servers.",
    );
    expect(commands.find((command) => command.key === "restart")?.description).toBe(
      "Restart C.le.",
    );
    const registry = buildBuiltinChatCommands();
    expect(registry.find((command) => command.key === "mcp")?.description).toBe(
      "Show or set OpenClaw MCP servers.",
    );
    expect(registry.find((command) => command.key === "restart")?.description).toBe(
      "Restart OpenClaw.",
    );
  });

  it("titles service worker notifications with the brand name", () => {
    const sw = fs.readFileSync(path.join(here, "../../public/sw.js"), "utf8");
    expect(sw).not.toContain("OpenClaw");
    expect(sw).toContain('data.title || "C.le."');
  });
});
