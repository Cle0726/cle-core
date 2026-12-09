import { render } from "lit";
import { afterEach, describe, expect, it } from "vitest";
import {
  ROUNDTABLE_ENTRY_ARIA_LABEL,
  ROUNDTABLE_ENTRY_HREF,
  ROUNDTABLE_ENTRY_ID,
  ROUNDTABLE_ENTRY_LABEL_TEXT,
  ROUNDTABLE_ENTRY_TITLE,
} from "../../lib/entry-routes/index.ts";
import {
  renderSessionWorkspaceRail,
  type SessionWorkspaceProps,
} from "./components/chat-session-workspace.ts";
import {
  ROUNDTABLE_ENTRY_ASSET,
  ROUNDTABLE_ENTRY_STYLE_ID,
  syncWorkspaceRailEntries,
  workspaceRailAssetPath,
} from "./workspace-rail-entries.ts";

const noop = () => {};

function workspaceProps(collapsed: boolean): SessionWorkspaceProps {
  return {
    collapsed,
    sessionKey: "agent:main:main",
    list: null,
    loading: false,
    error: null,
    activeId: null,
    onToggleCollapsed: noop,
    onRefresh: noop,
    onBrowsePath: noop,
    onCopyPath: noop,
    onOpenFile: noop,
    onSearch: noop,
    onOpenArtifact: noop,
  };
}

function addRail(): HTMLElement {
  const rail = document.createElement("aside");
  rail.className = "chat-workspace-rail chat-workspace-rail--collapsed";
  document.body.append(rail);
  return rail;
}

const flush = () => Promise.resolve();

afterEach(() => {
  document.body.innerHTML = "";
  document.getElementById(ROUNDTABLE_ENTRY_STYLE_ID)?.remove();
  document.documentElement.removeAttribute("data-laolao-mode");
});

describe("workspaceRailAssetPath", () => {
  it("resolves root assets without a base path", () => {
    expect(workspaceRailAssetPath(ROUNDTABLE_ENTRY_ASSET, "/chat")).toBe(
      "/laolao-roundtable-entry-v2-clean.png",
    );
  });

  it("keeps the control-ui base path on nested routes", () => {
    expect(workspaceRailAssetPath(ROUNDTABLE_ENTRY_ASSET, "/openclaw/chat")).toBe(
      "/openclaw/laolao-roundtable-entry-v2-clean.png",
    );
  });
});

describe("syncWorkspaceRailEntries", () => {
  it("mounts the roundtable link as the last child of the rail, like the legacy script", () => {
    const rail = addRail();
    rail.append(document.createElement("button"));

    syncWorkspaceRailEntries();

    const link = document.getElementById(ROUNDTABLE_ENTRY_ID) as HTMLAnchorElement;
    expect(link.parentElement).toBe(rail);
    expect(rail.lastElementChild).toBe(link);
    expect(link.href).toBe(ROUNDTABLE_ENTRY_HREF);
    expect(link.title).toBe(ROUNDTABLE_ENTRY_TITLE);
    expect(link.getAttribute("aria-label")).toBe(ROUNDTABLE_ENTRY_ARIA_LABEL);
    expect(link.querySelector("span")?.textContent).toBe(ROUNDTABLE_ENTRY_LABEL_TEXT);
    expect(link.querySelector("img")?.getAttribute("src")).toBe(
      "/laolao-roundtable-entry-v2-clean.png",
    );
  });

  it("injects the entry style once and reuses the mounted link", () => {
    addRail();
    syncWorkspaceRailEntries();
    const first = document.getElementById(ROUNDTABLE_ENTRY_ID);
    syncWorkspaceRailEntries();

    expect(document.getElementById(ROUNDTABLE_ENTRY_ID)).toBe(first);
    expect(document.querySelectorAll(`#${ROUNDTABLE_ENTRY_STYLE_ID}`)).toHaveLength(1);
    expect(document.getElementById(ROUNDTABLE_ENTRY_STYLE_ID)?.textContent).toContain(
      `#${ROUNDTABLE_ENTRY_ID}`,
    );
  });

  it("follows the first rail on the page", () => {
    const later = addRail();
    syncWorkspaceRailEntries();
    expect(document.getElementById(ROUNDTABLE_ENTRY_ID)?.parentElement).toBe(later);

    const first = addRail();
    document.body.prepend(first);
    syncWorkspaceRailEntries();

    expect(document.getElementById(ROUNDTABLE_ENTRY_ID)?.parentElement).toBe(first);
    expect(document.querySelectorAll(`#${ROUNDTABLE_ENTRY_ID}`)).toHaveLength(1);
  });

  it("removes a leftover link when no rail is rendered", () => {
    const rail = addRail();
    syncWorkspaceRailEntries();
    const link = document.getElementById(ROUNDTABLE_ENTRY_ID);
    expect(link).not.toBeNull();
    document.body.append(link as HTMLElement);
    rail.remove();

    syncWorkspaceRailEntries();

    expect(document.getElementById(ROUNDTABLE_ENTRY_ID)).toBeNull();
  });

  it("does not mount in Metre mode", () => {
    document.documentElement.setAttribute("data-laolao-mode", "metre");
    addRail();

    syncWorkspaceRailEntries();

    expect(document.getElementById(ROUNDTABLE_ENTRY_ID)).toBeNull();
    expect(document.getElementById(ROUNDTABLE_ENTRY_STYLE_ID)).toBeNull();
  });
});

describe("renderSessionWorkspaceRail roundtable wiring", () => {
  it("mounts the link after the rail renders and keeps it across collapse/expand", async () => {
    const host = document.createElement("div");
    document.body.append(host);

    render(renderSessionWorkspaceRail(workspaceProps(true)), host);
    await flush();
    const collapsed = host.querySelector(".chat-workspace-rail--collapsed");
    expect(collapsed?.lastElementChild?.id).toBe(ROUNDTABLE_ENTRY_ID);

    render(renderSessionWorkspaceRail(workspaceProps(false)), host);
    await flush();
    const expanded = host.querySelector(
      ".chat-workspace-rail:not(.chat-workspace-rail--collapsed)",
    );
    expect(expanded).not.toBeNull();
    expect(document.getElementById(ROUNDTABLE_ENTRY_ID)?.parentElement).toBe(expanded);
    expect(document.querySelectorAll(`#${ROUNDTABLE_ENTRY_ID}`)).toHaveLength(1);

    render(renderSessionWorkspaceRail(workspaceProps(false)), host);
    await flush();
    expect(expanded?.lastElementChild?.id).toBe(ROUNDTABLE_ENTRY_ID);
  });

  it("drops the link together with the rail", async () => {
    const host = document.createElement("div");
    document.body.append(host);

    render(renderSessionWorkspaceRail(workspaceProps(true)), host);
    await flush();
    expect(document.getElementById(ROUNDTABLE_ENTRY_ID)).not.toBeNull();

    render(renderSessionWorkspaceRail(undefined), host);
    await flush();
    expect(document.getElementById(ROUNDTABLE_ENTRY_ID)).toBeNull();
  });
});
