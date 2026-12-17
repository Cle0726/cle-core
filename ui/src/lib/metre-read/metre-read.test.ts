import { afterEach, describe, expect, it, vi } from "vitest";
import {
  createMetreRead,
  type MetreReadDeps,
  type SpeechSynthesisLike,
  type SpeechSynthesisUtteranceLike,
  type SpeechSynthesisUtteranceCtor,
  type SpeechSynthesisVoiceLike,
} from "./metre-read.ts";

class FakeUtterance implements SpeechSynthesisUtteranceLike {
  voice?: SpeechSynthesisVoiceLike | null;
  lang?: string;
  rate?: number;
  onend?: (() => void) | null;
  onerror?: (() => void) | null;
  constructor(public text: string) {}
}

function createFakeSynth(voices: SpeechSynthesisVoiceLike[] = []): {
  synth: SpeechSynthesisLike;
  spoken: string[];
  cancelSpy: ReturnType<typeof vi.fn>;
  speakAndFinish: () => void;
} {
  const spoken: string[] = [];
  let pending: SpeechSynthesisUtteranceLike | null = null;
  const cancelSpy = vi.fn();
  const synth: SpeechSynthesisLike = {
    getVoices: () => voices,
    cancel: cancelSpy,
    speak: (utterance: SpeechSynthesisUtteranceLike) => {
      spoken.push((utterance as FakeUtterance).text);
      pending = utterance;
    },
  };
  return {
    synth,
    spoken,
    cancelSpy,
    speakAndFinish: () => {
      const u = pending;
      pending = null;
      u?.onend?.();
    },
  };
}

function createDeps(overrides: Partial<MetreReadDeps> = {}): MetreReadDeps {
  return {
    doc: document,
    win: window,
    requestAnimationFrame: (cb: FrameRequestCallback) => globalThis.requestAnimationFrame(cb),
    cancelAnimationFrame: (id: number) => globalThis.cancelAnimationFrame(id),
    SpeechSynthesisUtterance: FakeUtterance as unknown as SpeechSynthesisUtteranceCtor,
    ...overrides,
  };
}

function enterMetre(): void {
  document.documentElement.setAttribute("data-laolao-mode", "metre");
}

function buildGroup(
  bodyText: string,
  footerVariant: "pinkie-msg-row" | "footer-actions" = "footer-actions",
): {
  group: HTMLElement;
  footerSlot: HTMLElement;
} {
  const group = document.createElement("div");
  group.className = "chat-group assistant";
  const bubble = document.createElement("div");
  bubble.className = "chat-bubble";
  const text = document.createElement("div");
  text.className = "chat-text";
  const p = document.createElement("p");
  p.textContent = bodyText;
  text.append(p);
  bubble.append(text);
  group.append(bubble);
  const footer = document.createElement("div");
  footer.className = "chat-group-footer";
  const footerSlot = document.createElement("div");
  footerSlot.className =
    footerVariant === "pinkie-msg-row" ? "pinkie-msg-row--assistant" : "chat-group-footer-actions";
  footer.append(footerSlot);
  group.append(footer);
  document.body.append(group);
  return { group, footerSlot };
}

afterEach(() => {
  document.body.innerHTML = "";
  document.documentElement.removeAttribute("data-laolao-mode");
  vi.restoreAllMocks();
});

describe("readableText", () => {
  it("joins block-level text and skips tool-output/link/button regions", () => {
    const { group } = buildGroup("");
    const bubble = group.querySelector(".chat-bubble") as HTMLElement;
    const text = bubble.querySelector(".chat-text") as HTMLElement;
    text.innerHTML = "";
    const p1 = document.createElement("p");
    p1.textContent = "第一段。";
    const p2 = document.createElement("p");
    p2.textContent = "第二段 https://example.com/x 带链接。";
    const toolCard = document.createElement("div");
    toolCard.className = "chat-tool-card";
    toolCard.textContent = "工具输出不读";
    text.append(p1, toolCard, p2);
    const lib = createMetreRead(createDeps());
    const result = lib.readableText(group);
    expect(result).toBe("第一段。\n第二段 带链接。");
  });

  it("returns an empty string when there is nothing readable", () => {
    const { group } = buildGroup("");
    const lib = createMetreRead(createDeps());
    expect(lib.readableText(group)).toBe("");
  });
});

