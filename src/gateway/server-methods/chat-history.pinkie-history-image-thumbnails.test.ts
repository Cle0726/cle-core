/**
 * C.le. coverage for Super Pinkie patch apply-history-image-thumbnails (K3 #19): the full
 * chat.history path over a real WebSocket gateway. A user line over the 256 KB reader parse limit
 * (inline image) used to come back as "[chat.history omitted: message too large]". With the patch
 * the reader keeps the words and marks the image `pinkieDataOnDisk`, and chat.history re-reads it
 * from MediaPath under `<state dir>/media` and returns a thumbnail. The image sanitizer is mocked
 * so the test does not depend on the local image backend.
 *
 * Note: chat.history's display projection (chat-display-projection.ts) already drops inline image
 * `data` from messages the reader returns whole, so the reachable case is the oversized line.
 */
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { describe, expect, test, vi } from "vitest";
import type { WebSocket } from "ws";
import { installGatewayTestHooks, rpcReq, testState, writeSessionStore } from "../test-helpers.js";
import { installConnectedControlUiServerSuite } from "../test-with-server.js";

const THUMB_DATA = "cGlua2llLXRodW1i";

vi.mock("../../agents/tool-images.js", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../agents/tool-images.js")>();
  return {
    ...actual,
    sanitizeContentBlocksImages: vi.fn(async () => [
      { type: "image", data: THUMB_DATA, mimeType: "image/jpeg" },
    ]),
  };
});

installGatewayTestHooks({ scope: "suite" });

let ws: WebSocket;
installConnectedControlUiServerSuite((started) => {
  ws = started.ws;
});

describe("C.le. chat.history image thumbnails (apply-history-image-thumbnails)", () => {
  test("an oversized user image line keeps its words and gets a thumbnail from MediaPath", async () => {
    const SESSION_ID = "sess-pinkie-thumb";
    const stateDir = process.env.OPENCLAW_STATE_DIR;
    expect(stateDir).toBeTruthy();
    const mediaFile = path.join(stateDir as string, "media", "inbound", "pinkie-thumb-test.png");
    await fs.mkdir(path.dirname(mediaFile), { recursive: true });
    await fs.writeFile(mediaFile, Buffer.from("not-a-real-png"));
    const imageData = "A".repeat(300 * 1024);
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), "pinkie-chat-history-thumb-"));
    testState.sessionStorePath = path.join(dir, "sessions.json");
    try {
      await writeSessionStore({
        entries: {
          main: {
            sessionId: SESSION_ID,
            sessionFile: path.join(dir, `${SESSION_ID}.jsonl`),
            updatedAt: Date.now(),
          },
        },
      });
      const lines = [
        {
          message: {
            role: "user",
            timestamp: 1,
            MediaPath: mediaFile,
            content: [
              { type: "text", text: "这个是什么？" },
              { type: "image", mimeType: "image/png", data: imageData },
            ],
          },
        },
        { message: { role: "assistant", timestamp: 2, content: "是一只猫。" } },
      ].map((line) => JSON.stringify(line));
      await fs.writeFile(path.join(dir, `${SESSION_ID}.jsonl`), lines.join("\n"), "utf-8");

      const res = await rpcReq<{ messages?: unknown[] }>(ws, "chat.history", {
        sessionKey: "main",
        limit: 50,
      });

      expect(res.ok).toBe(true);
      const messages = res.payload?.messages ?? [];
      const serialized = JSON.stringify(messages);
      expect(serialized).not.toContain("[chat.history omitted: message too large]");
      expect(serialized).not.toContain(imageData.slice(0, 1024));
      expect(serialized).toContain("这个是什么？");
      expect(serialized).toContain(THUMB_DATA);
      const user = messages.find((message) => (message as { role?: string }).role === "user") as {
        __openclaw?: Record<string, unknown>;
      };
      expect(user.__openclaw?.pinkieImageThumbnail).toBe(true);
      expect(serialized).toContain("是一只猫。");
    } finally {
      testState.sessionStorePath = undefined;
      await fs.rm(mediaFile, { force: true });
      await fs.rm(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
    }
  });
});
