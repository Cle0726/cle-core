// Control UI tests cover side-by-side helper behavior.
import { describe, expect, it } from "vitest";
import {
  buildCatalogDisplayLookup,
  buildChatModelOptionFromLookup,
} from "../../lib/chat/model-ref.ts";
import {
  computeSideBySidePickHint,
  computeSideBySideSendLabel,
  computeSideBySideToggleState,
  createStartingSideBySideView,
  decideSideBySideSend,
  extractLastAssistantSideBySideText,
  extractSideBySideText,
  formatSideBySideTokens,
  formatSideBySideTotalUsageText,
  formatSideBySideUsageText,
  hasSideBySideRunningSide,
  isSideBySideActiveView,
  isSideBySideAdoptDisabled,
  isSideBySideDiscardDisabled,
  isSideBySideFailedStatus,
  isSideBySideLivePhase,
  isSideBySideMethodMissing,
  isSideBySideOtherSendButton,
  isSideBySideSessionKey,
  isSideBySideSideStopVisible,
  isSideBySideStopAllVisible,
  isValidModelPair,
  parseRememberedPair,
  resolveInitialModelPair,
  SIDE_BY_SIDE_COPY,
  SIDE_BY_SIDE_KEY_RE,
  SIDE_BY_SIDE_LIVE_PHASES,
  SIDE_BY_SIDE_MESSAGES,
  SIDE_BY_SIDE_OTHER_SEND_CLASSES,
  SIDE_BY_SIDE_PAIR_STORAGE_PREFIX,
  SIDE_BY_SIDE_SIDES,
  SIDE_BY_SIDE_UNSUPPORTED_MESSAGE,
  SIDE_BY_SIDE_WORDS,
  sideBySideAdoptNotice,
  sideBySideAgentOf,
  sideBySideErrorMessage,
  sideBySideFailureReason,
  sideBySideLostMessage,
  sideBySideModelLabel,
  sideBySideModelOptionsFromCatalog,
  sideBySideModelValueKey,
  sideBySidePairStorageKey,
  sideBySidePanelPhase,
  sideBySideQuestionFor,
  sideBySideSideModel,
  sideBySideStartFailureMessage,
  sideBySideStateAfterAdopt,
  sideBySideStateAfterDiscard,
  sideBySideStatusLabel,
  sideBySideSupportedAfterError,
  sideBySideUsagePercent,
  sideBySideViewFromStatus,
  sideBySideWords,
  shouldKeepSideBySideView,
} from "./side-by-side-helpers.ts";

const UUID = "0f1e2d3c-4b5a-4968-8776-a5a5a5a5a5a5";
const sideKey = (side: string, agent = "main") =>
  `agent:${agent}:internal-session-effects:pinkie-side-${UUID}-${side}`;

describe("side-by-side constants", () => {
  it("keeps the four toast strings verbatim", () => {
    expect(SIDE_BY_SIDE_MESSAGES).toEqual({
      BUSY: "这轮跑完再改",
      WAIT: "先在上面的两栏里选一边，或者都不要，再发下一句",
      NO_ATTACH: "并排答这一版还不能带附件：先去掉附件，或者关掉并排答",
      PICK_TWO: "两边要选两个不同的模型",
    });
  });

  it("lists left/right sides and the three live phases", () => {
    expect(SIDE_BY_SIDE_SIDES).toEqual(["left", "right"]);
    expect([...SIDE_BY_SIDE_LIVE_PHASES].toSorted()).toEqual(["choosing", "running", "starting"]);
  });

  it("treats stop, voice, dictation and queue buttons as other send buttons", () => {
    expect([...SIDE_BY_SIDE_OTHER_SEND_CLASSES]).toEqual([
      "chat-send-btn--stop",
      "chat-send-btn--voice",
      "chat-send-btn--laolao-dictation",
      "chat-send-btn--queue",
    ]);
  });
});

