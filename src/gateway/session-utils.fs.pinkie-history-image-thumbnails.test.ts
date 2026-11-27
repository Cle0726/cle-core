/** C.le. coverage for Super Pinkie patch apply-history-image-thumbnails (K3 #19): reader call sites. */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { clearSessionTranscriptIndexCache } from "./session-transcript-index.fs.js";
import {
  readRecentSessionMessagesAsync,
  readSessionMessagesPageWithStatsAsync,
} from "./session-utils.fs.js";

let tmpDir = "";
let storePath = "";

beforeAll(() => {
  tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "pinkie-oversized-user-"));
  storePath = path.join(tmpDir, "sessions.json");
});

afterAll(() => {
  fs.rmSync(tmpDir, { recursive: true, force: true });
});

beforeEach(() => {
  clearSessionTranscriptIndexCache();
});

const imageData = "B".repeat(300 * 1024);

function writeOversizedUserImageTranscript(sessionId: string): void {
  const lines = [
    JSON.stringify({ type: "session", version: 3, id: sessionId }),
    JSON.stringify({
      type: "message",
      id: "u-big",
      parentId: null,
      message: {
        role: "user",
        MediaPath: "/media/inbound/a.png",
        content: [
          { type: "text", text: "这个是什么？" },
          { type: "image", mimeType: "image/png", data: imageData },
        ],
      },
    }),
    JSON.stringify({
      type: "message",
      id: "a-1",
      parentId: "u-big",
      message: { role: "assistant", content: "是一只猫。" },
    }),
  ];
  fs.writeFileSync(path.join(tmpDir, `${sessionId}.jsonl`), `${lines.join("\n")}\n`, "utf-8");
}

function expectSlimUser(messages: unknown[]): void {
  const serialized = JSON.stringify(messages);
  expect(serialized).not.toContain(imageData);
  expect(serialized).not.toContain("[chat.history omitted: message too large]");
  const user = messages.find((message) => (message as { role?: string }).role === "user") as {
    content?: unknown;
    MediaPath?: string;
  };
  expect(user.content).toEqual([
    { type: "text", text: "这个是什么？" },
    { type: "image", mimeType: "image/png", pinkieDataOnDisk: true },
  ]);
  expect(user.MediaPath).toBe("/media/inbound/a.png");
}

describe("C.le. oversized user image lines keep their words (apply-history-image-thumbnails)", () => {
  it("tail reader: readRecentSessionMessagesAsync", async () => {
    writeOversizedUserImageTranscript("pinkie-tail");
    const out = await readRecentSessionMessagesAsync("pinkie-tail", storePath, undefined, {
      maxMessages: 10,
    });
    expectSlimUser(out);
  });

  it("transcript index: readSessionMessagesPageWithStatsAsync", async () => {
    writeOversizedUserImageTranscript("pinkie-index");
    const page = await readSessionMessagesPageWithStatsAsync("pinkie-index", storePath, undefined, {
      maxMessages: 10,
      offset: 0,
    });
    expectSlimUser(page.messages);
  });

  it("oversized lines without an inline image still become the placeholder (guard)", async () => {
    const sessionId = "pinkie-text-only";
    const lines = [
      JSON.stringify({ type: "session", version: 1, id: sessionId }),
      JSON.stringify({ message: { role: "user", content: "x".repeat(300 * 1024) } }),
    ];
    fs.writeFileSync(path.join(tmpDir, `${sessionId}.jsonl`), `${lines.join("\n")}\n`, "utf-8");
    const out = await readRecentSessionMessagesAsync(sessionId, storePath, undefined, {
      maxMessages: 10,
    });
    expect(JSON.stringify(out)).toContain("[chat.history omitted: message too large]");
  });
});
