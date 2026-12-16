// Tests the generic EventStream and the assistant-message stream wrapper.
import { describe, expect, it } from "vitest";
import {
  AssistantMessageEventStream,
  createAssistantMessageEventStream,
  EventStream,
} from "./event-stream.js";

type Ev = { type: "data" | "end"; value: number };

function makeStream() {
  return new EventStream<Ev, number>(
    (e) => e.type === "end",
    (e) => e.value,
  );
}

async function collect<T>(stream: AsyncIterable<T>): Promise<T[]> {
  const out: T[] = [];
  for await (const item of stream) {
    out.push(item);
  }
  return out;
}

describe("EventStream", () => {
  it("replays queued events then stops after the terminal event", async () => {
    const s = makeStream();
    s.push({ type: "data", value: 1 });
    s.push({ type: "end", value: 9 });
    const events = await collect(s);
    expect(events.map((e) => e.value)).toEqual([1, 9]);
    await expect(s.result()).resolves.toBe(9);
  });

  it("delivers events pushed after a consumer is already waiting", async () => {
    const s = makeStream();
    const pending = collect(s);
    await Promise.resolve();
    s.push({ type: "data", value: 1 });
    s.push({ type: "end", value: 2 });
    expect((await pending).map((e) => e.value)).toEqual([1, 2]);
  });

  it("ignores pushes after completion", async () => {
    const s = makeStream();
    s.push({ type: "end", value: 1 });
    s.push({ type: "data", value: 2 });
    expect((await collect(s)).map((e) => e.value)).toEqual([1]);
  });

  it("end() releases waiting consumers and resolves the given result", async () => {
    const s = makeStream();
    const pending = collect(s);
    await Promise.resolve();
    s.end(42);
    expect(await pending).toEqual([]);
    await expect(s.result()).resolves.toBe(42);
  });

  it("end() without a result leaves the final result pending", async () => {
    const s = makeStream();
    s.end();
    const settled = await Promise.race([
      s.result().then(() => "resolved"),
      new Promise((r) => {
        setTimeout(() => r("pending"), 10);
      }),
    ]);
    expect(settled).toBe("pending");
  });
});

describe("AssistantMessageEventStream", () => {
  const message = { role: "assistant" } as never;

  it("createAssistantMessageEventStream returns an AssistantMessageEventStream", () => {
    expect(createAssistantMessageEventStream()).toBeInstanceOf(AssistantMessageEventStream);
  });

  it("resolves with the message on a done event", async () => {
    const s = createAssistantMessageEventStream();
    s.push({ type: "done", message } as never);
    await expect(s.result()).resolves.toBe(message);
  });

  it("resolves with the error message on an error event", async () => {
    const s = createAssistantMessageEventStream();
    const error = { role: "assistant", errorMessage: "x" } as never;
    s.push({ type: "error", error } as never);
    await expect(s.result()).resolves.toBe(error);
  });

  it("does not complete on non-terminal events", async () => {
    const s = createAssistantMessageEventStream();
    s.push({ type: "start" } as never);
    s.end();
    expect((await collect(s)).length).toBe(1);
  });
});
