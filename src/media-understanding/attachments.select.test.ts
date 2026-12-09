// Attachment selection tests cover capability filtering, ordering preferences,
// max-count policy, and malformed-record tolerance.
import { describe, expect, it } from "vitest";
import { selectAttachments } from "./attachments.select.js";
import type { MediaAttachment } from "./types.js";

const img = (index: number, extra: Partial<MediaAttachment> = {}): MediaAttachment => ({
  index,
  mime: "image/png",
  ...extra,
});
const aud = (index: number, extra: Partial<MediaAttachment> = {}): MediaAttachment => ({
  index,
  mime: "audio/ogg",
  ...extra,
});
const vid = (index: number, extra: Partial<MediaAttachment> = {}): MediaAttachment => ({
  index,
  mime: "video/mp4",
  ...extra,
});

const indexes = (items: MediaAttachment[]) => items.map((item) => item.index);

describe("selectAttachments", () => {
  it("returns nothing when no attachment matches the capability", () => {
    expect(selectAttachments({ capability: "audio", attachments: [img(0)] })).toEqual([]);
    expect(selectAttachments({ capability: "image", attachments: [] })).toEqual([]);
  });

  it("filters by capability", () => {
    const attachments = [img(0), aud(1), vid(2)];
    expect(indexes(selectAttachments({ capability: "image", attachments }))).toEqual([0]);
    expect(indexes(selectAttachments({ capability: "audio", attachments }))).toEqual([1]);
    expect(indexes(selectAttachments({ capability: "video", attachments }))).toEqual([2]);
  });

  it("selects only the first match by default", () => {
    const result = selectAttachments({ capability: "image", attachments: [img(0), img(1)] });
    expect(indexes(result)).toEqual([0]);
  });

  it("skips audio that was already transcribed", () => {
    const result = selectAttachments({
      capability: "audio",
      attachments: [aud(0, { alreadyTranscribed: true }), aud(1)],
    });
    expect(indexes(result)).toEqual([1]);
  });

  it("still selects already-transcribed non-audio capabilities", () => {
    const result = selectAttachments({
      capability: "image",
      attachments: [img(0, { alreadyTranscribed: true })],
    });
    expect(indexes(result)).toEqual([0]);
  });

  it("returns up to maxAttachments in mode all", () => {
    const attachments = [img(0), img(1), img(2)];
    const result = selectAttachments({
      capability: "image",
      attachments,
      policy: { mode: "all", maxAttachments: 2 },
    });
    expect(indexes(result)).toEqual([0, 1]);
  });

  it("defaults mode all to a single attachment and clamps zero to one", () => {
    const attachments = [img(0), img(1)];
    expect(
      indexes(selectAttachments({ capability: "image", attachments, policy: { mode: "all" } })),
    ).toEqual([0]);
    expect(
      indexes(
        selectAttachments({
          capability: "image",
          attachments,
          policy: { mode: "all", maxAttachments: 0 },
        }),
      ),
    ).toEqual([0]);
  });

  it("ignores maxAttachments in first mode", () => {
    const result = selectAttachments({
      capability: "image",
      attachments: [img(0), img(1), img(2)],
      policy: { mode: "first", maxAttachments: 3 },
    });
    expect(indexes(result)).toEqual([0]);
  });

  it("prefers the last attachment when configured", () => {
    const result = selectAttachments({
      capability: "image",
      attachments: [img(0), img(1), img(2)],
      policy: { prefer: "last" },
    });
    expect(indexes(result)).toEqual([2]);
  });

  it("orders path-bearing attachments first for prefer path", () => {
    const result = selectAttachments({
      capability: "image",
      attachments: [img(0), img(1, { path: "/tmp/a.png" }), img(2, { path: "/tmp/b.png" })],
      policy: { prefer: "path", mode: "all", maxAttachments: 3 },
    });
    expect(indexes(result)).toEqual([1, 2, 0]);
  });

  it("orders url-bearing attachments first for prefer url", () => {
    const result = selectAttachments({
      capability: "image",
      attachments: [img(0, { path: "/tmp/a.png" }), img(1, { url: "https://example.com/b.png" })],
      policy: { prefer: "url", mode: "all", maxAttachments: 2 },
    });
    expect(indexes(result)).toEqual([1, 0]);
  });

  it("does not mutate the input array", () => {
    const attachments = [img(0), img(1)];
    selectAttachments({ capability: "image", attachments, policy: { prefer: "last" } });
    expect(indexes(attachments)).toEqual([0, 1]);
  });

  it("drops malformed attachment records", () => {
    const attachments = [
      null,
      "nope",
      { mime: "image/png" },
      { index: 1, mime: "image/png", path: 5 },
      { index: 2, mime: "image/png", url: 5 },
      { index: 3, mime: 5 },
      { index: 4, mime: "image/png", alreadyTranscribed: "yes" },
      img(5),
    ] as unknown as MediaAttachment[];
    const result = selectAttachments({
      capability: "image",
      attachments,
      policy: { mode: "all", maxAttachments: 10 },
    });
    expect(indexes(result)).toEqual([5]);
  });

  it("tolerates a non-array attachments value", () => {
    const result = selectAttachments({
      capability: "image",
      attachments: undefined as unknown as MediaAttachment[],
    });
    expect(result).toEqual([]);
  });
});