describe("chunks", () => {
  it("splits on sentence punctuation", () => {
    const lib = createMetreRead(createDeps());
    expect(lib.chunks("第一句。第二句！第三句？")).toEqual(["第一句。", "第二句！", "第三句？"]);
  });

  it("breaks an overlong sentence at or before 160 characters", () => {
    const lib = createMetreRead(createDeps());
    const long = "a".repeat(200);
    const parts = lib.chunks(long);
    expect(parts.length).toBeGreaterThan(1);
    expect(parts.every((p) => p.length <= 160)).toBe(true);
    expect(parts.join("")).toBe(long);
  });

  it.each(["，", ",", " "])("only includes a %j break inside the 160-unit limit", (separator) => {
    const lib = createMetreRead(createDeps());
    const prefix = "甲".repeat(159);
    expect(lib.chunks(prefix + separator + "乙")).toEqual([prefix + separator, "乙"]);
    const full = prefix + "甲";
    expect(lib.chunks(full + separator + "乙")).toEqual([full, (separator + "乙").trim()]);
  });

  it("prefers an earlier break over one just beyond the limit", () => {
    const lib = createMetreRead(createDeps());
    const first = "甲".repeat(80) + "，";
    const second = "乙".repeat(79) + ",丙";
    expect(lib.chunks(first + second)).toEqual([first, second]);
  });

  it("keeps a complete supplementary character that fits exactly at the limit", () => {
    const lib = createMetreRead(createDeps());
    const first = "甲".repeat(158) + "𠮷";
    expect(lib.chunks(first + "乙")).toEqual([first, "乙"]);
  });
});

describe("play / stop", () => {
  it("does nothing and returns false when speech synthesis is unavailable", () => {
    const { group } = buildGroup("念这段");
    const button = document.createElement("button");
    const lib = createMetreRead(createDeps());
    expect(lib.play(group, button)).toBe(false);
    expect(lib.playing).toBe(false);
  });

  it("does nothing and returns false when the group has no readable text", () => {
    const { group } = buildGroup("");
    const bubble = group.querySelector(".chat-bubble") as HTMLElement;
    (bubble.querySelector(".chat-text") as HTMLElement).innerHTML = "";
    const button = document.createElement("button");
    const { synth } = createFakeSynth();
    const lib = createMetreRead(createDeps({ speechSynthesis: () => synth }));
    expect(lib.play(group, button)).toBe(false);
  });

  it("speaks the chunked text and marks playing until onend fires on the last chunk", () => {
    const { group } = buildGroup("这是一句要朗读的话。");
    const button = document.createElement("button");
    const { synth, spoken, speakAndFinish } = createFakeSynth();
    const lib = createMetreRead(createDeps({ speechSynthesis: () => synth }));
    expect(lib.play(group, button)).toBe(true);
    expect(lib.playing).toBe(true);
    expect(spoken).toEqual(["这是一句要朗读的话。"]);
    speakAndFinish();
    expect(lib.playing).toBe(false);
  });

  it("stop() cancels the synthesis and resets playing state", () => {
    const { group } = buildGroup("念一下这句。");
    const button = document.createElement("button");
    const { synth, cancelSpy } = createFakeSynth();
    const lib = createMetreRead(createDeps({ speechSynthesis: () => synth }));
    lib.play(group, button);
    expect(lib.playing).toBe(true);
    lib.stop();
    expect(lib.playing).toBe(false);
    expect(cancelSpy).toHaveBeenCalled();
  });

  it("calling play again on a different group stops the previous one first", () => {
    const { group: groupA } = buildGroup("甲组的话。");
    const { group: groupB } = buildGroup("乙组的话。");
    const buttonA = document.createElement("button");
    const buttonB = document.createElement("button");
    const { synth, spoken } = createFakeSynth();
    const lib = createMetreRead(createDeps({ speechSynthesis: () => synth }));
    lib.play(groupA, buttonA);
    lib.play(groupB, buttonB);
    expect(spoken).toEqual(["甲组的话。", "乙组的话。"]);
    expect(lib.playing).toBe(true);
  });
});

