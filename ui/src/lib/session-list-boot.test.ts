/* @vitest-environment jsdom */

import { describe, expect, it, vi } from "vitest";
import {
  cardMeasure,
  chooseAnchor,
  forkEntryId,
  manageSummary,
  proposalState,
} from "../pages/chat/session-cards.ts";
import {
  installSessionCardsBridge,
  installSessionListBridge,
  type PinkieSessionCardsBridge,
  type PinkieSessionListBridge,
} from "./session-list-boot.ts";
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
import { attachManagedList } from "./sidebar-publish/managed-list-bridge.ts";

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

  it("bridges live native sidebar even when boot runs first, then detaches", async () => {
    const target: Record<string, unknown> = {};
    installSessionListBridge(target);
    const bridge = target.PinkieSessionList as PinkieSessionListBridge;
    const source = {
      render: vi.fn(),
      handleLinkClick: vi.fn(() => false),
      invalidate: vi.fn(),
      chooseFolder: vi.fn(async () => ({ path: "/fixture" })),
      viewChildren: vi.fn(),
      beginRename: vi.fn(),
    };
    const detach = attachManagedList(source, target);
    bridge.render();
    bridge.invalidate();
    bridge.viewChildren("session");
    bridge.beginRename("session");
    expect(bridge.handleLinkClick()).toBe(false);
    expect(await bridge.chooseFolder("/fixture")).toEqual({ path: "/fixture" });
    expect(source.invalidate).toHaveBeenCalledTimes(2);
    expect(source.viewChildren).toHaveBeenCalledWith("session");
    expect(source.beginRename).toHaveBeenCalledWith("session");
    detach();
    expect(await bridge.chooseFolder()).toBeNull();
    bridge.invalidate();
    expect(source.invalidate).toHaveBeenCalledTimes(2);
  });
});

describe("installSessionCardsBridge", () => {
  const cardsOf = (target: Record<string, unknown>) =>
    target.PinkieSessionCards as PinkieSessionCardsBridge;

  it("publishes the six legacy members, the pure ones by reference", () => {
    const target: Record<string, unknown> = {};
    expect(installSessionCardsBridge(target)).toBe(true);
    const bridge = cardsOf(target);
    expect(Object.keys(bridge).toSorted()).toEqual([
      "cardActions",
      "cardMeasure",
      "chooseAnchor",
      "forkEntryId",
      "manageSummary",
      "proposalState",
    ]);
    expect(Object.isFrozen(bridge)).toBe(true);
    expect(bridge.manageSummary).toBe(manageSummary);
    expect(bridge.proposalState).toBe(proposalState);
    expect(bridge.chooseAnchor).toBe(chooseAnchor);
    expect(bridge.forkEntryId).toBe(forkEntryId);
    expect(bridge.cardMeasure).toBe(cardMeasure);
  });

  it("cardActions reads the clock when called without one, like the legacy paint()", () => {
    const target: Record<string, unknown> = {};
    installSessionCardsBridge(target);
    const { cardActions } = cardsOf(target);
    const offer = { kind: "proposal", state: "pending", initiation: "offer" } as const;
    expect(cardActions({ ...offer, expiresAt: Date.now() + 60_000 })).toEqual([
      ["start", "开新会话"],
      ["here", "就在这里做"],
    ]);
    expect(cardActions({ ...offer, expiresAt: Date.now() - 1 })).toEqual([]);
    expect(cardActions({ ...offer, expiresAt: 2000 }, 1000)).toHaveLength(2);
  });

  it("maps a rendered message id to its history entry for the session-list search jump", () => {
    const target: Record<string, unknown> = {};
    installSessionCardsBridge(target);
    const history = [{ role: "assistant", id: "ui-id", __openclaw: { id: "entry-id" } }];
    expect(cardsOf(target).forkEntryId("msg:ui-id", history)).toBe("entry-id");
  });

  it("never overwrites an existing PinkieSessionCards and is safe to run twice", () => {
    const existing = { forkEntryId: () => "legacy" };
    const target: Record<string, unknown> = { PinkieSessionCards: existing };
    expect(installSessionCardsBridge(target)).toBe(false);
    expect(target.PinkieSessionCards).toBe(existing);
    const fresh: Record<string, unknown> = {};
    expect(installSessionCardsBridge(fresh)).toBe(true);
    expect(() => installSessionCardsBridge(fresh)).not.toThrow();
    expect(installSessionCardsBridge(fresh)).toBe(false);
  });

  it("lets the strict-mode legacy injection assign window.PinkieSessionCards afterwards", () => {
    const win = window as unknown as Record<string, unknown>;
    expect(installSessionCardsBridge(win)).toBe(true);
    const legacy = { forkEntryId: () => "legacy" };
    try {
      // Module code is strict, like laolao-session-cards.js's 'use strict' IIFE.
      expect(() => {
        win.PinkieSessionCards = legacy;
      }).not.toThrow();
      expect(win.PinkieSessionCards).toBe(legacy);
    } finally {
      delete win.PinkieSessionCards;
    }
  });

  it("is installed by installSessionListBridge even when a legacy session list loaded first", () => {
    const target: Record<string, unknown> = { PinkieSessionList: { render: () => "legacy" } };
    expect(installSessionListBridge(target)).toBe(false);
    expect(cardsOf(target).forkEntryId).toBe(forkEntryId);
  });
});