describe("SIDE_BY_SIDE_KEY_RE", () => {
  it("accepts left and right side session keys", () => {
    expect(SIDE_BY_SIDE_KEY_RE.test(sideKey("left"))).toBe(true);
    expect(SIDE_BY_SIDE_KEY_RE.test(sideKey("right"))).toBe(true);
    expect(SIDE_BY_SIDE_KEY_RE.test(sideKey("left", "metre"))).toBe(true);
    expect(SIDE_BY_SIDE_KEY_RE.test(sideKey("right", "project_2"))).toBe(true);
  });

  it("rejects malformed keys", () => {
    expect(SIDE_BY_SIDE_KEY_RE.test(sideKey("middle"))).toBe(false);
    expect(SIDE_BY_SIDE_KEY_RE.test(sideKey("left").replace("-left", ""))).toBe(false);
    expect(SIDE_BY_SIDE_KEY_RE.test(sideKey("left").replace(UUID, UUID.slice(0, 35)))).toBe(false);
    expect(SIDE_BY_SIDE_KEY_RE.test(`agent:main:dashboard:${UUID}-left`)).toBe(false);
    expect(SIDE_BY_SIDE_KEY_RE.test("agent:main:main")).toBe(false);
    expect(SIDE_BY_SIDE_KEY_RE.test("")).toBe(false);
    expect(SIDE_BY_SIDE_KEY_RE.test(sideKey("left").replace("agent:main", "agent:_main"))).toBe(
      false,
    );
  });

  it("is case-insensitive and exposed through the predicate", () => {
    expect(isSideBySideSessionKey(sideKey("left").toUpperCase())).toBe(true);
    expect(isSideBySideSessionKey(sideKey("right"))).toBe(true);
    expect(isSideBySideSessionKey(undefined)).toBe(false);
    expect(isSideBySideSessionKey(null)).toBe(false);
    expect(isSideBySideSessionKey(42)).toBe(false);
  });
});

describe("isSideBySideLivePhase", () => {
  it("matches starting/running/choosing only", () => {
    for (const phase of ["starting", "running", "choosing"]) {
      expect(isSideBySideLivePhase(phase)).toBe(true);
    }
    for (const phase of ["none", "lost", "final", "error", "", undefined, null]) {
      expect(isSideBySideLivePhase(phase)).toBe(false);
    }
  });
});

describe("sideBySideWords", () => {
  it("returns the metre copy only for metre mode", () => {
    expect(sideBySideWords("metre")).toEqual({
      adopt: "留下这一边",
      discard: "都不留，回到刚才",
    });
    expect(sideBySideWords("metre")).toBe(SIDE_BY_SIDE_WORDS.metre);
  });

  it("falls back to the default copy for every other mode", () => {
    for (const mode of [undefined, null, "", "default", "pinkie"]) {
      expect(sideBySideWords(mode)).toEqual({
        adopt: "用这一边继续",
        discard: "都不要，回到刚才",
      });
    }
    expect(sideBySideWords("")).toBe(SIDE_BY_SIDE_WORDS.default);
  });
});

describe("model pairing and storage", () => {
  it("builds the per-mode storage key", () => {
    expect(sideBySidePairStorageKey("metre")).toBe(`${SIDE_BY_SIDE_PAIR_STORAGE_PREFIX}metre`);
    expect(sideBySidePairStorageKey("")).toBe(`${SIDE_BY_SIDE_PAIR_STORAGE_PREFIX}default`);
    expect(sideBySidePairStorageKey(null)).toBe(`${SIDE_BY_SIDE_PAIR_STORAGE_PREFIX}default`);
    expect(sideBySidePairStorageKey(undefined)).toBe(`${SIDE_BY_SIDE_PAIR_STORAGE_PREFIX}default`);
    expect(SIDE_BY_SIDE_PAIR_STORAGE_PREFIX).toBe("pinkie.sideBySide.pair.");
  });

  it("parses only two-entry JSON arrays and tolerates broken storage", () => {
    expect(parseRememberedPair('["p/a","p/b"]')).toEqual(["p/a", "p/b"]);
    expect(parseRememberedPair('["p/a", 7]')).toEqual(["p/a", "7"]);
    expect(parseRememberedPair('["p/a"]')).toBeNull();
    expect(parseRememberedPair('["p/a","p/b","p/c"]')).toBeNull();
    expect(parseRememberedPair('"p/a"')).toBeNull();
    expect(parseRememberedPair("not json")).toBeNull();
    expect(parseRememberedPair("")).toBeNull();
    expect(parseRememberedPair(null)).toBeNull();
    expect(parseRememberedPair(undefined)).toBeNull();
  });

  it("refuses a pair unless both models exist and differ", () => {
    expect(isValidModelPair(["p/a", "p/b"])).toBe(true);
    expect(isValidModelPair(["p/a", "p/a"])).toBe(false);
    expect(isValidModelPair(["", "p/b"])).toBe(false);
    expect(isValidModelPair(["p/a", ""])).toBe(false);
    expect(isValidModelPair(["", ""])).toBe(false);
    expect(isValidModelPair(null)).toBe(false);
    expect(isValidModelPair(undefined)).toBe(false);
    expect(isValidModelPair([])).toBe(false);
  });

  it("resolves the initial pair from the current model and the remembered pair", () => {
    expect(resolveInitialModelPair("p/a", ["p/a", "p/b"])).toEqual(["p/a", "p/b"]);
    expect(resolveInitialModelPair("p/a", ["p/b", "p/a"])).toEqual(["p/a", "p/b"]);
    expect(resolveInitialModelPair("p/a", ["p/b", "p/c"])).toEqual(["p/a", "p/b"]);
    expect(resolveInitialModelPair("", ["p/b", "p/c"])).toEqual(["p/b", "p/c"]);
    expect(resolveInitialModelPair(null, ["p/b", ""])).toEqual(["p/b", ""]);
    expect(resolveInitialModelPair(undefined, null)).toEqual(["", ""]);
    expect(resolveInitialModelPair("", null)).toEqual(["", ""]);
  });

  it("never puts the same model on both sides when remembering", () => {
    expect(resolveInitialModelPair("p/a", ["p/a", "p/a"])).toEqual(["p/a", ""]);
    expect(resolveInitialModelPair("p/a", ["p/b", "p/b"])).toEqual(["p/a", "p/b"]);
  });
});

