// Shared agent-run control tests cover intent classification, tool arg parsing and status text.
import { describe, expect, it } from "vitest";
import {
  REALTIME_VOICE_AGENT_CONTROL_MODES,
  REALTIME_VOICE_AGENT_CONTROL_TOOL,
  REALTIME_VOICE_AGENT_CONTROL_TOOL_NAME,
  buildRealtimeVoiceAgentCancelProviderResult,
  buildRealtimeVoiceAgentControlSpeechMessage,
  buildRealtimeVoiceAgentFollowupSteeringText,
  classifyRealtimeVoiceAgentControlText,
  formatRealtimeVoiceAgentQueueRejection,
  formatRealtimeVoiceAgentStatus,
  normalizeRealtimeVoiceAgentControlMode,
  parseRealtimeVoiceAgentControlToolArgs,
  resolveRealtimeVoiceAgentControlIntent,
  shouldAutoControlRealtimeVoiceAgentText,
} from "./agent-run-control-shared.js";
import type { TalkEvent } from "./talk-events.js";

function ev(type: string, payload?: Record<string, unknown>): TalkEvent {
  return { type, payload } as unknown as TalkEvent;
}

describe("control tool descriptor", () => {
  it("exposes the stable tool name and mode enum", () => {
    expect(REALTIME_VOICE_AGENT_CONTROL_TOOL.name).toBe(REALTIME_VOICE_AGENT_CONTROL_TOOL_NAME);
    expect(REALTIME_VOICE_AGENT_CONTROL_MODES).toEqual(["status", "steer", "cancel", "followup"]);
  });
});

describe("normalizeRealtimeVoiceAgentControlMode", () => {
  it("normalizes case and whitespace and rejects unknown values", () => {
    expect(normalizeRealtimeVoiceAgentControlMode(" Cancel ")).toBe("cancel");
    expect(normalizeRealtimeVoiceAgentControlMode("STATUS")).toBe("status");
    expect(normalizeRealtimeVoiceAgentControlMode("pause")).toBeUndefined();
    expect(normalizeRealtimeVoiceAgentControlMode(undefined)).toBeUndefined();
    expect(normalizeRealtimeVoiceAgentControlMode(5)).toBeUndefined();
  });
});

describe("resolveRealtimeVoiceAgentControlIntent", () => {
  it("honors an explicit mode with high confidence", () => {
    expect(resolveRealtimeVoiceAgentControlIntent({ text: "hello", mode: "cancel" })).toEqual({
      mode: "cancel",
      confidence: "high",
      reason: "explicit_mode",
      shouldAutoControl: true,
    });
  });

  it.each(["cancel that", "Okay, please stop.", "never mind", "could you cancel it?"])(
    "classifies %j as cancel",
    (text) => {
      const intent = resolveRealtimeVoiceAgentControlIntent({ text });
      expect(intent.mode).toBe("cancel");
      expect(intent.reason).toBe("cancel_safety");
      expect(intent.shouldAutoControl).toBe(true);
    },
  );

  it.each(["status", "what's happening", "is it done", "give me an update"])(
    "classifies %j as status",
    (text) => {
      const intent = resolveRealtimeVoiceAgentControlIntent({ text });
      expect(intent.mode).toBe("status");
      expect(intent.reason).toBe("status_query");
    },
  );

  it("classifies follow-up markers", () => {
    const intent = resolveRealtimeVoiceAgentControlIntent({ text: "After that, email me" });
    expect(intent.mode).toBe("followup");
    expect(intent.reason).toBe("followup_marker");
  });

  it("classifies steering commands with medium confidence", () => {
    const intent = resolveRealtimeVoiceAgentControlIntent({ text: "focus on the tests" });
    expect(intent.mode).toBe("steer");
    expect(intent.confidence).toBe("medium");
    expect(intent.reason).toBe("steer_command");
  });

  it("treats stop-with-redirect as steering, not cancellation", () => {
    expect(resolveRealtimeVoiceAgentControlIntent({ text: "stop using npm" }).mode).toBe("steer");
    expect(resolveRealtimeVoiceAgentControlIntent({ text: "stop it from retrying" }).mode).toBe(
      "steer",
    );
  });

  it("does not cancel on negated cancel phrasing", () => {
    const intent = resolveRealtimeVoiceAgentControlIntent({ text: "don't cancel that" });
    expect(intent.mode).not.toBe("cancel");
  });

  it("falls back to a low-confidence status that is not auto-controlled", () => {
    expect(resolveRealtimeVoiceAgentControlIntent({ text: "nice weather today" })).toEqual({
      mode: "status",
      confidence: "low",
      reason: "safe_default",
      shouldAutoControl: false,
    });
  });

  it("exposes classify/shouldAuto wrappers", () => {
    expect(classifyRealtimeVoiceAgentControlText("cancel that")).toBe("cancel");
    expect(shouldAutoControlRealtimeVoiceAgentText("cancel that")).toBe(true);
    expect(shouldAutoControlRealtimeVoiceAgentText("nice weather today")).toBe(false);
  });
});

