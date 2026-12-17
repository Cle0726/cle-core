// K8 §3.3: the three adapters used to spawn with `stderr: "ignore"`, so a real CLI
// startup failure (not logged in, TLS/proxy error, missing binary) vanished. These
// tests lock the replacement contract: stderr is piped, reduced to a short,
// sanitized diagnostic on the failing turn, and never carries credentials.
import { EventEmitter } from "node:events";
import { createInterface } from "node:readline";
import { PassThrough } from "node:stream";
import { describe, expect, it } from "vitest";
import { AntigravityAdapter, type AntigravityChild, type AntigravitySpawn } from "./antigravity.js";
import { ClaudeAdapter, type ClaudeSpawnImpl } from "./claude.js";
import { CodexAdapter, type CodexChildProcess, type CodexSpawn } from "./codex.js";
import type { AdapterEvent } from "./provider-adapter.js";
import { StderrBuffer } from "./stderr-diagnostics.js";

const MEDUSA = "sk-ant-0123456789abcdefghijklmnop";

describe("stderr streaming redaction", () => {
  it("redacts credential fields split by ANSI color sequences and chunks", () => {
    const buffer = new StderrBuffer();
    const synthetic = "example-sensitive-value";
    buffer.push("api_\u001b[");
    buffer.push("31mkey=");
    buffer.push(synthetic);
    expect(buffer.text()).not.toContain(synthetic);
    expect(buffer.text()).toContain("[redacted]");
  });

  it("redacts known token shapes split by colors and keeps normal colored diagnostics", () => {
    const buffer = new StderrBuffer();
    buffer.push("\u001b[31mfailed\u001b[0m: s\u001b[32m");
    buffer.push("k-exampletoken\n");
    expect(buffer.text()).toContain("failed");
    expect(buffer.text()).toContain("[redacted]");
    expect(buffer.text()).not.toContain("exampletoken");
    expect(buffer.text()).not.toContain("[31m");
  });

  it("redacts a credential field and token split across arbitrary chunks", () => {
    const buffer = new StderrBuffer();
    const synthetic = "example-sensitive-value-123456";
    buffer.push("error api_");
    buffer.push("key=");
    buffer.push(synthetic.slice(0, 9));
    buffer.push(synthetic.slice(9));
    expect(buffer.text().includes(synthetic)).toBe(false);
    buffer.push("\n");
    expect(buffer.text()).toContain("[redacted]");
    expect(buffer.text().includes(synthetic)).toBe(false);
  });

  it("decodes UTF-8 characters split across buffers and keeps a final line without newline", () => {
    const buffer = new StderrBuffer();
    const bytes = Buffer.from("错误：未登录", "utf8");
    buffer.push(bytes.subarray(0, 1));
    buffer.push(bytes.subarray(1, 5));
    buffer.push(bytes.subarray(5));
    expect(buffer.text()).toBe("错误：未登录");
  });

  it("redacts quoted credential values even before the closing quote arrives", () => {
    const buffer = new StderrBuffer();
    const synthetic = "secret value with spaces";
    buffer.push('{"api_');
    buffer.push('key":"');
    buffer.push(synthetic);
    expect(buffer.text().includes(synthetic)).toBe(false);
    buffer.push('","status":"failed"}\n');
    expect(buffer.text().includes(synthetic)).toBe(false);
    expect(buffer.text()).toContain("[redacted]");
    expect(buffer.text()).toContain("failed");
  });

  it.each(["authorization", "private_key"])("redacts a partial JSON %s value", (key) => {
    const buffer = new StderrBuffer();
    const synthetic = "synthetic value with spaces";
    buffer.push(`{"${key}":"${synthetic}`);
    expect(buffer.text()).not.toContain(synthetic);
    buffer.push('","status":"failed"}\n');
    expect(buffer.text()).not.toContain(synthetic);
    expect(buffer.text()).toContain("failed");
  });

  it("hides nested credential values", () => {
    const buffer = new StderrBuffer();
    const synthetic = "nested-synthetic-value";
    buffer.push(`{"credential":{"value":"${synthetic}"}}\n`);
    expect(buffer.text()).not.toContain(synthetic);
  });

  it.each(["sk-example", "ghp_example", "eyJexample"])(
    "redacts known token prefixes as their contents arrive",
    (synthetic) => {
      const buffer = new StderrBuffer();
      for (const char of synthetic) {
        buffer.push(char);
      }
      expect(buffer.text()).not.toContain(synthetic);
    },
  );

  it("handles split CRLF and respects configured retention limits", () => {
    const buffer = new StderrBuffer(2, 40);
    buffer.push("first\r");
    buffer.push("\nsecond\nthird");
    expect(buffer.text()).toBe("second\nthird");
    expect(buffer.size).toBe(2);
    expect(new StderrBuffer(0, 0).text()).toBe("");
    expect(() => new StderrBuffer(-1, 10)).toThrow(RangeError);
  });

  it("does not emit fragments of an oversized line, and resumes after newline", () => {
    const buffer = new StderrBuffer(20, 40);
    const synthetic = "example-sensitive-value-123456";
    buffer.push("x".repeat(41));
    buffer.push("api_");
    buffer.push("key=");
    buffer.push(synthetic);
    expect(buffer.text().includes(synthetic)).toBe(false);
    buffer.push("\n正常诊断\n");
    expect(buffer.text()).toContain("正常诊断");
    expect(buffer.text().includes(synthetic)).toBe(false);
  });
});

