// K6-15 ask-user pure helper tests, from super-pinkie tests/ask-user-ui.test.cjs
import { describe, expect, it } from "vitest";
import {
  ASK_ANSWER_PREFIX,
  ASK_ANSWER_PREFIX_METRE,
  ASK_CLOSED_LIMIT,
  ASK_MARKER,
  answerPrefix,
  askAnswerPlainCopyText,
  findRestoreRecord,
  formatAskAnswer,
  isClosed,
  parseAskAnswer,
  parseAskRecord,
  parseAskResult,
  positionAskCard,
  readClosedIds,
  resultTextOf,
  sessionFromLocation,
  withClosedId,
} from "./ask-user-helpers.ts";

const record = {
  id: "q1",
  question: "用哪个配色？",
  options: [{ label: "粉" }, { label: "蓝", description: "冷静" }],
};

describe("parseAskRecord", () => {
  it("parses the marker + first JSON line", () => {
    expect(parseAskRecord(`${ASK_MARKER}${JSON.stringify(record)}\n已把问题展示给用户`)).toEqual(
      record,
    );
  });

  it("rejects missing marker, malformed JSON and fewer than two options", () => {
    expect(parseAskRecord("plain text")).toBeNull();
    expect(parseAskRecord(`${ASK_MARKER}not-json`)).toBeNull();
    expect(parseAskRecord(`${ASK_MARKER}{"question":"x"}`)).toBeNull();
    expect(parseAskRecord(`${ASK_MARKER}{"question":"x","options":["a"]}`)).toBeNull();
  });

  it("reads string/part-array/text result shapes", () => {
    expect(parseAskResult(`${ASK_MARKER}${JSON.stringify(record)}`)).toEqual(record);
    expect(
      parseAskResult({
        content: [{ type: "text", text: `${ASK_MARKER}${JSON.stringify(record)}` }],
      }),
    ).toEqual(record);
    expect(parseAskResult({ text: `${ASK_MARKER}${JSON.stringify(record)}` })).toEqual(record);
    expect(resultTextOf({ content: [{ text: "a" }, { text: "b" }] })).toBe("a\nb");
  });
});

describe("answer formatting", () => {
  it("keeps the legacy answer prefixes", () => {
    expect(answerPrefix(false)).toBe(ASK_ANSWER_PREFIX);
    expect(answerPrefix(true)).toBe(ASK_ANSWER_PREFIX_METRE);
  });

  it("builds single/multi/other answers in the injected order", () => {
    expect(formatAskAnswer(record, ["粉"], "", false)).toBe(
      "【回答碧琪的提问】用哪个配色？\n我的选择：粉",
    );
    expect(formatAskAnswer(record, ["粉", "蓝"], "再想想", false)).toBe(
      "【回答碧琪的提问】用哪个配色？\n我的选择：粉、蓝\n补充：再想想",
    );
    expect(formatAskAnswer(record, [], "自己写", true)).toBe(
      "【回答提问】用哪个配色？\n我的想法：自己写",
    );
  });

  it("parses stored ask replies cleanly so chat bubbles hide Pinkie's long repeated prompt", () => {
    const rawFreeText =
      "【回答碧琪的提问】U 盘根目录有个 Windows 回收站（$RECYCLE.BIN），占 18G。怎么处理？\n我的想法：重复就清然后整理文件夹目录那个比赛的还是不动";
    const parsedFree = parseAskAnswer(rawFreeText);
    expect(parsedFree).toEqual({
      metre: false,
      question: "U 盘根目录有个 Windows 回收站（$RECYCLE.BIN），占 18G。怎么处理？",
      choices: [],
      note: "重复就清然后整理文件夹目录那个比赛的还是不动",
    });
    expect(askAnswerPlainCopyText(parsedFree!)).toBe(
      "重复就清然后整理文件夹目录那个比赛的还是不动",
    );

    const parsedMulti = parseAskAnswer(
      "【回答碧琪的提问】用哪个配色？\n我的选择：粉、蓝\n补充：第一行\n第二行",
    );
    expect(parsedMulti).toEqual({
      metre: false,
      question: "用哪个配色？",
      choices: ["粉", "蓝"],
      note: "第一行\n第二行",
    });
    expect(askAnswerPlainCopyText(parsedMulti!)).toBe("粉、蓝\n第一行\n第二行");

    const parsedMetre = parseAskAnswer("【回答提问】确认方案？\n我的选择：方案 A");
    expect(parsedMetre).toEqual({
      metre: true,
      question: "确认方案？",
      choices: ["方案 A"],
      note: "",
    });
    expect(askAnswerPlainCopyText(parsedMetre!)).toBe("方案 A");

    expect(parseAskAnswer("普通聊天消息")).toBeNull();
    expect(parseAskAnswer("【回答碧琪的提问】只有问题没有回答")).toBeNull();
  });
});

