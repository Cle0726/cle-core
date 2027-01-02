import { describe, expect, it } from "vitest";
import { createPhrasesProjection, PROJECTION_TEXT } from "./phrases-chat-projection.ts";
import { FAILURE_SENTINEL } from "./phrases.ts";

const FENCE =
  "Agent failed before reply: session file changed while embedded prompt lock was released: synthetic";

function makeGroup(role: "user" | "assistant", raw: string, groupClass = "") {
  const group = document.createElement("div");
  group.className = `chat-group ${role} ${groupClass}`;
  group.innerHTML =
    '<div class="chat-group-messages"><div class="chat-bubble"><div class="chat-text"></div></div></div>';
  const bubble = group.querySelector<HTMLElement>(".chat-bubble")!;
  bubble.setAttribute("data-message-text", raw);
  bubble.querySelector(".chat-text")!.textContent = raw;
  return { group, bubble };
}

function fixture() {
  const scope = document.createElement("div");
  scope.className = "chat-thread";
  const projection = createPhrasesProjection({
    win: window as unknown as Window & Record<string, unknown>,
    doc: document,
    isMetreMode: () => false,
    blockedInMetre: () => false,
    setLocalizedText: () => {},
    setLocalizedAttribute: () => {},
  });
  return { scope, projection };
}

describe("internal recovery projection", () => {
  it.each([
    ["user", PROJECTION_TEXT.watchdogSentinel],
    ["user", PROJECTION_TEXT.restartRecoveryNotice],
    ["user", PROJECTION_TEXT.oversizedHistoryPlaceholder],
    ["user", "[pinkie-watchdog] synthetic control"],
    ["user", "[pinkie-tier-control] synthetic control"],
    ["user", "【接着做】刚才电脑或碧琪重启了，这件事没有做完。\n\n原来的要求：\n继续"],
    ["user", "【压缩续工恢复】继续当前未完成工作。"],
    ["user", "Pre-compaction memory flush"],
    ["assistant", FENCE],
  ] as const)(
    "conceals %s internal payload %s with cascade priority, and reveals a reused node",
    (role, raw) => {
      const { scope, projection } = fixture();
      const { group: internal, bubble } = makeGroup(role, raw, "chat-group--timeline-step");
      const ordinary = makeGroup("assistant", "Ordinary reply");
      ordinary.group.style.setProperty("display", "grid");
      ordinary.bubble.style.setProperty("display", "inline-block");
      internal.style.marginTop = "7px";
      bubble.style.paddingLeft = "3px";
      scope.append(internal, ordinary.group);

      // Repeated streaming projections must preserve the conceal marker and priority.
      projection.hideInternalRecoveryTurns(scope);
      projection.hideInternalRecoveryTurns(scope);
      for (const [target, marker] of [
        [internal, "data-pinkie-internal-only"],
        [bubble, "data-pinkie-internal-recovery"],
      ] as const) {
        expect(target.hidden).toBe(true);
        expect(target.getAttribute(marker)).toBe("true");
        expect(target.style.getPropertyValue("display")).toBe("none");
        expect(target.style.getPropertyPriority("display")).toBe("important");
      }

      // The renderer may recycle a row for an ordinary turn: remove our own
      // concealment and leave all unrelated layout declarations intact.
      bubble.setAttribute("data-message-text", "Visible ordinary turn");
      projection.hideInternalRecoveryTurns(scope);
      for (const [target, marker] of [
        [internal, "data-pinkie-internal-only"],
        [bubble, "data-pinkie-internal-recovery"],
      ] as const) {
        expect(target.hidden).toBe(false);
        expect(target.hasAttribute(marker)).toBe(false);
        expect(target.style.getPropertyValue("display")).toBe("");
        expect(target.style.getPropertyPriority("display")).toBe("");
      }
      expect(internal.style.marginTop).toBe("7px");
      expect(bubble.style.paddingLeft).toBe("3px");
      expect(ordinary.group.style.display).toBe("grid");
      expect(ordinary.bubble.style.display).toBe("inline-block");
      expect(ordinary.group.hidden).toBe(false);
      expect(ordinary.bubble.hidden).toBe(false);
    },
  );

  it("reveals a mixed group without revealing its remaining internal bubble", () => {
    const { scope, projection } = fixture();
    const internal = makeGroup("user", PROJECTION_TEXT.watchdogSentinel);
    scope.append(internal.group);
    projection.hideInternalRecoveryTurns(scope);
    const ordinary = makeGroup("user", "Retain this user message");
    internal.bubble.parentElement!.append(ordinary.bubble);
    projection.hideInternalRecoveryTurns(scope);

    expect(internal.group.hidden).toBe(false);
    expect(internal.group.style.display).toBe("");
    expect(internal.group.hasAttribute("data-pinkie-internal-only")).toBe(false);
    expect(internal.bubble.hidden).toBe(true);
    expect(internal.bubble.style.getPropertyPriority("display")).toBe("important");
    expect(ordinary.bubble.hidden).toBe(false);
    expect(ordinary.bubble.style.display).toBe("");
  });

  it("removes recovered-error concealment when the terminal reply disappears", () => {
    const { scope, projection } = fixture();
    const failure = makeGroup("assistant", FAILURE_SENTINEL);
    failure.bubble.setAttribute("data-pinkie-runtime-error", "true");
    const success = makeGroup("assistant", "Recovered normally");
    scope.append(failure.group, success.group);

    projection.syncFailureCards(scope);
    expect(failure.bubble.hidden).toBe(true);
    expect(failure.bubble.getAttribute("data-pinkie-recovered-error")).toBe("true");
    expect(failure.bubble.style.getPropertyPriority("display")).toBe("important");
    expect(success.group.hidden).toBe(false);

    success.group.remove();
    projection.syncFailureCards(scope);
    expect(failure.bubble.hidden).toBe(false);
    expect(failure.bubble.hasAttribute("data-pinkie-recovered-error")).toBe(false);
    expect(failure.bubble.style.display).toBe("");
    expect(failure.bubble.style.getPropertyPriority("display")).toBe("");
  });
});
