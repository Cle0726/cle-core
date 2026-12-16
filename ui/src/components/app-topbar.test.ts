import { afterEach, describe, expect, it } from "vitest";
import { i18n } from "../i18n/index.ts";
import "./app-topbar.ts";

type TopbarElement = HTMLElement & { navDrawerOpen: boolean; updateComplete: Promise<boolean> };

async function mountTopbar(): Promise<TopbarElement> {
  const el = document.createElement("openclaw-app-topbar") as TopbarElement;
  document.body.append(el);
  await el.updateComplete;
  return el;
}

function toggleLabel(el: HTMLElement): string | null {
  return el.querySelector(".topbar-nav-toggle")?.getAttribute("aria-label") ?? null;
}

describe("app-topbar locale", () => {
  afterEach(async () => {
    document.body.replaceChildren();
    await i18n.setLocale("en");
  });

  it("relabels the drawer toggle when a locale loads after the first render", async () => {
    await i18n.setLocale("en");
    const el = await mountTopbar();
    expect(toggleLabel(el)).toBe("Expand sidebar");

    // No prop changes: only the locale arrives, as the lazy zh-CN chunk does at startup.
    await i18n.setLocale("zh-CN");
    await el.updateComplete;
    expect(toggleLabel(el)).toBe("展开侧边栏");

    el.navDrawerOpen = true;
    await el.updateComplete;
    expect(toggleLabel(el)).toBe(i18n.t("nav.collapse"));
    expect(toggleLabel(el)).not.toBe("Collapse sidebar");
  });

  it("stops following locale changes once disconnected", async () => {
    await i18n.setLocale("en");
    const el = await mountTopbar();
    el.remove();
    await i18n.setLocale("zh-CN");
    await el.updateComplete;
    expect(toggleLabel(el)).toBe("Expand sidebar");
  });
});
