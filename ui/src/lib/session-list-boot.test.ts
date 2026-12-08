/* @vitest-environment jsdom */

import { describe, expect, it } from "vitest";
import { installSessionListBridge, type PinkieSessionListBridge } from "./session-list-boot.ts";
import {
  buildTree,
  dateGroup,
  dateLabel,
  nextSelection,
  recentPage,
  searchRanges,
  sessionStatus,
} from "./session-list-tree.ts";
import { isBadTitle } from "./session-titles.ts";

describe("installSessionListBridge", () => {
  it("installs a frozen object on window.PinkieSessionList", () => {
    const target: Record<string, unknown> = {};
    expect(installSessionListBridge(target)).toBe(true);
    const bridge = target.PinkieSessionList as PinkieSessionListBridge;
    expect(Object.isFrozen(bridge)).toBe(true);
  });

  it("re-exports the already-tested pure functions by reference, not by duplicating logic", () => {
    const target: Record<string, unknown> = {};
    installSessionListBridge(target);
    const bridge = target.PinkieSessionList as PinkieSessionListBridge;
    expect(bridge.buildTree).toBe(buildTree);
    expect(bridge.recentPage).toBe(recentPage);
    expect(bridge.sessionStatus).toBe(sessionStatus);
    expect(bridge.dateGroup).toBe(dateGroup);
    expect(bridge.dateLabel).toBe(dateLabel);
    expect(bridge.searchRanges).toBe(searchRanges);
    expect(bridge.nextSelection).toBe(nextSelection);
    expect(bridge.isBadTitle).toBe(isBadTitle);
  });

  it("preserves sibling top-level window.Pinkie* keys", () => {
    const target: Record<string, unknown> = { PinkieIcons: { names: ["a"] } };
    installSessionListBridge(target);
    expect(target.PinkieIcons).toEqual({ names: ["a"] });
  });

  it("never overwrites a foreign existing PinkieSessionList bridge", () => {
    const existing = { render: () => "legacy" };
    const target: Record<string, unknown> = { PinkieSessionList: existing };
    expect(installSessionListBridge(target)).toBe(false);
    expect(target.PinkieSessionList).toBe(existing);
  });

  it("leaves the DOM/gateway-coupled members as documented no-ops", () => {
    const target: Record<string, unknown> = {};
    installSessionListBridge(target);
    const bridge = target.PinkieSessionList as PinkieSessionListBridge;
    expect(bridge.handleLinkClick()).toBe(false);
    expect(bridge.render()).toBeUndefined();
    expect(bridge.invalidate()).toBeUndefined();
    expect(bridge.viewChildren()).toBeUndefined();
    expect(bridge.beginRename()).toBeUndefined();
    return bridge.chooseFolder().then((result) => {
      expect(result).toBeNull();
    });
  });
});
