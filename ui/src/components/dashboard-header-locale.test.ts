/* @vitest-environment jsdom */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { i18n } from "../i18n/index.ts";
import "./dashboard-header.ts";

vi.mock("../local-storage.ts", () => ({ getSafeLocalStorage: () => null }));

type Header = HTMLElement & {
  routeId?: "overview";
  routeLabelOverride: string | null;
  agentLabel: string;
  overviewHref: string;
  updateComplete: Promise<boolean>;
};

async function mountHeader(override: string | null = null) {
  const header = document.createElement("dashboard-header") as Header;
  header.routeId = "overview";
  header.routeLabelOverride = override;
  header.agentLabel = "示例";
  header.overviewHref = "#overview";
  document.body.append(header);
  await header.updateComplete;
  return header;
}

function current(header: Header) {
  return header.querySelector(".dashboard-header__breadcrumb-current")?.textContent;
}

describe("dashboard breadcrumb locale", () => {
  beforeEach(async () => {
    await i18n.setLocale("en");
  });

  afterEach(async () => {
    document.body.querySelectorAll("dashboard-header").forEach((header) => header.remove());
    await i18n.setLocale("en");
  });

  it.each([null, "  "])(
    "updates a route title after a lazy locale arrives (override %j)",
    async (override) => {
      const header = await mountHeader(override);
      const link = header.querySelector(".dashboard-header__breadcrumb-link");
      expect(current(header)).toBe("Overview");

      await i18n.setLocale("zh-CN");
      await header.updateComplete;
      expect(current(header)).toBe("概览");
      expect(header.querySelector(".dashboard-header__breadcrumb-link")).toBe(link);
      expect(link?.getAttribute("href")).toBe("#overview");
      expect(
        header.querySelector(".dashboard-header__breadcrumb-context")?.textContent?.trim(),
      ).toBe("示例");

      await i18n.setLocale("en");
      await header.updateComplete;
      expect(current(header)).toBe("Overview");
    },
  );

  it("preserves a subsection label and uses the active locale when the override clears", async () => {
    const header = await mountHeader("  静态专题  ");
    await i18n.setLocale("zh-CN");
    await header.updateComplete;
    expect(current(header)).toBe("静态专题");
    header.routeLabelOverride = null;
    await header.updateComplete;
    expect(current(header)).toBe("概览");
  });

  it("updates only the connected header when two mounts share a locale", async () => {
    const detached = await mountHeader();
    const active = await mountHeader();
    detached.remove();
    await i18n.setLocale("zh-CN");
    await Promise.all([detached.updateComplete, active.updateComplete]);
    expect(current(detached)).toBe("Overview");
    expect(current(active)).toBe("概览");
  });
});
