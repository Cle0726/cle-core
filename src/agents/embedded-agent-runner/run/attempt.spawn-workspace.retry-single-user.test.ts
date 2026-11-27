// C.le. coverage for Super Pinkie patch apply-retry-single-user (K3 #16).
// OpenClaw retries a send that failed before producing content as a new attempt. The first
// attempt already wrote the user turn plus an empty failed reply, so the retry must branch
// back before them instead of writing the same user turn a second time.
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { createUserTurnTranscriptRecorder } from "../../../sessions/user-turn-transcript.js";
import { STREAM_ERROR_FALLBACK_TEXT } from "../../stream-message-shared.js";
import {
  cleanupTempPaths,
  createContextEngineAttemptRunner,
  createContextEngineBootstrapAndAssemble,
  getHoisted,
  preloadRunEmbeddedAttemptForTests,
  resetEmbeddedAttemptHarness,
} from "./attempt.spawn-workspace.test-support.js";

const hoisted = getHoisted();
type EntryLookupSessionManager = typeof hoisted.sessionManager & {
  getEntry?: (id: string) => unknown;
};
const sessionManager = hoisted.sessionManager as EntryLookupSessionManager;

const SESSION_KEY = "agent:main:guildchat:channel:c-le-single-user";
const SEND_KEY = "c-le-send-1";

function failedReply(content: unknown, stopReason = "error") {
  return {
    type: "message",
    id: "failed-reply",
    parentId: "user-turn",
    message: { role: "assistant", content, stopReason, timestamp: 3 },
  };
}

function userTurn(opts: { parentId?: string | null; idempotencyKey?: string } = {}) {
  return {
    type: "message",
    id: "user-turn",
    parentId: opts.parentId === undefined ? "before-user" : opts.parentId,
    message: {
      role: "user",
      content: "same question",
      timestamp: 2,
      idempotencyKey: opts.idempotencyKey ?? SEND_KEY,
    },
  };
}

describe("C.le. retry writes a single user turn (apply-retry-single-user)", () => {
  const tempPaths: string[] = [];

  beforeAll(async () => {
    await preloadRunEmbeddedAttemptForTests();
  });

  beforeEach(() => {
    resetEmbeddedAttemptHarness();
  });

  afterEach(async () => {
    delete sessionManager.getEntry;
    await cleanupTempPaths(tempPaths);
    vi.restoreAllMocks();
  });

  async function runRetry(opts: {
    leaf: unknown;
    parent: unknown;
    idempotencyKey?: string | null;
    suppress?: boolean;
  }) {
    hoisted.sessionManager.branch.mockClear();
    hoisted.sessionManager.resetLeaf.mockClear();
    hoisted.sessionManager.getLeafEntry.mockReturnValue(opts.leaf);
    const getEntry = vi.fn((id: string) => (id === "user-turn" ? opts.parent : undefined));
    sessionManager.getEntry = getEntry;
    const transcriptDir = await fs.mkdtemp(path.join(os.tmpdir(), "c-le-single-user-"));
    tempPaths.push(transcriptDir);
    const recorder =
      opts.idempotencyKey === null
        ? undefined
        : createUserTurnTranscriptRecorder({
            input: { text: "same question", idempotencyKey: opts.idempotencyKey ?? SEND_KEY },
            target: { transcriptPath: path.join(transcriptDir, "unused.jsonl") },
          });
    await createContextEngineAttemptRunner({
      contextEngine: createContextEngineBootstrapAndAssemble(),
      sessionKey: SESSION_KEY,
      tempPaths,
      attemptOverrides: {
        prompt: "same question",
        ...(recorder ? { userTurnTranscriptRecorder: recorder } : {}),
        ...(opts.suppress ? { suppressNextUserMessagePersistence: true } : {}),
      },
    });
    return { getEntry };
  }

  it("branches back before the failed attempt of the same send", async () => {
    for (const content of [
      [{ type: "text", text: STREAM_ERROR_FALLBACK_TEXT }],
      [],
      "",
      [
        { type: "thinking", thinking: "  " },
        { type: "text", text: " " },
      ],
    ]) {
      const { getEntry } = await runRetry({ leaf: failedReply(content), parent: userTurn() });
      expect(getEntry).toHaveBeenCalledWith("user-turn");
      expect(hoisted.sessionManager.branch).toHaveBeenCalledTimes(1);
      expect(hoisted.sessionManager.branch).toHaveBeenCalledWith("before-user");
      expect(hoisted.sessionManager.resetLeaf).not.toHaveBeenCalled();
    }
  });

  it("resets the leaf when the failed send was the first entry of the session", async () => {
    await runRetry({
      leaf: failedReply([{ type: "text", text: STREAM_ERROR_FALLBACK_TEXT }]),
      parent: userTurn({ parentId: null }),
    });
    expect(hoisted.sessionManager.resetLeaf).toHaveBeenCalledTimes(1);
    expect(hoisted.sessionManager.branch).not.toHaveBeenCalled();
  });

  it("leaves the transcript alone for a different send, a reply with content or a suppressed retry", async () => {
    const empty = [{ type: "text", text: STREAM_ERROR_FALLBACK_TEXT }];
    const cases: Array<Parameters<typeof runRetry>[0]> = [
      // the user sent the same text again: two sends, both stay
      { leaf: failedReply(empty), parent: userTurn({ idempotencyKey: "c-le-send-2" }) },
      // the failed reply did real work
      { leaf: failedReply([{ type: "text", text: "partial answer" }]), parent: userTurn() },
      {
        leaf: failedReply([{ type: "toolCall", id: "t1", name: "read", arguments: {} }]),
        parent: userTurn(),
      },
      // not a failure
      { leaf: failedReply(empty, "stop"), parent: userTurn() },
      // this attempt does not write its own user turn
      { leaf: failedReply(empty), parent: userTurn(), suppress: true },
      // no prepared user turn to compare against
      { leaf: failedReply(empty), parent: userTurn(), idempotencyKey: null },
    ];
    for (const testCase of cases) {
      await runRetry(testCase);
      expect(hoisted.sessionManager.branch).not.toHaveBeenCalled();
      expect(hoisted.sessionManager.resetLeaf).not.toHaveBeenCalled();
    }
  });
});