describe("parseRealtimeVoiceAgentControlToolArgs", () => {
  it("parses JSON string args with an explicit mode", () => {
    expect(parseRealtimeVoiceAgentControlToolArgs('{"text":"hold on","mode":"Cancel"}')).toEqual({
      text: "hold on",
      mode: "cancel",
    });
  });

  it("accepts message/request/query aliases and infers the mode", () => {
    expect(parseRealtimeVoiceAgentControlToolArgs({ message: "cancel that" })).toEqual({
      text: "cancel that",
      mode: "cancel",
    });
    expect(parseRealtimeVoiceAgentControlToolArgs({ request: "status" }).mode).toBe("status");
    expect(parseRealtimeVoiceAgentControlToolArgs({ query: "is it done" }).text).toBe("is it done");
  });

  it("treats non-JSON strings as the text itself", () => {
    expect(parseRealtimeVoiceAgentControlToolArgs("  cancel that  ")).toEqual({
      text: "cancel that",
      mode: "cancel",
    });
  });

  it("throws when text is missing", () => {
    expect(() => parseRealtimeVoiceAgentControlToolArgs("")).toThrow("text required");
    expect(() => parseRealtimeVoiceAgentControlToolArgs({ mode: "status" })).toThrow(
      "text required",
    );
    expect(() => parseRealtimeVoiceAgentControlToolArgs(["x"])).toThrow("text required");
    expect(() => parseRealtimeVoiceAgentControlToolArgs(null)).toThrow("text required");
  });
});

describe("message builders", () => {
  it("quotes the status verbatim in the speech message", () => {
    const msg = buildRealtimeVoiceAgentControlSpeechMessage('say "hi"');
    expect(msg).toContain('Status: "say \\"hi\\""');
    expect(msg).toContain("Do not call openclaw_agent_consult");
  });

  it("builds the cancel provider result with default and custom messages", () => {
    expect(buildRealtimeVoiceAgentCancelProviderResult()).toEqual({
      status: "cancelled",
      message: "Cancelled the active OpenClaw run.",
    });
    expect(buildRealtimeVoiceAgentCancelProviderResult("bye").message).toBe("bye");
  });

  it("wraps follow-up text after the framing header", () => {
    const text = buildRealtimeVoiceAgentFollowupSteeringText("email me");
    expect(text.startsWith("Spoken follow-up for the current voice call.")).toBe(true);
    expect(text.endsWith("\n\nemail me")).toBe(true);
  });

  it("formats queue rejections by reason and mode", () => {
    expect(formatRealtimeVoiceAgentQueueRejection("steer", "compacting")).toContain("compacting");
    expect(formatRealtimeVoiceAgentQueueRejection("steer", "not_streaming")).toContain(
      "not currently accepting",
    );
    expect(formatRealtimeVoiceAgentQueueRejection("followup", "other")).toBe(
      "OpenClaw could not queue that follow-up.",
    );
    expect(formatRealtimeVoiceAgentQueueRejection("steer", "other")).toBe(
      "OpenClaw could not steer the active run.",
    );
  });
});

describe("formatRealtimeVoiceAgentStatus", () => {
  it("reports idle and finished states when inactive", () => {
    expect(formatRealtimeVoiceAgentStatus({ active: false })).toBe(
      "I'm not working on an active request right now.",
    );
    expect(
      formatRealtimeVoiceAgentStatus({ active: false, recentEvents: [ev("turn.ended")] }),
    ).toBe("OpenClaw finished the last voice request.");
  });

  it("describes the most recent tool event", () => {
    expect(
      formatRealtimeVoiceAgentStatus({
        active: true,
        recentEvents: [ev("tool.call", { name: "old" }), ev("tool.result", { name: "grep" })],
      }),
    ).toBe("OpenClaw finished grep and is continuing.");
    expect(
      formatRealtimeVoiceAgentStatus({
        active: true,
        recentEvents: [ev("tool.call", { name: "grep" })],
      }),
    ).toBe("OpenClaw is starting grep.");
    expect(formatRealtimeVoiceAgentStatus({ active: true, recentEvents: [ev("tool.call")] })).toBe(
      "OpenClaw is starting a tool.",
    );
    expect(
      formatRealtimeVoiceAgentStatus({
        active: true,
        recentEvents: [ev("tool.progress", { name: "bash", phase: "running" })],
      }),
    ).toBe("OpenClaw is working in bash (running).");
    expect(
      formatRealtimeVoiceAgentStatus({ active: true, recentEvents: [ev("tool.progress")] }),
    ).toBe("OpenClaw is still working.");
  });

  it("ignores the control tool's own events", () => {
    expect(
      formatRealtimeVoiceAgentStatus({
        active: true,
        recentEvents: [ev("tool.call", { name: REALTIME_VOICE_AGENT_CONTROL_TOOL_NAME })],
        activity: { activeToolName: "rg" },
      }),
    ).toBe("OpenClaw is running rg.");
  });

  it("falls back to activity details and a generic message", () => {
    expect(
      formatRealtimeVoiceAgentStatus({ active: true, activity: { activeWorkKind: "model_call" } }),
    ).toBe("OpenClaw is waiting on the model.");
    expect(
      formatRealtimeVoiceAgentStatus({ active: true, activity: { hasActiveEmbeddedRun: true } }),
    ).toBe("OpenClaw is working on the current voice request.");
    expect(formatRealtimeVoiceAgentStatus({ active: true })).toBe(
      "OpenClaw is working on the current voice request.",
    );
  });
});
