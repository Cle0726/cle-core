import { describe, expect, it } from "vitest";
import {
  SUBAGENT_STOP_TEXT,
  describeSubagentStopError,
  describeSubagentStopReply,
} from "./subagent-stop.js";

describe("describeSubagentStopReply", () => {
  it("says nothing when the child was stopped", () => {
    expect(describeSubagentStopReply({ changed: true, stopped: true, childThreadId: "c" })).toBeNull();
  });

  it("names an engine that cannot stop a child on its own", () => {
    expect(
      describeSubagentStopReply({ changed: false, stopped: false, unsupported: true, childThreadId: "c" }),
    ).toBe(SUBAGENT_STOP_TEXT.unsupported);
  });

  it("reports stopped:false and malformed replies as not stopped", () => {
    expect(describeSubagentStopReply({ changed: false, stopped: false, childThreadId: "c" })).toBe(
      SUBAGENT_STOP_TEXT.notStopped,
    );
    expect(describeSubagentStopReply(undefined)).toBe(SUBAGENT_STOP_TEXT.notStopped);
    expect(describeSubagentStopReply("ok")).toBe(SUBAGENT_STOP_TEXT.notStopped);
  });
});

describe("describeSubagentStopError", () => {
  it("keeps the gateway message", () => {
    expect(describeSubagentStopError(new Error("unknown thread toolu_01"))).toBe(
      "停止失败：unknown thread toolu_01",
    );
    expect(describeSubagentStopError(" offline ")).toBe("停止失败：offline");
  });

  it("falls back to a bare failure line", () => {
    expect(describeSubagentStopError(new Error(""))).toBe(SUBAGENT_STOP_TEXT.failed);
    expect(describeSubagentStopError({})).toBe(SUBAGENT_STOP_TEXT.failed);
  });
});

it("sanitizes stop diagnostics before displaying them on the subagent card", () => {
  const message = "无法访问 /home/example/private.log token=" + ["fake", "value"].join(".");
  for (const error of [message, new Error(message)]) {
    expect(describeSubagentStopError(error)).toBe("停止失败：无法访问 [路径已脱敏] [凭证已脱敏]");
  }
});