describe("text and token formatting", () => {
  it("extracts text from strings, message.text and content arrays without newlines", () => {
    expect(extractSideBySideText("直接是文字")).toBe("直接是文字");
    expect(
      extractSideBySideText({ text: "字段文字", content: [{ type: "text", text: "内容" }] }),
    ).toBe("字段文字");
    expect(extractSideBySideText({ content: "字符串内容" })).toBe("字符串内容");
    expect(
      extractSideBySideText({
        content: [
          { type: "text", text: "第一段" },
          { type: "tool", text: "忽略" },
          { type: "text", text: "第二段" },
        ],
      }),
    ).toBe("第一段忽略第二段");
    expect(
      extractSideBySideText({
        content: [
          { type: "text", text: "一" },
          { type: "text", text: "二" },
        ],
      }),
    ).toBe("一二");
    expect(extractSideBySideText({ content: [{ type: "image" }] })).toBe("");
    expect(extractSideBySideText({ content: [] })).toBe("");
    expect(extractSideBySideText({})).toBe("");
    expect(extractSideBySideText(null)).toBe("");
    expect(extractSideBySideText(undefined)).toBe("");
    expect(extractSideBySideText(42)).toBe("");
  });

  it("picks the last assistant message from history", () => {
    expect(
      extractLastAssistantSideBySideText([
        { role: "user", content: "问题" },
        { role: "assistant", content: [{ type: "text", text: "旧答" }] },
        { role: "user", content: "追问" },
        { message: { role: "assistant", content: "新答" } },
      ]),
    ).toBe("新答");
    expect(extractLastAssistantSideBySideText([{ role: "user", content: "问题" }])).toBe("");
    expect(extractLastAssistantSideBySideText(null)).toBe("");
    expect(extractLastAssistantSideBySideText(undefined)).toBe("");
  });

  it("formats tokens with zh-CN grouping", () => {
    expect(formatSideBySideTokens(1200)).toBe("1,200");
    expect(formatSideBySideTokens(3600)).toBe("3,600");
    expect(formatSideBySideTokens(0)).toBe("0");
    expect(formatSideBySideTokens(undefined)).toBe("0");
    expect(formatSideBySideTokens(null)).toBe("0");
    expect(formatSideBySideTokens("1500")).toBe("1,500");
  });

  it("derives the agent id from a session key", () => {
    expect(sideBySideAgentOf("agent:metre:session")).toBe("metre");
    expect(sideBySideAgentOf("agent:main:dashboard:p1")).toBe("main");
    expect(sideBySideAgentOf("weird")).toBe("main");
    expect(sideBySideAgentOf(undefined)).toBe("main");
  });
});

