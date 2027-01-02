/**
 * Metre Read —— Metre 模式下，助手回答底部的「朗读这条回答」按键。
 * 用系统自带的语音合成（speechSynthesis）念出整条回答的正文，不念代码块、工具输出、链接、来源角标的数字。
 * 一次只念一条；没有语音合成的环境（或没有可用声音）不出这个键。
 * 只在 Metre 里生效；其他模式一个字不动。不调网关、不加定时器、不新增 window.__ 全局名。
 * 由 /ui/injections/laolao-metre-read.js（super-pinkie 仓库）迁移而来：
 * 显式依赖注入，零全局读取（window.Pinkie / window.speechSynthesis / window.SpeechSynthesisUtterance 均经 deps 传入）。
 * 只读本会话历史里已有的工具结果文本；不探测端口、不发请求、不加定时器；不自动打开。
 */

export interface SpeechSynthesisVoiceLike {
  lang: string;
  name: string;
  localService?: boolean;
}

export interface SpeechSynthesisUtteranceLike {
  voice?: SpeechSynthesisVoiceLike | null;
  lang?: string;
  rate?: number;
  onend?: (() => void) | null;
  onerror?: (() => void) | null;
}

export type SpeechSynthesisUtteranceCtor = new (text: string) => SpeechSynthesisUtteranceLike;

export interface SpeechSynthesisLike {
  getVoices?: () => SpeechSynthesisVoiceLike[];
  cancel: () => void;
  speak: (utterance: SpeechSynthesisUtteranceLike) => void;
}

type MetreReadWatchHandle = { disconnect: () => void };

export interface MetreReadDeps {
  doc: Document;
  win: Window;
  requestAnimationFrame: typeof requestAnimationFrame;
  cancelAnimationFrame: typeof cancelAnimationFrame;
  /** 可选：语音合成入口；未注入或返回 null 时，朗读键不出现。 */
  speechSynthesis?: () => SpeechSynthesisLike | null;
  /** 可选：SpeechSynthesisUtterance 构造器；未注入时朗读键不出现（视为环境不支持）。 */
  SpeechSynthesisUtterance?: SpeechSynthesisUtteranceCtor;
  /** 可选：宿主的 DOM 变化监听桥（未注入时只靠 modechange/session-selected 两个事件重画）。 */
  domWatch?: {
    watch: (
      selector: string,
      callback: () => void,
      options?: { immediate?: boolean; always?: boolean },
    ) => MetreReadWatchHandle | void;
  };
}

export interface MetreRead {
  start: () => void;
  dispose: () => void;
  readableText: (group: Element) => string;
  chunks: (text: string) => string[];
  play: (group: Element, button: HTMLButtonElement) => boolean;
  stop: () => void;
  paint: () => void;
  readonly playing: boolean;
}

const SKIP =
  "pre, code, .chat-tool-card, .chat-activity-group, .pinkie-cite, .pinkie-sources, .katex-mathml, .pinkie-msg-row, .pinkie-fork-action, button";
const BLOCK = "p, li, h1, h2, h3, h4, h5, h6, blockquote, td, th";
const CJK_RE = /[㐀-鿿]/u;
const ICON_PLAY =
  '<path d="M4 10v4h3l5 4V6L7 10z"/><path d="M16 9a4 4 0 0 1 0 6"/><path d="M18.5 6.5a8 8 0 0 1 0 11"/>';
// 「停止朗读」：播放器通用的实心圆角方块停止键（11-24 打回空心细框认不出来；11-25 打回 6.4px 太小 → 9.9px）。
const ICON_STOP =
  '<rect x="3.5" y="3.5" width="17" height="17" rx="3" fill="currentColor" stroke="none"/>';
const LABEL: Record<"idle" | "playing", string> = { idle: "朗读", playing: "停止朗读" };

