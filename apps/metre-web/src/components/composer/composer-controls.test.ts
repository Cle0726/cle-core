// Pure state for the K8-3 composer control bar's Baton/Virtuoso hands-off
// switch and send/stop/skip/queue key semantics (#839 slice 2, K8-3 composer).
// No DOM, no Lit -- just the engine-chip support table, the IME-safe send
// guard, and the submit/Esc state machines.

import { describe, expect, it } from "vitest";
import {
  HANDS_OFF_LABEL,
  ENGINE_HANDS_OFF_SUPPORT,
  supportedHandsOffModes,
  clampHandsOffMode,
  isSendableKeydown,
  isComposerSubmitKeydown,
  composerSubmitAction,
  composerEscAction,
  nextEscArmedAt,
  DOUBLE_ESC_CLEAR_WINDOW_MS,
} from "./composer-controls.js";

describe("HANDS_OFF_LABEL", () => {
  it("has a Chinese label for both hands-off modes", () => {
    expect(HANDS_OFF_LABEL.baton).toBe("指挥棒");
    expect(HANDS_OFF_LABEL.virtuoso).toBe("独奏家");
  });
});

describe("supportedHandsOffModes", () => {
  it("returns both modes for an engine with no narrower entry", () => {
    expect(supportedHandsOffModes("some-other-engine")).toEqual(["baton", "virtuoso"]);
  });

  it("never exposes virtuoso for antigravity", () => {
    const supported = supportedHandsOffModes("antigravity");
    expect(supported).toEqual(["baton"]);
    expect(supported).not.toContain("virtuoso");
  });

  it("keeps the antigravity restriction out of the default list", () => {
    expect(ENGINE_HANDS_OFF_SUPPORT.antigravity).toEqual(["baton"]);
  });
});

describe("clampHandsOffMode", () => {
  it("passes through a supported mode unchanged", () => {
    expect(clampHandsOffMode("some-other-engine", "virtuoso")).toBe("virtuoso");
  });

  it("clamps an unsupported mode down to the engine's first supported one", () => {
    expect(clampHandsOffMode("antigravity", "virtuoso")).toBe("baton");
  });

  it("is a no-op when the requested mode is already supported", () => {
    expect(clampHandsOffMode("antigravity", "baton")).toBe("baton");
  });
});

describe("isSendableKeydown", () => {
  it("is sendable for a plain Enter keydown", () => {
    expect(isSendableKeydown({ isComposing: false, keyCode: 13 })).toBe(true);
  });

  it("rejects a keydown while isComposing is true", () => {
    expect(isSendableKeydown({ isComposing: true, keyCode: 13 })).toBe(false);
  });

  it("rejects keyCode 229 even when isComposing has already flipped false", () => {
    expect(isSendableKeydown({ isComposing: false, keyCode: 229 })).toBe(false);
  });

  it("rejects when both IME signals fire together", () => {
    expect(isSendableKeydown({ isComposing: true, keyCode: 229 })).toBe(false);
  });
});

describe("isComposerSubmitKeydown", () => {
  const base = {
    key: "Enter",
    shiftKey: false,
    ctrlKey: false,
    metaKey: false,
    altKey: false,
    isComposing: false,
    keyCode: 13,
  };

  it("submits on plain Enter under 'enter' preference and skips Shift+Enter", () => {
    expect(isComposerSubmitKeydown(base, "enter")).toBe(true);
    expect(isComposerSubmitKeydown({ ...base, shiftKey: true }, "enter")).toBe(false);
  });

  it("requires Ctrl or Meta under 'modifier-enter' preference and ignores plain Enter", () => {
    expect(isComposerSubmitKeydown(base, "modifier-enter")).toBe(false);
    expect(isComposerSubmitKeydown({ ...base, ctrlKey: true }, "modifier-enter")).toBe(true);
    expect(isComposerSubmitKeydown({ ...base, metaKey: true }, "modifier-enter")).toBe(true);
    expect(isComposerSubmitKeydown({ ...base, ctrlKey: true, shiftKey: true }, "modifier-enter")).toBe(false);
  });

  it("never submits during IME composition even with modifier pressed", () => {
    expect(isComposerSubmitKeydown({ ...base, ctrlKey: true, isComposing: true }, "modifier-enter")).toBe(false);
    expect(isComposerSubmitKeydown({ ...base, metaKey: true, keyCode: 229 }, "modifier-enter")).toBe(false);
  });
});

describe("composerSubmitAction", () => {
  it("sends immediately when idle", () => {
    expect(composerSubmitAction("idle")).toEqual({ kind: "send" });
  });

  it("enqueues instead of sending while a turn is running", () => {
    expect(composerSubmitAction("running")).toEqual({ kind: "enqueue" });
  });
});

describe("composerEscAction", () => {
  it("stops the current turn on a single Esc while running, regardless of armedAt", () => {
    expect(composerEscAction({ runState: "running", armedAt: null }, 1000)).toEqual({
      kind: "stop",
    });
    expect(composerEscAction({ runState: "running", armedAt: 999 }, 1000)).toEqual({
      kind: "stop",
    });
  });

  it("arms a 500ms window on the first idle Esc", () => {
    expect(composerEscAction({ runState: "idle", armedAt: null }, 1000)).toEqual({
      kind: "arm",
      armedAt: 1000,
    });
  });

  it("clears on a second idle Esc inside the window", () => {
    expect(composerEscAction({ runState: "idle", armedAt: 1000 }, 1000 + DOUBLE_ESC_CLEAR_WINDOW_MS)).toEqual(
      { kind: "clear" },
    );
  });

  it("re-arms instead of clearing once the window has elapsed", () => {
    const action = composerEscAction(
      { runState: "idle", armedAt: 1000 },
      1000 + DOUBLE_ESC_CLEAR_WINDOW_MS + 1,
    );
    expect(action).toEqual({ kind: "arm", armedAt: 1000 + DOUBLE_ESC_CLEAR_WINDOW_MS + 1 });
  });
});

describe("nextEscArmedAt", () => {
  it("carries the new armedAt forward for an arm action", () => {
    expect(nextEscArmedAt({ kind: "arm", armedAt: 42 })).toBe(42);
  });

  it("resets armedAt to null for stop and clear actions", () => {
    expect(nextEscArmedAt({ kind: "stop" })).toBeNull();
    expect(nextEscArmedAt({ kind: "clear" })).toBeNull();
  });
});

it("re-arms instead of clearing a draft when the clock moves backwards", () => {
  expect(composerEscAction({ runState: "idle", armedAt: 2000 }, 1000)).toEqual({
    kind: "arm",
    armedAt: 1000,
  });
});
