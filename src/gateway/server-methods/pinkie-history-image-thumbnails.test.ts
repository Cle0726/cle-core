/** C.le. coverage for Super Pinkie patch apply-history-image-thumbnails (K3 #19). */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const sanitize = vi.hoisted(() => vi.fn());
vi.mock("../../agents/tool-images.js", () => ({ sanitizeContentBlocksImages: sanitize }));

import { pinkieSlimOversizedUserRecord } from "../pinkie-oversized-user-record.js";
import {
  clearPinkieHistoryThumbCache,
  pinkieThumbnailOversizedImages,
} from "./pinkie-history-image-thumbnails.js";

let stateRoot = "";

beforeEach(() => {
  stateRoot = fs.mkdtempSync(path.join(os.tmpdir(), "pinkie-history-thumbs-"));
  vi.stubEnv("OPENCLAW_STATE_DIR", stateRoot);
  clearPinkieHistoryThumbCache();
  sanitize.mockReset();
  sanitize.mockImplementation(async (blocks: Array<{ mimeType?: string }>) => [
    { type: "image", mimeType: blocks[0]?.mimeType ?? "image/png", data: "thumb" },
  ]);
});

afterEach(() => {
  vi.unstubAllEnvs();
  fs.rmSync(stateRoot, { recursive: true, force: true });
});

const big = "A".repeat(200 * 1024);

function userWithInlineImage(text: string, mimeType = "image/jpeg") {
  return {
    role: "user",
    content: [
      { type: "text", text },
      { type: "image", mimeType, data: big },
    ],
    __openclaw: { id: "msg-1" },
  };
}

describe("C.le. history image thumbnails (apply-history-image-thumbnails)", () => {
  it("an oversized user image becomes a thumbnail and the words stay", async () => {
    const [out] = (await pinkieThumbnailOversizedImages(
      [userWithInlineImage("这个是什么？")],
      128 * 1024,
    )) as Array<Record<string, unknown>>;
    expect(out?.content).toEqual([
      { type: "text", text: "这个是什么？" },
      { type: "image", mimeType: "image/jpeg", data: "thumb" },
    ]);
    expect(out?.__openclaw).toEqual({ id: "msg-1", pinkieImageThumbnail: true });
    expect(sanitize).toHaveBeenCalledWith(
      [{ type: "image", data: big, mimeType: "image/jpeg" }],
      "chat.history",
      { maxDimensionPx: 640, maxBytes: 80 * 1024 },
    );
  });

  it("without an image processor the image is dropped but the text is kept", async () => {
    sanitize.mockRejectedValue(new Error("no sharp"));
    const [out] = (await pinkieThumbnailOversizedImages(
      [userWithInlineImage("看图")],
      128 * 1024,
    )) as Array<Record<string, unknown>>;
    expect(out?.content).toEqual([{ type: "text", text: "看图" }]);
  });

  it("small messages and assistant messages are untouched (guard)", async () => {
    const small = [
      {
        role: "user",
        content: [
          { type: "text", text: "hi" },
          { type: "image", data: "x" },
        ],
      },
      { role: "assistant", content: [{ type: "image", mimeType: "image/png", data: big }] },
    ];
    expect(await pinkieThumbnailOversizedImages(small, 128 * 1024)).toBe(small);
    expect(sanitize).not.toHaveBeenCalled();
  });

  it("re-reads an image the reader left on disk from <configDir>/media", async () => {
    const inbound = path.join(stateRoot, "media", "inbound");
    fs.mkdirSync(inbound, { recursive: true });
    const file = path.join(inbound, "a.png");
    fs.writeFileSync(file, Buffer.from("png-bytes"));
    const message = {
      role: "user",
      MediaPath: file,
      content: [
        { type: "text", text: "图在这" },
        { type: "image", mimeType: "image/png", pinkieDataOnDisk: true },
      ],
    };
    const [out] = (await pinkieThumbnailOversizedImages([message], 128 * 1024)) as Array<
      Record<string, unknown>
    >;
    expect(sanitize.mock.calls[0]?.[0]).toEqual([
      { type: "image", data: Buffer.from("png-bytes").toString("base64"), mimeType: "image/png" },
    ]);
    expect(out?.content).toEqual([
      { type: "text", text: "图在这" },
      { type: "image", mimeType: "image/png", data: "thumb" },
    ]);
  });

  it("does not read a media path outside <configDir>/media (guard)", async () => {
    const outside = path.join(stateRoot, "secret.png");
    fs.writeFileSync(outside, Buffer.from("nope"));
    const message = {
      role: "user",
      MediaPath: path.join(stateRoot, "media", "..", "secret.png"),
      content: [
        { type: "text", text: "逃逸" },
        { type: "image", mimeType: "image/png", pinkieDataOnDisk: true },
      ],
    };
    const [out] = (await pinkieThumbnailOversizedImages([message], 128 * 1024)) as Array<
      Record<string, unknown>
    >;
    expect(sanitize).not.toHaveBeenCalled();
    expect(out?.content).toEqual([{ type: "text", text: "逃逸" }]);
  });

  it("the reader keeps an oversized user line without its inline image", () => {
    const line = JSON.stringify({
      id: "u1",
      parentId: null,
      message: {
        role: "user",
        MediaPath: "/x.png",
        content: [
          { type: "text", text: "这个是什么？" },
          { type: "image", mimeType: "image/png", data: "B".repeat(300 * 1024) },
        ],
      },
    });
    const slim = pinkieSlimOversizedUserRecord(line) as { message: Record<string, unknown> };
    expect(slim.message.content).toEqual([
      { type: "text", text: "这个是什么？" },
      { type: "image", mimeType: "image/png", pinkieDataOnDisk: true },
    ]);
    expect(slim.message.MediaPath).toBe("/x.png");
  });

  it("the reader leaves assistant lines and image-less user lines to the placeholder (guard)", () => {
    expect(
      pinkieSlimOversizedUserRecord(
        JSON.stringify({ message: { role: "assistant", content: [{ type: "image", data: "z" }] } }),
      ),
    ).toBeNull();
    expect(
      pinkieSlimOversizedUserRecord(
        JSON.stringify({
          message: { role: "user", content: [{ type: "text", text: "x".repeat(300 * 1024) }] },
        }),
      ),
    ).toBeNull();
  });
});