export function readableText(group: Element): string {
  const parts: string[] = [];
  for (const box of group.querySelectorAll(".chat-bubble .chat-text")) {
    const walker = box.ownerDocument.createTreeWalker(box, NodeFilter.SHOW_TEXT);
    let node: Node | null;
    let line = "";
    let block: Element | null = null;
    while ((node = walker.nextNode())) {
      if ((node.parentElement as HTMLElement | null)?.closest(SKIP)) {
        continue;
      }
      const own = (node.parentElement as HTMLElement | null)?.closest(BLOCK) || box;
      if (own !== block && line) {
        parts.push(line);
        line = "";
      }
      block = own;
      line += node.nodeValue || "";
    }
    if (line) {
      parts.push(line);
    }
  }
  return parts
    .map((text) =>
      text
        .replace(/https?:\/\/\S+/g, "")
        .replace(/[*`_~#|[\]{}]/g, "")
        .replace(/\s+/g, " ")
        .trim(),
    )
    .filter(Boolean)
    .join("\n");
}

export function chunks(text: string): string[] {
  const maxUnits = 160;
  const out: string[] = [];
  for (const sentence of text.match(/[^。！？!?；;\n]+[。！？!?；;]?/gu) || []) {
    let rest = sentence.trim();
    while (rest.length > maxUnits) {
      const cut = Math.max(
        rest.lastIndexOf("，", maxUnits - 1),
        rest.lastIndexOf(",", maxUnits - 1),
        rest.lastIndexOf(" ", maxUnits - 1),
      );
      let at = cut > 40 ? cut + 1 : maxUnits;
      // If a surrogate pair straddles the limit, keep both units in the next chunk.
      if ((rest.codePointAt(at - 1) ?? 0) > 0xffff) {
        at -= 1;
      }
      out.push(rest.slice(0, at));
      rest = rest.slice(at).trim();
    }
    if (rest) {
      out.push(rest);
    }
  }
  return out;
}

function pickVoice(
  text: string,
  voices: readonly SpeechSynthesisVoiceLike[],
): SpeechSynthesisVoiceLike | null {
  const chinese = CJK_RE.test(text);
  const want = chinese ? /^zh(-|_|$)/i : /^en(-|_|$)/i;
  return (
    voices.find((v) => want.test(v.lang) && /natural|neural|online/i.test(v.name)) ||
    voices.find((v) => want.test(v.lang) && v.localService) ||
    voices.find((v) => want.test(v.lang)) ||
    null
  );
}

interface CurrentRun {
  group: Element;
  button: HTMLButtonElement;
  run: { cancelled: boolean };
}

export function createMetreRead(deps: MetreReadDeps): MetreRead {
  const root = deps.doc.documentElement;
  const isMetre = (): boolean => root.getAttribute("data-laolao-mode") === "metre";
  const synth = (): SpeechSynthesisLike | null => deps.speechSynthesis?.() ?? null;
  const available = (): boolean => Boolean(deps.SpeechSynthesisUtterance) && Boolean(synth());

  let current: CurrentRun | null = null;

  function setState(button: HTMLButtonElement | null, state: "idle" | "playing"): void {
    if (!button) {
      return;
    }
    const playing = state === "playing";
    button.dataset.state = state;
    button.setAttribute("aria-pressed", playing ? "true" : "false");
    button.setAttribute("aria-label", LABEL[state]);
    // 悬停提示由样式用 aria-label 画（::after），不再设 title，免得系统提示和它叠两层。
    button.removeAttribute("title");
    const svg = button.querySelector("svg");
    if (svg) {
      svg.innerHTML = playing ? ICON_STOP : ICON_PLAY;
    }
  }

  function stop(): void {
    if (!current) {
      return;
    }
    const { group, run } = current;
    current = null;
    run.cancelled = true;
    try {
      synth()?.cancel();
    } catch {
      // 合成引擎在某些环境下 cancel() 会抛，吞掉即可：已经把 current 清空了。
    }
    if (group.isConnected) {
      for (const button of group.querySelectorAll<HTMLButtonElement>(".pk-mread")) {
        setState(button, "idle");
      }
    }
  }

  function play(group: Element, button: HTMLButtonElement): boolean {
    const speech = synth();
    const text = readableText(group);
    const Utterance = deps.SpeechSynthesisUtterance;
    if (!speech || !text || !Utterance) {
      return false;
    }
    stop();
    const parts = chunks(text);
    const run = { cancelled: false };
    current = { group, button, run };
    setState(button, "playing");
    const voice = pickVoice(text, speech.getVoices?.() || []);
    let index = 0;
    const finish = (): void => {
      if (current?.run === run) {
        stop();
      }
    };
    const next = (): void => {
      if (run.cancelled) {
        return;
      }
      if (index >= parts.length) {
        finish();
        return;
      }
      const say = new Utterance(parts[index++]);
      if (voice) {
        say.voice = voice;
        say.lang = voice.lang;
      } else {
        say.lang = CJK_RE.test(text) ? "zh-CN" : "en-US";
      }
      say.rate = 1;
      // oxlint-disable-next-line unicorn/prefer-add-event-listener -- SpeechSynthesisUtteranceLike is a DI shape, not a real DOM EventTarget: it has no addEventListener.
      say.onend = next;
      // oxlint-disable-next-line unicorn/prefer-add-event-listener -- same DI shape as above.
      say.onerror = finish;
      speech.speak(say);
    };
    try {
      speech.cancel();
    } catch {
      // 同上：清场失败不影响后续播放。
    }
    next();
    return true;
  }

  function makeButton(): HTMLButtonElement {
    const button = deps.doc.createElement("button");
    button.type = "button";
    button.className = "pinkie-msg-btn pk-mread";
    const icon = deps.doc.createElement("span");
    icon.className = "pinkie-msg-icon";
    icon.innerHTML =
      '<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"></svg>';
    button.append(icon);
    setState(button, "idle");
    button.addEventListener("click", (event) => {
      event.stopPropagation();
      const group = button.closest(".chat-group.assistant");
      if (!group) {
        return;
      }
      if (current?.group === group) {
        stop();
      } else {
        play(group, button);
      }
    });
    return button;
  }

  function paint(): void {
    if (!isMetre() || !available()) {
      cleanup();
      return;
    }
    for (const group of deps.doc.querySelectorAll(".chat-group.assistant")) {
      if (
        group.classList.contains("chat-group--timeline-step") ||
        group.closest(".pinkie-session-cards")
      ) {
        continue;
      }
      if (group.querySelector(".chat-bubble.streaming")) {
        continue; // 还在出字的不给键，念完整的
      }
      const slot =
        group.querySelector(".chat-group-footer .pinkie-msg-row--assistant") ||
        group.querySelector(".chat-group-footer .chat-group-footer-actions");
      if (!slot) {
        continue;
      }
      const old = group.querySelector<HTMLButtonElement>(".pk-mread");
      if (old && old.parentElement === slot) {
        continue;
      }
      if (!readableText(group)) {
        old?.remove();
        continue;
      }
      const button = old || makeButton();
      if (current?.group === group) {
        current.button = button;
        setState(button, "playing");
      }
      slot.append(button);
    }
  }

  function cleanup(): void {
    stop();
    const list =
      typeof deps.doc.getElementsByClassName === "function"
        ? Array.from(deps.doc.getElementsByClassName("pk-mread"))
        : Array.from(deps.doc.querySelectorAll(".pk-mread"));
    for (const button of list) {
      button.remove();
    }
  }

  type ReadRun = { watch: MetreReadWatchHandle | void };
  let active: ReadRun | undefined;
  let frame = 0;
  const schedule = (): void => {
    const run = active;
    if (run && !frame) {
      frame = deps.requestAnimationFrame(() => {
        if (active === run) {
          frame = 0;
          paint();
        }
      });
    }
  };

  const onSessionSelected = (): void => stop();
  const onPageHide = (): void => stop();

  function start(): void {
    if (active) {
      return;
    }
    const run: ReadRun = { watch: undefined };
    active = run;
    // 一个监听同时管两件事：新出现的按键行补上朗读键；正在念的那条被删掉（删除消息、换分支、会话重载）就停。
    run.watch = deps.domWatch?.watch(
      ".chat-group.assistant .chat-group-footer-actions",
      () => {
        if (active !== run) {
          return;
        }
        if (current && !current.group.isConnected) {
          stop();
        }
        schedule();
      },
      { immediate: true, always: true },
    );
    deps.win.addEventListener("laolao:modechange", schedule);
    deps.win.addEventListener("pinkie:session-selected", onSessionSelected);
    deps.win.addEventListener("pagehide", onPageHide);
  }

  function dispose(): void {
    const run = active;
    if (!run) {
      return;
    }
    active = undefined;
    if (run.watch && typeof run.watch.disconnect === "function") {
      run.watch.disconnect();
    }
    deps.win.removeEventListener("laolao:modechange", schedule);
    deps.win.removeEventListener("pinkie:session-selected", onSessionSelected);
    deps.win.removeEventListener("pagehide", onPageHide);
    if (frame) {
      deps.cancelAnimationFrame(frame);
      frame = 0;
    }
    cleanup();
  }

  return Object.freeze({
    start,
    dispose,
    readableText,
    chunks,
    play,
    stop,
    paint,
    get playing(): boolean {
      return Boolean(current);
    },
  });
}
