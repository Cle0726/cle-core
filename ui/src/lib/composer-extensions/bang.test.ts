// Control UI tests cover the composer `!`-command controller: intercept, config and input tagging.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createComposerBangController } from "./bang.ts";
import type { BangHost, BangSendRequest } from "./bang.ts";

type Reply = (ok: boolean, result: unknown) => void;

function makeHost(
  handler: (method: string, params: Record<string, unknown>) => unknown = () => ({}),
): BangHost & {
  request: ReturnType<typeof vi.fn>;
  toast: ReturnType<typeof vi.fn>;
  setHint: ReturnType<typeof vi.fn>;
  setCommandTag: ReturnType<typeof vi.fn>;
  restoreComposerText: ReturnType<typeof vi.fn>;
  confirmRun: ReturnType<typeof vi.fn>;
} {
  return {
    request: vi.fn(async (method: string, params: Record<string, unknown>) =>
      handler(method, params),
    ),
    toast: vi.fn(),
    setHint: vi.fn(),
    setCommandTag: vi.fn(),
    restoreComposerText: vi.fn(),
    confirmRun: vi.fn(async () => true),
  };
}

function req(message: unknown, idempotencyKey?: unknown): BangSendRequest {
  return { params: { message, idempotencyKey } };
}

describe("createComposerBangController config", () => {
  it("reads the enabled flag from the gateway", async () => {
    const host = makeHost(() => ({ enabled: true }));
    const ctl = createComposerBangController(host);
    expect(ctl.isEnabled()).toBe(false);
    await expect(ctl.readConfig()).resolves.toBe(true);
    expect(ctl.isEnabled()).toBe(true);
    expect(host.request).toHaveBeenCalledWith("pinkie.shell.config.get", {});
  });

  it("keeps the previous state when the config read rejects", async () => {
    const host = makeHost();
    host.request.mockRejectedValue(new Error("offline"));
    const ctl = createComposerBangController(host);
    await expect(ctl.readConfig()).resolves.toBe(false);
    expect(ctl.isEnabled()).toBe(false);
  });

  it("treats a non-true enabled value as disabled", async () => {
    const host = makeHost(() => ({ enabled: "yes" }));
    const ctl = createComposerBangController(host);
    await expect(ctl.readConfig()).resolves.toBe(false);
  });

  it("setEnabled adopts the state the gateway reports", async () => {
    const host = makeHost(() => ({ enabled: true }));
    const ctl = createComposerBangController(host);
    await expect(ctl.setEnabled(true)).resolves.toBe(true);
    expect(ctl.isEnabled()).toBe(true);
    expect(host.request).toHaveBeenCalledWith("pinkie.shell.config.set", { enabled: true });
  });

  it("setEnabled propagates gateway failures", async () => {
    const host = makeHost();
    host.request.mockRejectedValue(new Error("nope"));
    const ctl = createComposerBangController(host);
    await expect(ctl.setEnabled(false)).rejects.toThrow("nope");
  });
});