describe("computeSideBySideToggleState", () => {
  it("asks for a session first when there is no key", () => {
    expect(computeSideBySideToggleState({ sessionKey: "" })).toEqual({
      on: false,
      why: "先打开一个会话",
      disabled: true,
    });
  });

  it("stays enabled when switched on", () => {
    expect(computeSideBySideToggleState({ sessionKey: "agent:main:main", armed: true })).toEqual({
      on: true,
      why: "",
      disabled: false,
    });
  });

  it("blocks with WAIT while comparing and with BUSY while running", () => {
    expect(
      computeSideBySideToggleState({ sessionKey: "agent:main:main", comparing: true }),
    ).toMatchObject({ why: SIDE_BY_SIDE_MESSAGES.WAIT, disabled: true });
    expect(
      computeSideBySideToggleState({ sessionKey: "agent:main:main", running: true }),
    ).toMatchObject({ why: SIDE_BY_SIDE_MESSAGES.BUSY, disabled: true });
  });

  it("lets an already-armed toggle stay enabled even if the run is busy", () => {
    const state = computeSideBySideToggleState({
      sessionKey: "agent:main:main",
      armed: true,
      running: true,
    });
    expect(state).toMatchObject({ on: true, why: "", disabled: false });
  });
});

describe("computeSideBySideSendLabel", () => {
  it("does not touch stop/voice/dictation/queue buttons", () => {
    for (const name of SIDE_BY_SIDE_OTHER_SEND_CLASSES) {
      expect(
        computeSideBySideSendLabel({ classList: ["chat-send-btn", name], armed: true }),
      ).toBeNull();
    }
    expect(isSideBySideOtherSendButton(["chat-send-btn--queue"])).toBe(true);
    expect(isSideBySideOtherSendButton(["chat-send-btn"])).toBe(false);
    expect(isSideBySideOtherSendButton(undefined)).toBe(false);
  });

  it("labels the send button while armed, and clears it when idle", () => {
    expect(computeSideBySideSendLabel({ classList: ["chat-send-btn"], armed: true })).toBe(
      "并排发送",
    );
    expect(computeSideBySideSendLabel({ classList: ["chat-send-btn"] })).toBe("");
    expect(computeSideBySideSendLabel({})).toBe("");
  });

  it("uses WAIT while comparing", () => {
    expect(computeSideBySideSendLabel({ classList: ["chat-send-btn"], comparing: true })).toBe(
      SIDE_BY_SIDE_MESSAGES.WAIT,
    );
    expect(
      computeSideBySideSendLabel({ classList: ["chat-send-btn"], comparing: true, armed: true }),
    ).toBe(SIDE_BY_SIDE_MESSAGES.WAIT);
  });
});

describe("capability detection", () => {
  it("recognises unknown-method errors and falls back to false", () => {
    expect(
      isSideBySideMethodMissing(new Error("unknown method: pinkie.chat.sideBySide.status")),
    ).toBe(true);
    expect(isSideBySideMethodMissing(new Error("Unknown Method"))).toBe(true);
    expect(isSideBySideMethodMissing("unknown method")).toBe(true);
    expect(isSideBySideMethodMissing(new Error("网关未连接"))).toBe(false);
    expect(isSideBySideMethodMissing(null)).toBe(false);
    expect(isSideBySideMethodMissing(undefined)).toBe(false);

    expect(sideBySideSupportedAfterError(true, new Error("unknown method"))).toBe(false);
    expect(sideBySideSupportedAfterError(true, new Error("网关未连接"))).toBe(true);
    expect(sideBySideSupportedAfterError(false, new Error("网关未连接"))).toBe(false);
  });

  it("turns a start failure into the unsupported notice only for unknown methods", () => {
    expect(sideBySideStartFailureMessage(new Error("unknown method: x"))).toBe(
      SIDE_BY_SIDE_UNSUPPORTED_MESSAGE,
    );
    expect(sideBySideStartFailureMessage(new Error("这一版还不能限制工具，并排答暂不可用"))).toBe(
      "这一版还不能限制工具，并排答暂不可用",
    );
    expect(sideBySideStartFailureMessage("plain")).toBe("plain");
    expect(sideBySideErrorMessage(new Error("boom"))).toBe("boom");
    expect(sideBySideErrorMessage(undefined)).toBe("");
  });
});

