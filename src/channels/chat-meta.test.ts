// Chat meta tests cover ordered built-in channel metadata accessors.
import { describe, expect, it } from "vitest";
import { getChatChannelMeta, listChatChannels } from "./chat-meta.js";
import { CHAT_CHANNEL_ORDER } from "./ids.js";

describe("chat-meta", () => {
  it("lists channels in configured display order", () => {
    const listed = listChatChannels();
    expect(listed.map((meta) => meta.id)).toEqual(
      CHAT_CHANNEL_ORDER.filter((id) => listed.some((meta) => meta.id === id)),
    );
    expect(listed.length).toBeGreaterThan(0);
  });

  it("returns the same metadata object for an id on repeated reads", () => {
    const id = CHAT_CHANNEL_ORDER[0];
    expect(getChatChannelMeta(id)).toBe(getChatChannelMeta(id));
    expect(getChatChannelMeta(id).id).toBe(id);
  });
});
