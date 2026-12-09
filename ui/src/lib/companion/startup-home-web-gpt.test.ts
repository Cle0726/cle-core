import { afterEach, describe, expect, it, vi } from "vitest";
import {
  registerWebGptBeforeSend,
  runWebGptBeforeSend,
  type WebGptBeforeSendResult,
} from "../composer-extensions/web-gpt-collab-send-hook.ts";
import {
  createStartupHomeController,
  type StartupHomeController,
} from "./startup-home-controller.ts";

type Pane = NonNullable<Parameters<StartupHomeController["sendFromHome"]>[1]>;

const KEY = "agent:main:home-test";
const TIMEOUT_MESSAGE = "消息暂时没有确认发送";

type Deferred<T> = { promise: Promise<T>; resolve: (value: T) => void };

function deferred<T>(): Deferred<T> {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}

let controller: StartupHomeController | null = null;
let unregister: (() => void) | null = null;
let hookResult: Deferred<WebGptBeforeSendResult> | null = null;

function buildChatDom(): {
  doc: Document;
  pane: Pane;
  textarea: HTMLTextAreaElement;
  button: HTMLButtonElement;
} {
  // An inert document avoids upgrading the fixture to the real custom element.
  const doc = document.implementation.createHTMLDocument();
  const page = doc.createElement("openclaw-chat-page");
  Object.assign(page, { data: { sessionKey: KEY } });
  const main = doc.createElement("div");
  main.className = "chat-main";
  const pane = doc.createElement("openclaw-chat-pane") as unknown as Pane;
  Object.assign(pane, {
    state: { sessionKey: KEY, chatSending: false, chatRunId: null, chatMessages: [] },
  });
  const combobox = doc.createElement("div");
  combobox.className = "agent-chat__composer-combobox";
  const textarea = doc.createElement("textarea");
  textarea.value = "hello";
  combobox.append(textarea);
  const button = doc.createElement("button");
  button.className = "chat-send-btn";
  button.type = "button";
  button.textContent = "发送";
  pane.append(combobox, button);
  main.append(pane);
  page.append(main);
  doc.body.append(page);
  return { doc, pane, textarea, button };
}

async function runScenario(outcome: WebGptBeforeSendResult) {
  const { doc, pane, textarea, button } = buildChatDom();
  const invoked = deferred<void>();
  hookResult = deferred<WebGptBeforeSendResult>();
  const pendingResult = hookResult.promise;
  unregister = registerWebGptBeforeSend(async () => {
    invoked.resolve();
    return pendingResult;
  });
  // Simulates handleSendChat(): the native send button kicks off the web-gpt hook.
  button.addEventListener("click", () => {
    void runWebGptBeforeSend({ sessionKey: KEY, message: "hello", isCurrent: () => true });
  });

  // The controller waits for a *new* session key after createSession, so the
  // href flips from a previous session to the home-test session.
  let href = "http://localhost/chat?session=agent:main:previous";
  const notify = vi.fn<(message: string) => void>();
  controller = createStartupHomeController({
    document: doc,
    sessionStorage: null,
    localStorage: null,
    getHref: () => href,
    createSession: async () => {
      href = `http://localhost/chat?session=${KEY}`;
      return KEY;
    },
    notify,
  });
  controller.enter();

  const sent = controller.sendFromHome(textarea, pane);
  await invoked.promise;
  hookResult.resolve(outcome);
  return { result: await sent, notify };
}

afterEach(() => {
  hookResult?.resolve("cancelled");
  hookResult = null;
  unregister?.();
  unregister = null;
  controller?.destroy();
  controller = null;
  document.body.innerHTML = "";
  for (const name of Array.from(document.documentElement.attributes, (attr) => attr.name)) {
    if (name.startsWith("data-laolao-")) {
      document.documentElement.removeAttribute(name);
    }
  }
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe("startup home + web-gpt before-send hook", () => {
  it("awaits pendingWebGptBeforeSend and succeeds without 4s timeout when hook returns web-direct", async () => {
    const { result, notify } = await runScenario("web-direct");
    expect(result).toBe(true);
    expect(notify).not.toHaveBeenCalledWith(expect.stringContaining(TIMEOUT_MESSAGE));
  });

  it("aborts sendFromHome cleanly when pendingWebGptBeforeSend returns blocked", async () => {
    const { result, notify } = await runScenario("blocked");
    expect(result).toBe(false);
    expect(notify).not.toHaveBeenCalled();
  });
});