describe("side status and adoption rules", () => {
  it("maps statuses to the column labels", () => {
    expect(sideBySideStatusLabel("final")).toBe("答完了");
    expect(sideBySideStatusLabel("error")).toBe("未完成");
    expect(sideBySideStatusLabel("aborted")).toBe("未完成");
    expect(sideBySideStatusLabel("running")).toBe("答着…");
    expect(sideBySideStatusLabel("")).toBe("答着…");
    expect(isSideBySideFailedStatus("error")).toBe(true);
    expect(isSideBySideFailedStatus("aborted")).toBe(true);
    expect(isSideBySideFailedStatus("final")).toBe(false);
  });

  it("writes the failure reason only for failed sides", () => {
    expect(sideBySideFailureReason("error", "上游 500")).toBe("这一边没答完：上游 500");
    expect(sideBySideFailureReason("error")).toBe("这一边没答完：出错了");
    expect(sideBySideFailureReason("aborted")).toBe("这一边停下了，没答完");
    expect(sideBySideFailureReason("final")).toBe("");
    expect(sideBySideFailureReason("running")).toBe("");
  });

  it("disables adopt until the side is final and the view is ready", () => {
    expect(isSideBySideAdoptDisabled({ status: "final" })).toBe(false);
    expect(isSideBySideAdoptDisabled({ status: "running" })).toBe(true);
    expect(isSideBySideAdoptDisabled({ status: "error" })).toBe(true);
    expect(isSideBySideAdoptDisabled({ status: "final", busy: true })).toBe(true);
    expect(isSideBySideAdoptDisabled({ status: "final", phase: "starting" })).toBe(true);
  });

  it("disables discard while busy or starting", () => {
    expect(isSideBySideDiscardDisabled({})).toBe(false);
    expect(isSideBySideDiscardDisabled({ busy: true })).toBe(true);
    expect(isSideBySideDiscardDisabled({ phase: "starting" })).toBe(true);
    expect(isSideBySideDiscardDisabled({ phase: "choosing" })).toBe(false);
  });

  it("only offers stop-all once both sides have a status and one is running", () => {
    const runningView = {
      phase: "running",
      sides: { left: { status: "running" }, right: { status: "final" } },
    };
    expect(hasSideBySideRunningSide(runningView.sides)).toBe(true);
    expect(
      hasSideBySideRunningSide({ left: { status: "final" }, right: { status: "final" } }),
    ).toBe(false);
    expect(hasSideBySideRunningSide(undefined)).toBe(false);
    expect(isSideBySideStopAllVisible(runningView)).toBe(true);
    expect(isSideBySideStopAllVisible({ ...runningView, phase: "starting" })).toBe(false);
    expect(isSideBySideStopAllVisible({ phase: "choosing", sides: {} })).toBe(false);
    expect(isSideBySideStopAllVisible(null)).toBe(false);
  });

  it("shows a per-side stop only while that side runs after starting", () => {
    expect(isSideBySideSideStopVisible("running", "running")).toBe(true);
    expect(isSideBySideSideStopVisible("starting", "running")).toBe(false);
    expect(isSideBySideSideStopVisible("choosing", "final")).toBe(false);
  });

  it("keeps live and lost views but drops empty ones", () => {
    expect(isSideBySideActiveView({ phase: "starting" })).toBe(true);
    expect(isSideBySideActiveView({ phase: "lost" })).toBe(false);
    expect(isSideBySideActiveView(null)).toBe(false);
    expect(shouldKeepSideBySideView({ phase: "choosing" })).toBe(true);
    expect(shouldKeepSideBySideView({ phase: "lost" })).toBe(true);
    expect(shouldKeepSideBySideView({ phase: "none" })).toBe(false);
    expect(shouldKeepSideBySideView(undefined)).toBe(false);
    const view = { phase: "running" };
    expect(sideBySideViewFromStatus(view)).toBe(view);
    expect(sideBySideViewFromStatus({ phase: "none" })).toBeNull();
    expect(sideBySideViewFromStatus(undefined)).toBeNull();
  });
});