describe("paint", () => {
  it("adds a read button to the footer-actions slot in Metre mode when text is readable", () => {
    enterMetre();
    const { group, footerSlot } = buildGroup("可以朗读的一段话。");
    const { synth } = createFakeSynth();
    const lib = createMetreRead(createDeps({ speechSynthesis: () => synth }));
    lib.paint();
    expect(footerSlot.querySelector(".pk-mread")).not.toBeNull();
    void group;
  });

  it("prefers the pinkie-msg-row--assistant slot over chat-group-footer-actions when both exist", () => {
    enterMetre();
    const { group } = buildGroup("可以朗读的一段话。", "pinkie-msg-row");
    const extra = document.createElement("div");
    extra.className = "chat-group-footer-actions";
    (group.querySelector(".chat-group-footer") as HTMLElement).append(extra);
    const { synth } = createFakeSynth();
    const lib = createMetreRead(createDeps({ speechSynthesis: () => synth }));
    lib.paint();
    expect(group.querySelector(".pinkie-msg-row--assistant .pk-mread")).not.toBeNull();
    expect(extra.querySelector(".pk-mread")).toBeNull();
  });

  it("does not add a button when speech synthesis is unavailable", () => {
    enterMetre();
    const { footerSlot } = buildGroup("可以朗读的一段话。");
    const lib = createMetreRead(createDeps());
    lib.paint();
    expect(footerSlot.querySelector(".pk-mread")).toBeNull();
  });

  it("removes a stale button that is not already parented to the footer slot when the group has no readable text", () => {
    enterMetre();
    const { group, footerSlot } = buildGroup("");
    const bubble = group.querySelector(".chat-bubble") as HTMLElement;
    (bubble.querySelector(".chat-text") as HTMLElement).innerHTML = "";
    // Parented to the footer itself, not the slot: paint() only short-circuits (leaves it alone)
    // when an existing button's parent IS the slot it would otherwise append to.
    const stale = document.createElement("button");
    stale.className = "pk-mread";
    (group.querySelector(".chat-group-footer") as HTMLElement).append(stale);
    const { synth } = createFakeSynth();
    const lib = createMetreRead(createDeps({ speechSynthesis: () => synth }));
    lib.paint();
    expect(group.querySelector(".pk-mread")).toBeNull();
    void footerSlot;
  });

  it("leaves an existing button alone when it is already parented to the footer slot, even if paint runs again", () => {
    enterMetre();
    const { footerSlot } = buildGroup("可以朗读的一段话。");
    const existing = document.createElement("button");
    existing.className = "pk-mread";
    footerSlot.append(existing);
    const { synth } = createFakeSynth();
    const lib = createMetreRead(createDeps({ speechSynthesis: () => synth }));
    lib.paint();
    expect(footerSlot.querySelector(".pk-mread")).toBe(existing);
  });

  it("skips a timeline-step group and a group inside pinkie-session-cards", () => {
    enterMetre();
    const { synth } = createFakeSynth();
    const lib = createMetreRead(createDeps({ speechSynthesis: () => synth }));

    const { group: timelineGroup, footerSlot: timelineSlot } = buildGroup("时间线步骤文字。");
    timelineGroup.classList.add("chat-group--timeline-step");

    const cardsHost = document.createElement("div");
    cardsHost.className = "pinkie-session-cards";
    document.body.append(cardsHost);
    const { group: cardGroup } = buildGroup("卡片里的文字。");
    cardsHost.append(cardGroup);

    lib.paint();
    expect(timelineSlot.querySelector(".pk-mread")).toBeNull();
    expect(cardGroup.querySelector(".pk-mread")).toBeNull();
  });

  it("skips a group whose bubble is still streaming", () => {
    enterMetre();
    const { group, footerSlot } = buildGroup("还在出字的那句话。");
    (group.querySelector(".chat-bubble") as HTMLElement).classList.add("streaming");
    const { synth } = createFakeSynth();
    const lib = createMetreRead(createDeps({ speechSynthesis: () => synth }));
    lib.paint();
    expect(footerSlot.querySelector(".pk-mread")).toBeNull();
  });

  it("removes every button when leaving Metre mode", () => {
    enterMetre();
    const { footerSlot } = buildGroup("可以朗读的一段话。");
    const { synth } = createFakeSynth();
    const lib = createMetreRead(createDeps({ speechSynthesis: () => synth }));
    lib.paint();
    expect(footerSlot.querySelector(".pk-mread")).not.toBeNull();

    document.documentElement.removeAttribute("data-laolao-mode");
    lib.paint();
    expect(footerSlot.querySelector(".pk-mread")).toBeNull();
  });
});