type StderrChild = EventEmitter & {
  stdin: PassThrough;
  stdout: PassThrough;
  stderr: PassThrough;
  kill: () => void;
};

function stderrChild(): StderrChild {
  const child = new EventEmitter() as StderrChild;
  child.stdin = new PassThrough();
  child.stdout = new PassThrough();
  child.stderr = new PassThrough();
  child.kill = () => {
    // A real child emits exit asynchronously; emitting here would recurse into close().
    setImmediate(() => child.emit("exit", 1));
  };
  return child;
}

function collect(adapter: { events(): AsyncIterable<AdapterEvent> }): {
  captured: AdapterEvent[];
  done: Promise<void>;
} {
  const captured: AdapterEvent[] = [];
  const done = (async () => {
    for await (const event of adapter.events()) {
      captured.push(event);
    }
  })();
  return { captured, done };
}

describe("claude stderr diagnostics", () => {
  it("pipes stderr and fails the live turn with a sanitized diagnostic", async () => {
    const children: StderrChild[] = [];
    const spawnImpl: ClaudeSpawnImpl = () => {
      const child = stderrChild();
      children.push(child);
      return child as never;
    };
    const adapter = new ClaudeAdapter({ spawnImpl });
    const { captured, done } = collect(adapter);
    try {
      await adapter.ensureThread({ threadId: "parent", policy: { cwd: process.cwd() } });
      const start = adapter.startTurn({ threadId: "parent", turnId: "turn", input: "hi" });
      await new Promise<void>((resolve) => {
        setImmediate(resolve);
      });
      const child = children[0]!;
      child.stderr.write(`error: not logged in\nAuthorization: Bearer ${MEDUSA}\n`);
      child.emit("exit", 1);
      await start.catch(() => undefined);
      await new Promise<void>((resolve) => {
        setImmediate(resolve);
      });
      const terminal = captured.find((event) => event.kind === "turn.terminal");
      expect(terminal?.status).toBe("failed");
      const diagnostic = String(terminal?.diagnostic ?? "");
      expect(diagnostic).toContain("not logged in");
      expect(diagnostic).not.toContain(MEDUSA);
      expect(JSON.stringify(captured)).not.toContain(MEDUSA);
    } finally {
      adapter.close();
      await done;
    }
  });
});

describe("codex stderr diagnostics", () => {
  it("pipes stderr and reports the exit diagnostic without leaking secrets", async () => {
    const child = stderrChild();
    createInterface({ input: child.stdin }).on("line", (line) => {
      const message = JSON.parse(line) as { id?: number; method?: string };
      if (!message.method || message.id === undefined) {
        return;
      }
      const result =
        message.method === "thread/start"
          ? { thread: { id: "native-parent" } }
          : message.method === "turn/start"
            ? { turn: { id: "native-turn" } }
            : {};
      child.stdout.write(JSON.stringify({ jsonrpc: "2.0", id: message.id, result }) + "\n");
    });
    const spawnImpl: CodexSpawn = () => child as unknown as CodexChildProcess;
    const adapter = new CodexAdapter({ spawnImpl });
    const { captured, done } = collect(adapter);
    try {
      await adapter.ensureThread({ threadId: "parent", policy: { cwd: process.cwd() } });
      const start = adapter.startTurn({ threadId: "parent", turnId: "turn", input: "hi" });
      await new Promise<void>((resolve) => {
        setImmediate(resolve);
      });
      child.stderr.write(`FATAL: login expired (code 401)\napi_key=${MEDUSA}\n`);
      const splitValue = "example-sensitive-value-123456";
      child.stderr.write("api_");
      child.stderr.write("key=");
      child.stderr.write(splitValue);
      child.emit("exit", 1);
      await start.catch(() => undefined);
      await new Promise<void>((resolve) => {
        setImmediate(resolve);
      });
      const terminal = captured.find((event) => event.kind === "turn.terminal");
      expect(terminal?.status).toBe("failed");
      expect(String(terminal?.diagnostic ?? "")).toContain("login expired");
      expect(JSON.stringify(captured)).not.toContain(MEDUSA);
      expect(JSON.stringify(captured).includes(splitValue)).toBe(false);
    } finally {
      adapter.close();
      await done;
    }
  });
});

