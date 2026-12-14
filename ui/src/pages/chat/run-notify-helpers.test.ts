// K6-15 pure-engine tests, migrated from super-pinkie tests/run-notify.test.cjs.
import { describe, expect, it } from "vitest";
import {
  RUN_NOTIFY_BODY,
  RUN_NOTIFY_LONG_RUN_MS,
  composeTitle,
  decideRunNotify,
  firstNotifySentence,
  isRunNotifySessionKey,
  notifyTextOf,
  readRunNotifyPrefs,
  stripTitlePrefix,
  systemNotifyWanted,
  takeNotifyPrefs,
  type DecideRunNotifyOptions,
} from "./run-notify-helpers.ts";

const KEY = "agent:project:dashboard:aaa";

const hidden = (overrides: Partial<DecideRunNotifyOptions> = {}): DecideRunNotifyOptions => ({
  outcome: "done",
  isVisible: false,
  isCurrent: false,
  durationMs: 61_000,
  ...overrides,
});

describe("decideRunNotify", () => {
  it("visible and looking at the session: nothing at all", () => {
    expect(decideRunNotify(hidden({ isVisible: true, isCurrent: true }))).toEqual({
      list: null,
      title: null,
      attention: false,
      system: false,
    });
  });

  it("hidden and longer than 60 seconds: list, title, attention and one system notification", () => {
    expect(decideRunNotify(hidden())).toEqual({
      list: "unread",
      title: "✓ ",
      attention: true,
      system: true,
    });
  });

  it("hidden but short: title and attention, no system notification", () => {
    expect(decideRunNotify(hidden({ durationMs: 30_000 }))).toEqual({
      list: "unread",
      title: "✓ ",
      attention: true,
      system: false,
    });
    expect(RUN_NOTIFY_LONG_RUN_MS).toBe(60_000);
  });

  it("errors and asks get attention marks and their own prefixes", () => {
    expect(decideRunNotify(hidden({ outcome: "error" }))).toMatchObject({
      list: "attention",
      title: "! ",
    });
    const ask = decideRunNotify(hidden({ outcome: "ask", durationMs: 0 }));
    expect(ask).toMatchObject({ list: "attention", title: "? ", system: true });
  });

  it("visible but another session: only the list mark", () => {
    expect(decideRunNotify(hidden({ isVisible: true, isCurrent: false }))).toEqual({
      list: "unread",
      title: null,
      attention: false,
      system: false,
    });
  });

  it("already told: nothing, even when hidden", () => {
    expect(decideRunNotify(hidden({ already: true }))).toEqual({
      list: null,
      title: null,
      attention: false,
      system: false,
    });
  });

  it("list/title switches can be turned off independently", () => {
    expect(decideRunNotify(hidden({ prefs: { list: false, title: false } }))).toEqual({
      list: null,
      title: null,
      attention: false,
      system: true,
    });
  });
});

describe("notification switches", () => {
  it("defaults list/title/system to on when localStorage is absent or corrupt", () => {
    expect(readRunNotifyPrefs(null)).toEqual({ list: true, title: true, system: true });
    expect(readRunNotifyPrefs("{bad json")).toEqual({ list: true, title: true, system: true });
    expect(readRunNotifyPrefs(JSON.stringify({ list: false }))).toEqual({
      list: false,
      title: true,
      system: true,
    });
  });

  it("notify prefs come from pinkie.prefs.notify, not localStorage", () => {
    expect(systemNotifyWanted("done", { done: false, waiting: true })).toBe(false);
    expect(systemNotifyWanted("ask", { done: false, waiting: true })).toBe(true);
    expect(systemNotifyWanted("ask", { done: true, waiting: false })).toBe(false);
    expect(takeNotifyPrefs({ notify: { done: false, waiting: true } })).toEqual({
      done: false,
      waiting: true,
    });
    expect(takeNotifyPrefs({ notify: null })).toEqual({ done: true, waiting: true });
  });

  it("the old local system flag no longer decides anything", () => {
    const decision = decideRunNotify(hidden({ prefs: { system: false } }));
    expect(decision.system).toBe(true);
  });
});

