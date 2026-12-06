// Cross-package wire contract: the real browser client's connect frame must
// satisfy the gateway protocol's own runtime validators, with and without
// auth/custom client metadata. Regression guard for the illegal top-level
// `nonce` and missing `client.platform` that previously broke the handshake.

import { describe, expect, it } from "vitest";
import {
  GatewayClient,
  type GatewaySocket,
} from "../../apps/metre-web/src/transport/gateway-client.js";
import {
  validateConnectParams,
  validateRequestFrame,
} from "../../packages/gateway-protocol/src/index.js";

interface FakeSocket extends GatewaySocket {
  readonly sent: string[];
  fire(type: string, event?: { readonly data?: unknown }): void;
}

function fakeSocket(): FakeSocket {
  const listeners = new Map<string, Array<(event?: { readonly data?: unknown }) => void>>();
  return {
    readyState: 1,
    sent: [],
    addEventListener(type, listener) {
      const list = listeners.get(type) ?? [];
      list.push(listener);
      listeners.set(type, list);
    },
    fire(type, event) {
      for (const listener of listeners.get(type) ?? []) {
        listener(event);
      }
    },
    send(data) {
      this.sent.push(data);
    },
    close() {},
  };
}

function captureConnectFrame(
  ports: Partial<ConstructorParameters<typeof GatewayClient>[0]> = {},
): unknown {
  const socket = fakeSocket();
  const client = new GatewayClient({
    socketFactory: { connect: () => socket },
    scheduler: {
      setTimeout: () => 1,
      clearTimeout: () => {},
    },
    url: "ws://localhost/ws",
    ...ports,
  });
  client.start();
  socket.fire("open");
  client.handleFrame({
    type: "event",
    event: "connect.challenge",
    payload: { nonce: "challenge-nonce" },
  });
  expect(socket.sent).toHaveLength(1);
  return JSON.parse(socket.sent[0] ?? "{}") as unknown;
}

function expectValidConnectFrame(frame: unknown): void {
  expect(validateRequestFrame(frame)).toBe(true);
  expect(validateRequestFrame.errors).toBeNull();
  const params = (frame as { params?: unknown }).params;
  expect(validateConnectParams(params)).toBe(true);
  expect(validateConnectParams.errors).toBeNull();
}

describe("metre-web connect frame / gateway protocol contract", () => {
  it("accepts the default connect frame", () => {
    expectValidConnectFrame(captureConnectFrame({}));
  });

  it("accepts a connect frame with token, custom platform, and custom scopes", () => {
    expectValidConnectFrame(
      captureConnectFrame({
        token: "test-token",
        platform: "MacIntel",
        scopes: ["operator.read", "operator.write"],
      }),
    );
  });
});