describe("panel view model", () => {
  it("shows the pick phase when there is no view but a pending pick", () => {
    expect(sideBySidePanelPhase(null, { pick: ["", ""] })).toBe("pick");
    expect(sideBySidePanelPhase(null, null)).toBe("");
    expect(sideBySidePanelPhase({ phase: "running" }, null)).toBe("running");
  });

  it("reads the lost message from message or error", () => {
    expect(sideBySideLostMessage({ message: "丢了" })).toBe("丢了");
    expect(sideBySideLostMessage({ error: "出错了" })).toBe("出错了");
    expect(sideBySideLostMessage({})).toBe("");
    expect(sideBySideLostMessage(null)).toBe("");
  });

  it("resolves a side model from the side record or the pair order", () => {
    const view = {
      models: ["p/a", "p/b"],
      sides: { left: { model: "p/override" } },
    };
    expect(sideBySideSideModel(view, "left", 0)).toBe("p/override");
    expect(sideBySideSideModel(view, "right", 1)).toBe("p/b");
    expect(sideBySideSideModel({}, "left", 0)).toBe("");
    expect(sideBySideSideModel(null, "left", 0)).toBe("");
  });

  it("prefers the catalog display name", () => {
    const names = new Map([["p/a", "模型甲"]]);
    expect(sideBySideModelLabel("p/a", names)).toBe("模型甲");
    expect(sideBySideModelLabel("p/b", names)).toBe("p/b");
    expect(sideBySideModelLabel("p/b", null)).toBe("p/b");
  });

  it("maps the catalog to {value, label} options qualified as provider/id, dropping unavailable entries", () => {
    const catalog = [
      { id: "a", name: "模型甲", provider: "p" },
      { id: "b", name: "", provider: "p" },
      { id: "retired", name: "retired", provider: "p", available: false },
    ];
    expect(sideBySideModelOptionsFromCatalog(catalog)).toEqual([
      { value: "p/a", label: "模型甲" },
      { value: "p/b", label: "b" },
    ]);
  });

  it("never double-qualifies an id that already carries its provider prefix", () => {
    const catalog = [
      { id: "openrouter/auto", name: "Auto", provider: "openrouter" },
      { id: "plain", name: "Plain", provider: "openrouter" },
    ];
    expect(sideBySideModelOptionsFromCatalog(catalog)).toEqual([
      { value: "openrouter/auto", label: "Auto" },
      { value: "openrouter/plain", label: "Plain" },
    ]);
  });

  it("picks the same selection value as the model picker for every catalog entry", () => {
    const catalog = [
      { id: "openrouter/auto", name: "Auto", provider: "openrouter" },
      { id: "a", name: "模型甲", provider: "p" },
      { id: "gpt-5", name: "GPT", provider: "codex" },
    ];
    const displayLookup = buildCatalogDisplayLookup(catalog);
    expect(sideBySideModelOptionsFromCatalog(catalog).map((option) => option.value)).toEqual(
      catalog.map((entry) => buildChatModelOptionFromLookup(entry, displayLookup).value),
    );
  });

  it("normalizes a model value to the picker availability key", () => {
    expect(sideBySideModelValueKey("  P/A  ")).toBe("p/a");
    expect(sideBySideModelValueKey("codex/gpt-5")).toBe("openai/gpt-5");
    expect(sideBySideModelValueKey("openai/gpt-5")).toBe("openai/gpt-5");
    expect(sideBySideModelValueKey("gpt-5")).toBe("gpt-5");
    expect(sideBySideModelValueKey("")).toBe("");
  });

  it("returns an empty list for an empty catalog", () => {
    expect(sideBySideModelOptionsFromCatalog([])).toEqual([]);
  });

  it("only keeps a composer question when there is no entry id", () => {
    expect(sideBySideQuestionFor("E-u1", "讲讲光合作用")).toBe("");
    expect(sideBySideQuestionFor(null, "讲讲光合作用")).toBe("讲讲光合作用");
    expect(sideBySideQuestionFor(undefined, undefined)).toBe("");
  });

  it("hints on the model picker", () => {
    expect(computeSideBySidePickHint(["p/a", "p/a"])).toEqual({
      text: SIDE_BY_SIDE_MESSAGES.PICK_TWO,
      invalid: true,
    });
    expect(computeSideBySidePickHint(["p/a", ""])).toEqual({
      text: "再选右边的模型",
      invalid: false,
    });
    expect(computeSideBySidePickHint(["", ""])).toEqual({ text: "再选右边的模型", invalid: false });
    expect(computeSideBySidePickHint(["p/a", "p/b"])).toEqual({ text: "", invalid: false });
    expect(computeSideBySidePickHint(null)).toEqual({ text: "再选右边的模型", invalid: false });
  });
});

