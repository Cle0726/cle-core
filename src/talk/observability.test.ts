// Talk observability tests cover the combined diagnostics + logging fan-out.
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { TalkEvent } from "./talk-events.js";

const calls = vi.hoisted(() => [] as string[]);
const recordDiagnosticMock = vi.hoisted(() => vi.fn());
const recordLogMock = vi.hoisted(() => vi.fn());

vi.mock("./diagnostics.js", () => ({
  recordTalkDiagnosticEvent: (event: unknown) => {
    calls.push("diagnostic");
    recordDiagnosticMock(event);
  },
}));
vi.mock("./logging.js", () => ({
  recordTalkLogEvent: (event: unknown) => {
    calls.push("log");
    recordLogMock(event);
  },
}));

import { recordTalkObservabilityEvent } from "./observability.js";

describe("recordTalkObservabilityEvent", () => {
  beforeEach(() => {
    calls.length = 0;
    recordDiagnosticMock.mockReset();
    recordLogMock.mockReset();
  });

  it("forwards the same event to diagnostics and logging", () => {
    const event = { id: "evt-1", type: "session.started" } as unknown as TalkEvent;
    recordTalkObservabilityEvent(event);
    expect(recordDiagnosticMock).toHaveBeenCalledTimes(1);
    expect(recordDiagnosticMock).toHaveBeenCalledWith(event);
    expect(recordLogMock).toHaveBeenCalledTimes(1);
    expect(recordLogMock).toHaveBeenCalledWith(event);
  });

  it("records diagnostics before logging", () => {
    recordTalkObservabilityEvent({ id: "evt-2" } as unknown as TalkEvent);
    expect(calls).toEqual(["diagnostic", "log"]);
  });
});