describe("run-notify string helpers", () => {
  it("accepts only the five main session agents and rejects subagents", () => {
    for (const key of ["main", "project", "thinking", "learning", "unrestricted"]) {
      expect(isRunNotifySessionKey(`agent:${key}:${KEY}`)).toBe(true);
    }
    expect(isRunNotifySessionKey("cron:daily")).toBe(false);
    expect(isRunNotifySessionKey("agent:unknown:x")).toBe(false);
    expect(isRunNotifySessionKey("agent:main:subagent:abc")).toBe(false);
  });

  it("strips an existing title prefix before adding a new one", () => {
    expect(stripTitlePrefix("✓ 碧琪")).toBe("碧琪");
    expect(stripTitlePrefix("! 碧琪")).toBe("碧琪");
    expect(stripTitlePrefix("? 碧琪")).toBe("碧琪");
    expect(stripTitlePrefix("碧琪")).toBe("碧琪");
    expect(composeTitle("✓ ", "碧琪")).toBe("✓ 碧琪");
  });

  it("firstNotifySentence strips Markdown and truncates long sentences", () => {
    expect(firstNotifySentence("做好了，页面在桌面上。顺手修了两处对齐。")).toBe(
      "做好了，页面在桌面上。",
    );
    expect(firstNotifySentence("**完成了** —— 看 `代码`")).toBe("完成了 —— 看 代码");
    expect(firstNotifySentence("x".repeat(80))).toBe("x".repeat(59) + "…");
  });

  it.each(["🎼", "𠮷"])("firstNotifySentence never splits %s before the ellipsis", (glyph) => {
    const prefix = "甲".repeat(58);
    expect(firstNotifySentence(prefix + glyph + "尾")).toBe(prefix + "…");
  });

  it("firstNotifySentence measures the cleaned first sentence, not the Markdown", () => {
    const prefix = "乙".repeat(57);
    expect(firstNotifySentence("**" + prefix + "**\n\t>𠮷尾")).toBe(prefix + " …");
    expect(firstNotifySentence(prefix + "！第二句很长")).toBe(prefix + "！");
  });

  it("firstNotifySentence preserves a fitting pair and the existing 60-unit budget", () => {
    const prefix = "丙".repeat(58);
    expect(firstNotifySentence(prefix + "🎼")).toBe(prefix + "🎼");
    const fits = "甲".repeat(57) + "🎼";
    expect(firstNotifySentence(fits + "末尾")).toBe(fits + "…");
    expect(firstNotifySentence(prefix + "乙🎼")).toBe(prefix + "乙…");
  });

  it("notifyTextOf handles string and part-array content", () => {
    expect(notifyTextOf({ content: "hello" })).toBe("hello");
    expect(
      notifyTextOf({
        content: [
          { type: "text", text: "a" },
          { type: "image", url: "x" },
        ],
      }),
    ).toBe("a");
    expect(notifyTextOf(null)).toBe("");
  });

  it("bodies use Pinkie voice without technical words", () => {
    expect(RUN_NOTIFY_BODY.done("")).toBe("碧琪这一轮做完了");
    expect(RUN_NOTIFY_BODY.error()).toBe("碧琪这一轮没做完，回来看看吧");
    expect(RUN_NOTIFY_BODY.ask("要不要连旧版本一起删？")).toBe("要不要连旧版本一起删？");
    // The "done" body echoes the reply's first sentence; the "error" body is a
    // fixed sentence that never leaks technical words.
    expect(RUN_NOTIFY_BODY.done("做好了。")).toBe("做好了。");
    expect(RUN_NOTIFY_BODY.error()).not.toMatch(/boom|error/i);
  });
});
