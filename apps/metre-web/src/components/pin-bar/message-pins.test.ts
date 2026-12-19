import { describe, expect, it } from "vitest";
import {
  MAX_MESSAGE_PINS,
  MESSAGE_PINS_STORAGE_PREFIX,
  hashPinText,
  isPinnableSessionKey,
  loadMessagePins,
  pinIdFor,
  pinPreview,
  removeMessagePin,
  saveMessagePins,
  toggleMessagePin,
  type MessagePin,
  type MessagePinStorage,
} from "./message-pins.ts";

const KEY = "agent:metre:s1";

function memoryStorage(initial: Record<string, string> = {}): MessagePinStorage & { data: Map<string, string> } {
  const data = new Map(Object.entries(initial));
  return {
    data,
    getItem: (key) => data.get(key) ?? null,
    setItem: (key, value) => void data.set(key, value),
    removeItem: (key) => void data.delete(key),
  };
}

describe("isPinnableSessionKey", () => {
  it("accepts only Metre sessions", () => {
    expect(isPinnableSessionKey("agent:metre:abc")).toBe(true);
    expect(isPinnableSessionKey("agent:main:abc")).toBe(false);
    expect(isPinnableSessionKey("")).toBe(false);
  });
});

describe("pinIdFor", () => {
  it("prefers the message's own envelope id", () => {
    expect(pinIdFor({ id: "m-42", at: 1000, sequence: 3 }, "user", "hi")).toBe("m-42");
  });

  it("falls back to role + timestamp + text hash, ignoring the window position", () => {
    const a = pinIdFor({ at: 1000, sequence: 3 }, "assistant", "same  text");
    const b = pinIdFor({ at: 1000, sequence: 90 }, "assistant", "same text");
    expect(a).toBe(b);
    expect(a).toBe(`assistant:1000:${hashPinText("same text")}`);
  });

  it("separates two messages sharing a timestamp by their text", () => {
    expect(pinIdFor({ at: 1000, sequence: 1 }, "user", "one")).not.toBe(
      pinIdFor({ at: 1000, sequence: 2 }, "user", "two"),
    );
  });

  it("uses the sequence only as a last resort", () => {
    expect(pinIdFor({ sequence: 7 }, "user", "x")).toBe("seq:7");
  });
});

describe("pinPreview", () => {
  it("collapses whitespace and keeps the first 140 characters", () => {
    expect(pinPreview("  a \n\t b  ")).toBe("a b");
    expect(pinPreview("x".repeat(200))).toHaveLength(140);
  });
});

describe("toggleMessagePin / removeMessagePin", () => {
  it("pins, then unpins the same id", () => {
    const pinned = toggleMessagePin([], { id: "a", role: "user", text: " hello " }, 5);
    expect(pinned).toEqual([{ id: "a", role: "user", text: "hello", at: 5 }]);
    expect(toggleMessagePin(pinned, { id: "a", role: "user", text: "hello" }, 6)).toEqual([]);
  });

  it("drops the oldest pin past the cap, keeping the new one", () => {
    let pins: readonly MessagePin[] = [];
    for (let i = 0; i < MAX_MESSAGE_PINS + 1; i += 1) {
      pins = toggleMessagePin(pins, { id: `p${i}`, role: "assistant", text: `t${i}` }, i);
    }
    expect(pins).toHaveLength(MAX_MESSAGE_PINS);
    expect(pins[0]?.id).toBe("p1");
    expect(pins.at(-1)?.id).toBe(`p${MAX_MESSAGE_PINS}`);
  });

  it("removes by id", () => {
    const pins: MessagePin[] = [
      { id: "a", role: "user", text: "", at: 1 },
      { id: "b", role: "user", text: "", at: 2 },
    ];
    expect(removeMessagePin(pins, "a").map((p) => p.id)).toEqual(["b"]);
  });
});

describe("loadMessagePins / saveMessagePins", () => {
  it("round-trips under the legacy injection key", () => {
    const storage = memoryStorage();
    const pins: MessagePin[] = [{ id: "a", role: "assistant", text: "hi", at: 9 }];
    saveMessagePins(storage, KEY, pins);
    expect(storage.data.has(`${MESSAGE_PINS_STORAGE_PREFIX}${KEY}`)).toBe(true);
    expect(MESSAGE_PINS_STORAGE_PREFIX).toBe("pinkie.metre.pins:");
    expect(loadMessagePins(storage, KEY)).toEqual(pins);
  });

  it("reads pins written by the legacy injection", () => {
    const storage = memoryStorage({
      [`pinkie.metre.pins:${KEY}`]: JSON.stringify([{ id: "user:1:abc", role: "user", text: "旧的", at: 3 }]),
    });
    expect(loadMessagePins(storage, KEY)).toEqual([{ id: "user:1:abc", role: "user", text: "旧的", at: 3 }]);
  });

  it("removes the key when the list becomes empty", () => {
    const storage = memoryStorage({ [`${MESSAGE_PINS_STORAGE_PREFIX}${KEY}`]: "[]" });
    saveMessagePins(storage, KEY, []);
    expect(storage.data.size).toBe(0);
  });

  it("treats bad data as no pins and drops entries without an id", () => {
    expect(loadMessagePins(memoryStorage({ [`${MESSAGE_PINS_STORAGE_PREFIX}${KEY}`]: "{oops" }), KEY)).toEqual([]);
    expect(loadMessagePins(memoryStorage({ [`${MESSAGE_PINS_STORAGE_PREFIX}${KEY}`]: '{"id":"a"}' }), KEY)).toEqual([]);
    const mixed = memoryStorage({
      [`${MESSAGE_PINS_STORAGE_PREFIX}${KEY}`]: JSON.stringify([null, { id: 3 }, { id: "ok", role: "robot" }]),
    });
    expect(loadMessagePins(mixed, KEY)).toEqual([{ id: "ok", role: "assistant", text: "", at: 0 }]);
  });

  it("never throws when storage fails, and ignores non-Metre sessions", () => {
    const broken: MessagePinStorage = {
      getItem: () => {
        throw new Error("denied");
      },
      setItem: () => {
        throw new Error("quota");
      },
      removeItem: () => {
        throw new Error("denied");
      },
    };
    expect(loadMessagePins(broken, KEY)).toEqual([]);
    expect(() => saveMessagePins(broken, KEY, [{ id: "a", role: "user", text: "", at: 1 }])).not.toThrow();
    const storage = memoryStorage();
    saveMessagePins(storage, "agent:main:x", [{ id: "a", role: "user", text: "", at: 1 }]);
    expect(storage.data.size).toBe(0);
    expect(loadMessagePins(null, KEY)).toEqual([]);
  });
});

it.each(["😄", "𠮷"])("keeps %s intact at the message preview limit", (character) => {
  const prefix = "字".repeat(139);
  expect(pinPreview(prefix + character + "尾")).toBe(prefix + character);
});

it("restores one row per pin in last-occurrence order without rewriting storage", () => {
  const key = MESSAGE_PINS_STORAGE_PREFIX + KEY;
  const a = { id: "a", role: "user", text: "old", at: 1 };
  const b = { ...a, id: "b", at: 2 };
  const latest = { ...a, text: "updated", at: 3 };
  const raw = JSON.stringify([a, b, null, latest]);
  const storage = memoryStorage({ [key]: raw });
  const pins = loadMessagePins(storage, KEY);
  expect(pins).toEqual([b, latest]);
  expect(removeMessagePin(pins, "a")).toEqual([b]);
  expect(storage.data.get(key)).toBe(raw);
});