describe("send interception", () => {
  it("ignores empty text and idle sessions", () => {
    expect(decideSideBySideSend({ armed: true, text: "   " })).toEqual({ action: "ignore" });
    expect(decideSideBySideSend({ text: "问一句" })).toEqual({ action: "ignore" });
    expect(decideSideBySideSend({ armed: false, comparing: false, text: "问一句" })).toEqual({
      action: "ignore",
    });
  });

  it("toasts WAIT before BUSY while comparing", () => {
    expect(decideSideBySideSend({ comparing: true, running: true, text: "问一句" })).toEqual({
      action: "toast",
      message: SIDE_BY_SIDE_MESSAGES.WAIT,
    });
  });

  it("refuses busy, attachments and invalid pairs in order", () => {
    expect(decideSideBySideSend({ armed: true, running: true, text: "问一句" })).toEqual({
      action: "toast",
      message: SIDE_BY_SIDE_MESSAGES.BUSY,
    });
    expect(
      decideSideBySideSend({
        armed: true,
        attachmentCount: 1,
        text: "问一句",
        pick: ["p/a", "p/b"],
      }),
    ).toEqual({ action: "toast", message: SIDE_BY_SIDE_MESSAGES.NO_ATTACH });
    expect(decideSideBySideSend({ armed: true, text: "问一句", pick: ["p/a", "p/a"] })).toEqual({
      action: "toast",
      message: SIDE_BY_SIDE_MESSAGES.PICK_TWO,
    });
  });

  it("starts when armed with a valid pair and text", () => {
    expect(decideSideBySideSend({ armed: true, text: " 问一句 ", pick: ["p/a", "p/b"] })).toEqual({
      action: "start",
    });
  });
});

describe("usage and state transitions", () => {
  it("formats per-side and total usage", () => {
    expect(formatSideBySideUsageText({ inputTokens: 1200, outputTokens: 340 })).toBe(
      "输入 1,200 · 输出 340 令牌",
    );
    expect(formatSideBySideUsageText(null)).toBe("");
    expect(
      formatSideBySideTotalUsageText({ inputTokens: 2400, outputTokens: 1200, totalTokens: 3600 }),
    ).toBe("这一题两边一共 3,600 令牌（输入 2,400 · 输出 1,200）");
    expect(formatSideBySideTotalUsageText(undefined)).toBe("");
  });

  it("computes the usage bar percentage and guards zero totals", () => {
    expect(sideBySideUsagePercent(1540, 3600)).toBe(43);
    expect(sideBySideUsagePercent(2060, 3600)).toBe(57);
    expect(sideBySideUsagePercent(100, 0)).toBe(0);
    expect(sideBySideUsagePercent(undefined, undefined)).toBe(0);
    expect(sideBySideUsagePercent(undefined, 100)).toBe(0);
  });

  it("warns only when the adopted side's model was not saved", () => {
    expect(sideBySideAdoptNotice({ modelSaved: false })).toBe(
      "这一边的模型没存成这个会话的模型，下一句还用原来的",
    );
    expect(sideBySideAdoptNotice({ modelSaved: true })).toBeNull();
    expect(sideBySideAdoptNotice({})).toBeNull();
    expect(sideBySideAdoptNotice(null)).toBeNull();
  });

  it("clears the panel on adopt and discard", () => {
    expect(sideBySideStateAfterAdopt()).toEqual({
      view: null,
      texts: { left: "", right: "" },
    });
    expect(sideBySideStateAfterDiscard()).toEqual({ view: null });
  });

  it("builds the starting view with both sides running", () => {
    expect(createStartingSideBySideView(["p/a", "p/b"])).toEqual({
      phase: "starting",
      models: ["p/a", "p/b"],
      sides: {
        left: { model: "p/a", status: "running" },
        right: { model: "p/b", status: "running" },
      },
    });
  });
});

describe("copy table", () => {
  it("keeps the panel copy verbatim", () => {
    expect(SIDE_BY_SIDE_COPY.title).toBe("并排答");
    expect(SIDE_BY_SIDE_COPY.sendLabel).toBe("并排发送");
    expect(SIDE_BY_SIDE_COPY.statusFinal).toBe("答完了");
    expect(SIDE_BY_SIDE_COPY.statusFailed).toBe("未完成");
    expect(SIDE_BY_SIDE_UNSUPPORTED_MESSAGE).toBe("当前内核暂不支持并排对比回答");
  });
});
