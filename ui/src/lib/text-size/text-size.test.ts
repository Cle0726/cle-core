import { describe, expect, it, vi } from "vitest";
import { cssTextScale, sendTextSize, type TextSizeWindowLike } from "./text-size.ts";

function windowWith(reply?: unknown): TextSizeWindowLike & { asked: unknown[] } {
  const kept = new Map<string, string>();
  const asked: unknown[] = [];
  return {
    asked,
    localStorage: {
      getItem: (key: string) => kept.get(key) ?? null,
      setItem: (key: string, value: string) => void kept.set(key, value),
    },
    ...(reply === undefined
      ? {}
      : {
          pywebview: {
            api: {
              pinkieNative: vi.fn(async (message: unknown) => {
                asked.push(message);
                if (reply instanceof Error) {
                  throw reply;
                }
                return reply;
              }),
            },
          },
        }),
  };
}

describe("text size", () => {
  it("lets the desktop shell zoom the page and stops scaling it a second time", async () => {
    const win = windowWith({ ok: true });
    expect(cssTextScale(win, 125)).toBe(1.25);
    expect(await sendTextSize(win, 125)).toBe(true);
    expect(win.asked).toEqual([{ type: "setTextSize", percent: 125 }]);
    expect(cssTextScale(win, 125)).toBe(1);
  });

  it.each([
    ["a browser without a shell", undefined],
    ["an older shell", { ok: false }],
    ["a shell that answers nothing", null],
    ["a shell that fails", new Error("gone")],
  ])("keeps the CSS sizes with %s", async (_name, reply) => {
    const win = windowWith(reply);
    expect(await sendTextSize(win, 125)).toBe(false);
    expect(cssTextScale(win, 125)).toBe(1.25);
  });
});
