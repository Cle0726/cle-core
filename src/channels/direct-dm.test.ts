// Direct-DM facade tests cover context shaping, defaults, and deliver normalization.
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  resolveBuilder: vi.fn(),
  createPipeline: vi.fn(),
  runPrepared: vi.fn(),
  normalizePayload: vi.fn(),
}));

vi.mock("../plugin-sdk/inbound-envelope.js", () => ({
  resolveInboundRouteEnvelopeBuilderWithRuntime: mocks.resolveBuilder,
}));
vi.mock("../plugin-sdk/reply-payload.js", () => ({
  normalizeOutboundReplyPayload: mocks.normalizePayload,
}));
vi.mock("./message/reply-pipeline.js", () => ({
  createChannelReplyPipeline: mocks.createPipeline,
}));
vi.mock("./turn/kernel.js", () => ({
  runPreparedInboundReply: mocks.runPrepared,
}));

import { dispatchInboundDirectDmWithRuntime } from "./direct-dm.js";

const route = { agentId: "agent-1", sessionKey: "sess-1", accountId: "route-acct" };

function makeParams(overrides: Record<string, unknown> = {}) {
  const finalizeInboundContext = vi.fn((ctx: unknown) => ({ ...(ctx as object), finalized: true }));
  const dispatch = vi.fn(async () => undefined);
  const runtime = {
    channel: {
      routing: { resolveAgentRoute: vi.fn() },
      session: {
        resolveStorePath: vi.fn(),
        readSessionUpdatedAt: vi.fn(),
        recordInboundSession: vi.fn(),
      },
      reply: {
        resolveEnvelopeFormatOptions: vi.fn(),
        formatAgentEnvelope: vi.fn(),
        finalizeInboundContext,
        dispatchReplyWithBufferedBlockDispatcher: dispatch,
      },
    },
  };
  return {
    params: {
      cfg: { session: { store: "store-x" } },
      runtime,
      channel: "demo",
      channelLabel: "Demo",
      accountId: "acct",
      peer: { kind: "direct", id: "peer-1" },
      senderId: "s1",
      senderAddress: "demo:s1",
      recipientAddress: "demo:bot",
      conversationLabel: "Alice",
      rawBody: "hello",
      messageId: "m1",
      deliver: vi.fn(async () => undefined),
      onRecordError: vi.fn(),
      onDispatchError: vi.fn(),
      ...overrides,
    } as never,
    finalizeInboundContext,
    dispatch,
    runtime,
  };
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.resolveBuilder.mockReturnValue({
    route,
    buildEnvelope: vi.fn(() => ({ storePath: "/store", body: "ENV(hello)" })),
  });
  mocks.createPipeline.mockReturnValue({ onModelSelected: vi.fn(), prefix: "p" });
  mocks.runPrepared.mockImplementation(async (args: { runDispatch: () => Promise<unknown> }) => {
    await args.runDispatch();
  });
  mocks.normalizePayload.mockImplementation((p: unknown) => ({ normalized: p }));
});

describe("dispatchInboundDirectDmWithRuntime", () => {
  it("builds the finalized context with defaults and returns route/storePath/ctx", async () => {
    const { params, finalizeInboundContext } = makeParams();
    const result = await dispatchInboundDirectDmWithRuntime(params);
    expect(finalizeInboundContext).toHaveBeenCalledWith(
      expect.objectContaining({
        Body: "ENV(hello)",
        BodyForAgent: "hello",
        RawBody: "hello",
        CommandBody: "hello",
        From: "demo:s1",
        To: "demo:bot",
        SessionKey: "sess-1",
        AccountId: "route-acct",
        ChatType: "direct",
        Provider: "demo",
        Surface: "demo",
        OriginatingChannel: "demo",
        OriginatingTo: "demo:bot",
        MessageSid: "m1",
        MessageSidFull: "m1",
      }),
    );
    expect(result.route).toBe(route);
    expect(result.storePath).toBe("/store");
    expect(result.ctxPayload).toMatchObject({ finalized: true });
  });

  it("honors explicit overrides and extraContext", async () => {
    const { params, finalizeInboundContext } = makeParams({
      bodyForAgent: "agent-body",
      commandBody: "cmd",
      provider: "prov",
      surface: "surf",
      originatingChannel: "orig",
      originatingTo: "orig-to",
      extraContext: { Extra: 1 },
    });
    await dispatchInboundDirectDmWithRuntime(params);
    expect(finalizeInboundContext).toHaveBeenCalledWith(
      expect.objectContaining({
        BodyForAgent: "agent-body",
        CommandBody: "cmd",
        Provider: "prov",
        Surface: "surf",
        OriginatingChannel: "orig",
        OriginatingTo: "orig-to",
        Extra: 1,
      }),
    );
  });

  it("falls back to the param accountId when the route has none", async () => {
    mocks.resolveBuilder.mockReturnValue({
      route: { agentId: "a", sessionKey: "k" },
      buildEnvelope: vi.fn(() => ({ storePath: "/s", body: "b" })),
    });
    const { params, finalizeInboundContext } = makeParams();
    await dispatchInboundDirectDmWithRuntime(params);
    expect(finalizeInboundContext).toHaveBeenCalledWith(
      expect.objectContaining({ AccountId: "acct" }),
    );
    expect(mocks.createPipeline).toHaveBeenCalledWith(
      expect.objectContaining({ accountId: "acct", agentId: "a" }),
    );
  });

  it("passes session and record wiring to the prepared reply runner", async () => {
    const { params, runtime } = makeParams();
    await dispatchInboundDirectDmWithRuntime(params);
    expect(mocks.runPrepared).toHaveBeenCalledWith(
      expect.objectContaining({
        channel: "demo",
        accountId: "route-acct",
        routeSessionKey: "sess-1",
        storePath: "/store",
        recordInboundSession: runtime.channel.session.recordInboundSession,
      }),
    );
  });

  it("normalizes object payloads on deliver and uses empty payload otherwise", async () => {
    const { params, dispatch } = makeParams();
    await dispatchInboundDirectDmWithRuntime(params);
    const options = (
      dispatch.mock.calls[0] as unknown as [
        { dispatcherOptions: { deliver: (p: unknown) => Promise<void>; onError: unknown } },
      ]
    )[0];
    await options.dispatcherOptions.deliver({ text: "hi" });
    await options.dispatcherOptions.deliver(null);
    const deliver = (params as { deliver: ReturnType<typeof vi.fn> }).deliver;
    expect(deliver).toHaveBeenNthCalledWith(1, { normalized: { text: "hi" } });
    expect(deliver).toHaveBeenNthCalledWith(2, {});
    expect(options.dispatcherOptions.onError).toBe(
      (params as { onDispatchError: unknown }).onDispatchError,
    );
  });
});