describe("button click", () => {
  it("passes intact characters to each successive utterance at hard breaks", () => {
    enterMetre();
    const first = "甲".repeat(159);
    const second = "𠮷" + "乙".repeat(157);
    const third = "😊丙。";
    const { footerSlot } = buildGroup(first + second + third);
    const { synth, spoken, speakAndFinish } = createFakeSynth();
    const lib = createMetreRead(createDeps({ speechSynthesis: () => synth }));
    lib.paint();
    footerSlot.querySelector<HTMLButtonElement>(".pk-mread")?.click();

    expect(spoken).toEqual([first]);
    speakAndFinish();
    expect(spoken).toEqual([first, second]);
    speakAndFinish();
    expect(spoken).toEqual([first, second, third]);
    speakAndFinish();
    expect(lib.playing).toBe(false);
  });

  it("clicking the button plays, and clicking it again while playing stops", () => {
    enterMetre();
    const { footerSlot } = buildGroup("点一下就念这句。");
    const { synth, spoken } = createFakeSynth();
    const lib = createMetreRead(createDeps({ speechSynthesis: () => synth }));
    lib.paint();
    const button = footerSlot.querySelector(".pk-mread") as HTMLButtonElement;

    button.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    expect(lib.playing).toBe(true);
    expect(spoken).toEqual(["点一下就念这句。"]);

    button.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    expect(lib.playing).toBe(false);
  });
});

function flushFrame(): Promise<void> {
  return new Promise((resolve) => {
    requestAnimationFrame(() => resolve());
  });
}

describe("start / dispose", () => {
  it("paints on the domWatch immediate callback (asynchronously, via requestAnimationFrame)", async () => {
    enterMetre();
    const { footerSlot } = buildGroup("启动时就该出现的朗读键。");
    const { synth } = createFakeSynth();
    const domWatch = {
      watch: vi.fn((_selector: string, callback: () => void, options?: { immediate?: boolean }) => {
        if (options?.immediate) {
          callback();
        }
      }),
    };
    const lib = createMetreRead(createDeps({ speechSynthesis: () => synth, domWatch }));
    lib.start();
    expect(domWatch.watch).toHaveBeenCalled();
    // schedule() defers the actual paint() to the next animation frame.
    await flushFrame();
    expect(footerSlot.querySelector(".pk-mread")).not.toBeNull();
    lib.dispose();
  });

  it("stop()s any active playback and removes buttons on dispose", () => {
    enterMetre();
    const { footerSlot } = buildGroup("正在念的时候被清理。");
    const { synth, cancelSpy } = createFakeSynth();
    const lib = createMetreRead(createDeps({ speechSynthesis: () => synth }));
    lib.start();
    lib.paint();
    const button = footerSlot.querySelector(".pk-mread") as HTMLButtonElement;
    lib.play(footerSlot.closest(".chat-group") as Element, button);
    expect(lib.playing).toBe(true);

    lib.dispose();
    expect(lib.playing).toBe(false);
    expect(cancelSpy).toHaveBeenCalled();
    expect(footerSlot.querySelector(".pk-mread")).toBeNull();
  });

  it("stop()s playback on pinkie:session-selected and on pagehide", () => {
    enterMetre();
    const { footerSlot } = buildGroup("换会话或离开页面要停。");
    const { synth, cancelSpy } = createFakeSynth();
    const lib = createMetreRead(createDeps({ speechSynthesis: () => synth }));
    lib.start();
    lib.paint();
    const button = footerSlot.querySelector(".pk-mread") as HTMLButtonElement;
    lib.play(footerSlot.closest(".chat-group") as Element, button);
    expect(lib.playing).toBe(true);

    window.dispatchEvent(new Event("pinkie:session-selected"));
    expect(lib.playing).toBe(false);
    expect(cancelSpy).toHaveBeenCalled();

    lib.play(footerSlot.closest(".chat-group") as Element, button);
    expect(lib.playing).toBe(true);
    window.dispatchEvent(new Event("pagehide"));
    expect(lib.playing).toBe(false);

    lib.dispose();
  });

  it("is idempotent: calling start twice does not double-register listeners", () => {
    const domWatch = { watch: vi.fn() };
    const lib = createMetreRead(createDeps({ domWatch }));
    lib.start();
    lib.start();
    expect(domWatch.watch).toHaveBeenCalledTimes(1);
    lib.dispose();
  });

  it("is idempotent: calling dispose without start, or twice, does not throw", () => {
    const lib = createMetreRead(createDeps());
    expect(() => lib.dispose()).not.toThrow();
    lib.start();
    lib.dispose();
    expect(() => lib.dispose()).not.toThrow();
  });
});
