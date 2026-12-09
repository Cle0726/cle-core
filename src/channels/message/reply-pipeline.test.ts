// Reply-pipeline tests cover transform resolution, typing callbacks, and delivery-mode passthrough.
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  getLoadedChannelPluginForRead: vi.fn(),
  normalizeAnyChannelId: vi.fn(),
  createReplyPrefixOptions: vi.fn(),
  createTypingCallbacks: vi.fn(),
  resolveSourceReplyDeliveryMode: vi.fn(),
}));

vi.mock("../plugins/registry-loaded-read.js", () => ({
  getLoadedChannelPluginForRead: mocks.getLoadedChannelPluginForRead,
}));
vi.mock("../registry-normalize.js", () => ({
  normalizeAnyChannelId: mocks.normalizeAnyChannelId,
}));
vi.mock("../reply-prefix.js", () => ({
  createReplyPrefixContext: vi.fn(),
  createReplyPrefixOptions: mocks.createReplyPrefixOptions,
}));
vi.mock("../typing.js", () => ({
  createTypingCallbacks: mocks.createTypingCallbacks,
}));
vi.mock("../../auto-reply/reply/source-reply-delivery-mode.js", () => ({
  resolveSourceReplyDeliveryMode: mocks.resolveSourceReplyDeliveryMode,
}));

import {
  createChannelReplyPipeline,
  resolveChannelSourceReplyDeliveryMode,
} from "./reply-pipeline.js";

const cfg = {} as never;

beforeEach(() => {
  vi.clearAllMocks();
  mocks.normalizeAnyChannelId.mockImplementation((id: string) => id.toLowerCase());
  mocks.createReplyPrefixOptions.mockReturnValue({ responsePrefix: "pfx" });
  mocks.createTypingCallbacks.mockReturnValue({ onReplyStart: vi.fn() });
  mocks.getLoadedChannelPluginForRead.mockReturnValue(undefined);
});

describe("resolveChannelSourceReplyDeliveryMode", () => {
  it("delegates to the auto-reply resolver with the same params", () => {
    mocks.resolveSourceReplyDeliveryMode.mockReturnValue("message_tool_only");
    const params = { cfg, ctx: {} as never, requested: "automatic" as never };
    expect(resolveChannelSourceReplyDeliveryMode(params)).toBe("message_tool_only");
    expect(mocks.resolveSourceReplyDeliveryMode).toHaveBeenCalledWith(params);
  });
});

describe("createChannelReplyPipeline", () => {
  it("spreads prefix options and omits transform and typing when nothing is given", () => {
    const pipeline = createChannelReplyPipeline({ cfg, agentId: "a1" });
    expect(pipeline).toEqual({ responsePrefix: "pfx" });
    expect(mocks.createReplyPrefixOptions).toHaveBeenCalledWith({
      cfg,
      agentId: "a1",
      channel: undefined,
      accountId: undefined,
    });
  });

  it("uses an explicit transform without any plugin lookup", () => {
    const transform = vi.fn((p) => p);
    const pipeline = createChannelReplyPipeline({
      cfg,
      agentId: "a1",
      channel: "Slack",
      transformReplyPayload: transform,
    });
    expect(pipeline.transformReplyPayload).toBe(transform);
    expect(mocks.getLoadedChannelPluginForRead).not.toHaveBeenCalled();
  });

  it("does not build a transform without channel or explicit transform", () => {
    const pipeline = createChannelReplyPipeline({ cfg, agentId: "a1" });
    expect(pipeline.transformReplyPayload).toBeUndefined();
  });

  it("loads the plugin lazily and only once, passing payload, cfg and accountId", () => {
    const pluginTransform = vi.fn(() => ({ text: "changed" }));
    mocks.getLoadedChannelPluginForRead.mockReturnValue({
      messaging: { transformReplyPayload: pluginTransform },
    });
    const pipeline = createChannelReplyPipeline({
      cfg,
      agentId: "a1",
      channel: "Slack",
      accountId: "acct",
    });
    expect(mocks.getLoadedChannelPluginForRead).not.toHaveBeenCalled();
    const payload = { text: "orig" };
    expect(pipeline.transformReplyPayload?.(payload)).toEqual({ text: "changed" });
    pipeline.transformReplyPayload?.(payload);
    expect(mocks.getLoadedChannelPluginForRead).toHaveBeenCalledTimes(1);
    expect(mocks.getLoadedChannelPluginForRead).toHaveBeenCalledWith("slack");
    expect(pluginTransform).toHaveBeenCalledWith({ payload, cfg, accountId: "acct" });
  });

  it("falls back to the original payload when the plugin has no transform or returns nullish", () => {
    const pipeline = createChannelReplyPipeline({ cfg, agentId: "a1", channel: "slack" });
    const payload = { text: "orig" };
    expect(pipeline.transformReplyPayload?.(payload)).toBe(payload);
  });

  it("keeps the raw channel when normalization returns nothing", () => {
    mocks.normalizeAnyChannelId.mockReturnValue(undefined);
    const pipeline = createChannelReplyPipeline({ cfg, agentId: "a1", channel: "custom" });
    pipeline.transformReplyPayload?.({ text: "x" });
    expect(mocks.getLoadedChannelPluginForRead).toHaveBeenCalledWith("custom");
  });

  it("builds typing callbacks from typing params", () => {
    const typing = { start: vi.fn() } as never;
    const pipeline = createChannelReplyPipeline({ cfg, agentId: "a1", typing });
    expect(mocks.createTypingCallbacks).toHaveBeenCalledWith(typing);
    expect(pipeline.typingCallbacks).toBe(mocks.createTypingCallbacks.mock.results[0]?.value);
  });

  it("prefers prebuilt typingCallbacks over typing params", () => {
    const typingCallbacks = { onReplyStart: vi.fn() } as never;
    const pipeline = createChannelReplyPipeline({
      cfg,
      agentId: "a1",
      typing: { start: vi.fn() } as never,
      typingCallbacks,
    });
    expect(pipeline.typingCallbacks).toBe(typingCallbacks);
    expect(mocks.createTypingCallbacks).not.toHaveBeenCalled();
  });
});