describe("closed ids", () => {
  it("defaults to an empty list on corrupt storage", () => {
    expect(readClosedIds(null)).toEqual([]);
    expect(readClosedIds("{bad")).toEqual([]);
  });

  it("deduplicates and bounds to the last 200 ids", () => {
    let raw: string | null = null;
    raw = withClosedId(raw, "q1");
    raw = withClosedId(raw, "q2");
    raw = withClosedId(raw, "q1");
    expect(readClosedIds(raw)).toEqual(["q2", "q1"]);
    expect(isClosed(raw, "q1")).toBe(true);
    expect(isClosed(raw, "q3")).toBe(false);
    let bounded: string | null = null;
    for (let index = 0; index < ASK_CLOSED_LIMIT + 10; index += 1) {
      bounded = withClosedId(bounded, `id-${index}`);
    }
    expect(readClosedIds(bounded)).toHaveLength(ASK_CLOSED_LIMIT);
  });
});

describe("history restore", () => {
  const visible = (text: string) => text.replace(/[​-‍⁠﻿]/g, "").trim().length > 0;

  it("restores the newest open ask_user tool result", () => {
    const messages = [
      { role: "assistant", content: "早些问题" },
      {
        role: "toolresult",
        toolName: "ask_user",
        toolCallId: "t1",
        content: `${ASK_MARKER}${JSON.stringify(record)}`,
      },
    ];
    expect(findRestoreRecord(messages, visible)?.id).toBe("q1");
  });

  it("does not restore when a real user reply follows", () => {
    const messages = [
      {
        role: "toolresult",
        toolName: "ask_user",
        toolCallId: "t1",
        content: `${ASK_MARKER}${JSON.stringify(record)}`,
      },
      { role: "user", content: "【回答碧琪的提问】用哪个配色？" },
    ];
    expect(findRestoreRecord(messages, visible)).toBeNull();
  });

  it("ignores invisible user messages and other tools", () => {
    const messages = [
      { role: "toolresult", toolName: "other", content: "x" },
      { role: "user", content: "​" },
      {
        role: "toolresult",
        toolName: "ask_user",
        toolCallId: "t2",
        content: `${ASK_MARKER}${JSON.stringify({ ...record, id: "" })}`,
      },
    ];
    expect(findRestoreRecord(messages, visible)?.id).toBe("t2");
  });
});

describe("positionAskCard", () => {
  const view = { offsetLeft: 0, offsetTop: 0, width: 1000, height: 800 };
  const anchor = { left: 200, top: 600, width: 560, bottom: 660 };

  it("places the card above the composer when there is room", () => {
    expect(positionAskCard(anchor, view, 220)).toMatchObject({
      side: "up",
      width: 560,
      visible: true,
    });
  });

  it("places a tall card below when there is more room below", () => {
    const shortView = { ...view, height: 700 };
    expect(
      positionAskCard({ left: 200, top: 40, width: 560, bottom: 100 }, shortView, 400).side,
    ).toBe("down");
  });

  it("clamps the card inside the viewport", () => {
    const result = positionAskCard({ left: -50, top: 0, width: 0, bottom: 40 }, view, 100);
    expect(result.x).toBeGreaterThanOrEqual(12);
    expect(result.y).toBeGreaterThanOrEqual(12);
    expect(result.maxHeight).toBeGreaterThanOrEqual(0);
  });
});

describe("sessionFromLocation", () => {
  it("reads the route query and tolerates bad URLs", () => {
    expect(sessionFromLocation("http://localhost/chat?session=agent%3Amain%3Ax")).toBe(
      "agent:main:x",
    );
    expect(sessionFromLocation("http://localhost/chat")).toBe("");
  });
});