describe("createComposerBangController intercept", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it("ignores non-string, empty-session and non-bang messages without any request", async () => {
    const host = makeHost();
    const ctl = createComposerBangController(host);
    const reply = vi.fn<Reply>();
    await expect(ctl.intercept("s1", req(42), reply)).resolves.toBe(false);
    await expect(ctl.intercept("", req("!ls"), reply)).resolves.toBe(false);
    await expect(ctl.intercept("s1", req("hello"), reply)).resolves.toBe(false);
    expect(host.request).not.toHaveBeenCalled();
    expect(reply).not.toHaveBeenCalled();
  });

  it("lets the message through when the feature is disabled", async () => {
    const host = makeHost(() => ({ enabled: false }));
    const ctl = createComposerBangController(host);
    const reply = vi.fn<Reply>();
    await expect(ctl.intercept("s1", req("!ls"), reply)).resolves.toBe(false);
    expect(host.request).toHaveBeenCalledTimes(1);
    expect(reply).not.toHaveBeenCalled();
  });

  it("reads config only once across calls", async () => {
    const host = makeHost(() => ({ enabled: false }));
    const ctl = createComposerBangController(host);
    const reply = vi.fn<Reply>();
    await ctl.intercept("s1", req("!ls"), reply);
    await ctl.intercept("s1", req("!pwd"), reply);
    expect(host.request).toHaveBeenCalledTimes(1);
  });

  it("rewrites `!!text` in place when enabled", async () => {
    const host = makeHost(() => ({ enabled: true }));
    const ctl = createComposerBangController(host);
    const request = req("!!hi");
    await expect(ctl.intercept("s1", request, vi.fn<Reply>())).resolves.toBe("rewrite");
    expect(request.params.message).toBe("!hi");
  });

  it("does not rewrite a lone bang followed by whitespace", async () => {
    const host = makeHost(() => ({ enabled: true }));
    const ctl = createComposerBangController(host);
    const request = req("! hi");
    await expect(ctl.intercept("s1", request, vi.fn<Reply>())).resolves.toBe(false);
    expect(request.params.message).toBe("! hi");
  });

  it("runs a command and replies ok with the idempotency key", async () => {
    const host = makeHost((method) =>
      method === "pinkie.shell.config.get" ? { enabled: true } : { status: "done" },
    );
    const ctl = createComposerBangController(host);
    const reply = vi.fn<Reply>();
    await expect(ctl.intercept("s1", req("!ls -la ", "run-1"), reply)).resolves.toBe(true);
    expect(host.setHint).toHaveBeenCalledWith("");
    expect(host.request).toHaveBeenLastCalledWith(
      "pinkie.shell.run",
      { sessionKey: "s1", command: "ls -la" },
      30_000,
    );
    expect(reply).toHaveBeenCalledWith(true, { status: "ok", runId: "run-1" });
  });

  it("replies with a null runId when no idempotency key is a string", async () => {
    const host = makeHost((method) =>
      method === "pinkie.shell.config.get" ? { enabled: true } : {},
    );
    const ctl = createComposerBangController(host);
    const reply = vi.fn<Reply>();
    await ctl.intercept("s1", req("!ls", 7), reply);
    expect(reply).toHaveBeenCalledWith(true, { status: "ok", runId: null });
  });

  it("re-runs with confirmed=true after the user approves", async () => {
    const host = makeHost((method, params) => {
      if (method === "pinkie.shell.config.get") {
        return { enabled: true };
      }
      return params.confirmed
        ? { status: "done" }
        : { status: "confirm", command: "rm x", cwd: "/t" };
    });
    const ctl = createComposerBangController(host);
    const reply = vi.fn<Reply>();
    await expect(ctl.intercept("s1", req("!rm x"), reply)).resolves.toBe(true);
    expect(host.confirmRun).toHaveBeenCalledWith("rm x", "/t");
    expect(host.request).toHaveBeenLastCalledWith(
      "pinkie.shell.run",
      { sessionKey: "s1", command: "rm x", confirmed: true },
      30_000,
    );
    expect(reply).toHaveBeenCalledWith(true, { status: "ok", runId: null });
  });

  it("refuses quietly and restores the text when the user declines", async () => {
    const host = makeHost((method) =>
      method === "pinkie.shell.config.get"
        ? { enabled: true }
        : { status: "confirm", command: "rm x", cwd: "/t" },
    );
    host.confirmRun.mockResolvedValue(false);
    const ctl = createComposerBangController(host);
    const reply = vi.fn<Reply>();
    await expect(ctl.intercept("s1", req("!rm x"), reply)).resolves.toBe(true);
    expect(reply).toHaveBeenCalledWith(false, "没有跑");
    expect(host.setHint).not.toHaveBeenCalledWith("没有跑");
    expect(host.restoreComposerText).not.toHaveBeenCalled();
    vi.runAllTimers();
    expect(host.restoreComposerText).toHaveBeenCalledWith("!rm x");
  });

  it("surfaces a run failure as a hint and restores the text", async () => {
    const host = makeHost((method) => {
      if (method === "pinkie.shell.config.get") {
        return { enabled: true };
      }
      throw new Error("boom");
    });
    const ctl = createComposerBangController(host);
    const reply = vi.fn<Reply>();
    await expect(ctl.intercept("s1", req("!ls"), reply)).resolves.toBe(true);
    expect(reply).toHaveBeenCalledWith(false, "boom");
    expect(host.setHint).toHaveBeenLastCalledWith("boom");
    vi.runAllTimers();
    expect(host.restoreComposerText).toHaveBeenCalledWith("!ls");
  });

  it("falls back to the default message when the error has none", async () => {
    const host = makeHost((method) => {
      if (method === "pinkie.shell.config.get") {
        return { enabled: true };
      }
      throw {};
    });
    const ctl = createComposerBangController(host);
    const reply = vi.fn<Reply>();
    await ctl.intercept("s1", req("!ls"), reply);
    expect(reply).toHaveBeenCalledWith(false, "命令没跑成");
  });

  it("turns itself off and sends normally when the gateway says the feature is off", async () => {
    const host = makeHost((method) => {
      if (method === "pinkie.shell.config.get") {
        return { enabled: true };
      }
      throw new Error("这个功能还没打开");
    });
    const ctl = createComposerBangController(host);
    const reply = vi.fn<Reply>();
    await expect(ctl.intercept("s1", req("!ls"), reply)).resolves.toBe(false);
    expect(ctl.isEnabled()).toBe(false);
    expect(reply).not.toHaveBeenCalled();
  });

  it("drops hint and draft restore when the captured draft owner loses ownership mid-flight", async () => {
    let rejectRun!: (error: Error) => void;
    const host = makeHost((method) => {
      if (method === "pinkie.shell.config.get") {
        return { enabled: true };
      }
      return new Promise((_, reject) => {
        rejectRun = reject;
      });
    });
    let owns = true;
    const owner = {
      stillOwns: () => owns,
      setHint: vi.fn(),
      restoreComposerText: vi.fn(),
      paintTag: vi.fn(),
    };
    host.captureDraftOwner = vi.fn(() => owner);
    const ctl = createComposerBangController(host);
    const reply = vi.fn<Reply>();

    const pending = ctl.intercept("session-a", req("!ls"), reply);
    await vi.waitFor(() => expect(rejectRun).toBeTypeOf("function"));
    owns = false;
    rejectRun(new Error("合成拒绝"));
    await expect(pending).resolves.toBe(true);
    vi.runAllTimers();

    expect(host.captureDraftOwner).toHaveBeenCalledWith("session-a");
    expect(reply).toHaveBeenCalledWith(false, "合成拒绝");
    expect(owner.setHint).toHaveBeenCalledTimes(1);
    expect(owner.setHint).toHaveBeenCalledWith("");
    expect(owner.restoreComposerText).not.toHaveBeenCalled();
    expect(owner.paintTag).not.toHaveBeenCalled();
  });

  it("skips delayed restore if ownership is lost between refusal and restore tick", async () => {
    let owns = true;
    const owner = {
      stillOwns: () => owns,
      setHint: vi.fn(),
      restoreComposerText: vi.fn(),
    };
    const host = makeHost((method) => {
      if (method === "pinkie.shell.config.get") {
        return { enabled: true };
      }
      throw new Error("失败");
    });
    host.captureDraftOwner = vi.fn(() => owner);
    const ctl = createComposerBangController(host);
    const reply = vi.fn<Reply>();

    await expect(ctl.intercept("session-a", req("!ls"), reply)).resolves.toBe(true);
    expect(owner.setHint).toHaveBeenLastCalledWith("失败");
    owns = false;
    vi.runAllTimers();
    expect(owner.restoreComposerText).not.toHaveBeenCalled();
  });

  it("repaints tag on completion only while the originating owner still owns the session", async () => {
    let resolveRun!: (value: unknown) => void;
    const host = makeHost((method) => {
      if (method === "pinkie.shell.config.get") {
        return { enabled: true };
      }
      return new Promise((resolve) => {
        resolveRun = resolve;
      });
    });
    let owns = true;
    const owner = {
      stillOwns: () => owns,
      setHint: vi.fn(),
      restoreComposerText: vi.fn(),
      paintTag: vi.fn(),
    };
    host.captureDraftOwner = vi.fn(() => owner);
    const ctl = createComposerBangController(host);

    const first = ctl.intercept("session-a", req("!ls"), vi.fn<Reply>());
    await vi.waitFor(() => expect(resolveRun).toBeTypeOf("function"));
    resolveRun({ status: "ok" });
    await first;
    expect(owner.paintTag).toHaveBeenCalledTimes(1);

    resolveRun = undefined as unknown as (value: unknown) => void;
    const second = ctl.intercept("session-a", req("!pwd"), vi.fn<Reply>());
    await vi.waitFor(() => expect(resolveRun).toBeTypeOf("function"));
    owns = false;
    resolveRun({ status: "ok" });
    await second;
    expect(owner.paintTag).toHaveBeenCalledTimes(1);
  });
});

describe("createComposerBangController onComposerInput", () => {
  it("clears the hint only for trusted input", () => {
    const host = makeHost();
    const ctl = createComposerBangController(host);
    ctl.onComposerInput("abc", false);
    expect(host.setHint).not.toHaveBeenCalled();
    ctl.onComposerInput("abc", true);
    expect(host.setHint).toHaveBeenCalledWith("");
  });

  it("tags a command only when enabled", async () => {
    const host = makeHost(() => ({ enabled: true }));
    const ctl = createComposerBangController(host);
    ctl.onComposerInput("!ls", true);
    expect(host.setCommandTag).toHaveBeenLastCalledWith(false);
    await ctl.readConfig();
    ctl.onComposerInput("!ls", true);
    expect(host.setCommandTag).toHaveBeenLastCalledWith(true);
    ctl.onComposerInput("!!ls", true);
    expect(host.setCommandTag).toHaveBeenLastCalledWith(false);
  });
});