describe("antigravity stderr diagnostics", () => {
  it("pipes stderr and reports a bounded diagnostic when the peer exits mid-turn", async () => {
    const child = stderrChild();
    const spawnImpl: AntigravitySpawn = () => child as unknown as AntigravityChild;
    const adapter = new AntigravityAdapter({ spawnImpl });
    const { captured, done } = collect(adapter);
    try {
      // The peer handshakes, then dies while the turn is running.
      createInterface({ input: child.stdin }).on("line", (line) => {
        const message = JSON.parse(line) as { id?: number; method?: string };
        if (message.method === "initialize") {
          child.stdout.write(
            JSON.stringify({
              jsonrpc: "2.0",
              id: message.id,
              result: { protocolVersion: 1, agentCapabilities: {} },
            }) + "\n",
          );
        } else if (message.method === "session/new") {
          child.stdout.write(
            JSON.stringify({ jsonrpc: "2.0", id: message.id, result: { sessionId: "native" } }) +
              "\n",
          );
        }
      });
      await adapter.ensureThread({ threadId: "parent", policy: { cwd: process.cwd() } });
      const start = adapter.startTurn({ threadId: "parent", turnId: "turn", input: "hi" });
      await new Promise<void>((resolve) => {
        setImmediate(resolve);
      });
      child.stderr.write(`ACP: protocol version mismatch\nsecret=${MEDUSA}\n`);
      child.emit("exit", 1);
      await start.catch(() => undefined);
      await new Promise<void>((resolve) => {
        setImmediate(resolve);
      });
      const terminal = captured.find((event) => event.kind === "turn.terminal");
      expect(terminal?.status).toBe("failed");
      expect(String(terminal?.diagnostic ?? "")).toContain("protocol version mismatch");
      expect(JSON.stringify(captured)).not.toContain(MEDUSA);
    } finally {
      adapter.close();
      await done;
    }
  });
});

describe("antigravity token usage", () => {
  it("maps ACP usage_update counters into the terminal usage without inventing splits", async () => {
    const child = stderrChild();
    const spawnImpl: AntigravitySpawn = () => child as unknown as AntigravityChild;
    const adapter = new AntigravityAdapter({ spawnImpl });
    const { captured, done } = collect(adapter);
    try {
      createInterface({ input: child.stdin }).on("line", (line) => {
        const message = JSON.parse(line) as { id?: number; method?: string };
        if (message.method === "initialize") {
          child.stdout.write(
            JSON.stringify({
              jsonrpc: "2.0",
              id: message.id,
              result: { protocolVersion: 1, agentCapabilities: {} },
            }) + "\n",
          );
        } else if (message.method === "session/new") {
          child.stdout.write(
            JSON.stringify({ jsonrpc: "2.0", id: message.id, result: { sessionId: "native" } }) +
              "\n",
          );
        } else if (message.method === "session/prompt") {
          child.stdout.write(
            JSON.stringify({
              jsonrpc: "2.0",
              method: "session/update",
              params: {
                sessionId: "native",
                update: { sessionUpdate: "usage_update", used: 123, size: 200000 },
              },
            }) + "\n",
          );
          child.stdout.write(
            JSON.stringify({
              jsonrpc: "2.0",
              id: message.id,
              result: { stopReason: "end_turn" },
            }) + "\n",
          );
        }
      });
      await adapter.ensureThread({ threadId: "parent", policy: { cwd: process.cwd() } });
      await adapter.startTurn({ threadId: "parent", turnId: "turn", input: "hi" });
      await new Promise<void>((resolve) => {
        setImmediate(resolve);
      });
      const terminal = captured.find((event) => event.kind === "turn.terminal");
      expect(terminal?.status).toBe("completed");
      expect(terminal?.usage).toEqual({ inputTokens: 123, modelContextWindow: 200000 });
      expect(terminal?.usage).not.toHaveProperty("outputTokens");
    } finally {
      adapter.close();
      await done;
    }
  });
});
