/* @vitest-environment jsdom */

// K6 metre-cmdout boot: Pinkie.metreCmdout publishing and the .pk-mcmd command header.
import { afterEach, describe, expect, it, vi } from "vitest";
import { installMetreCmdout, type MetreCmdoutBoot } from "./metre-cmdout-boot.ts";

const TOOL_KIND_KEY = "__pinkieToolKind";
let boot: MetreCmdoutBoot | null = null;
let frames: Array<() => void> = [];

function flush(): void {
  const queued = frames;
  frames = [];
  for (const callback of queued) {
    callback();
  }
}

async function settle(): Promise<void> {
  for (let i = 0; i < 6; i++) {
    await Promise.resolve();
  }
}

function makeTarget(extra: Record<string, unknown> = {}) {
  const watch = vi.fn();
  const writeText = vi.fn(async (_text: string) => {});
  const target: Record<string, unknown> = {
    document,
    addEventListener: window.addEventListener.bind(window),
    removeEventListener: window.removeEventListener.bind(window),
    requestAnimationFrame: (callback: () => void) => frames.push(callback),
    navigator: { clipboard: { writeText } },
    Pinkie: { domWatch: { watch } },
    ...extra,
  };
  return { target, watch, writeText };
}

function metre(on = true): void {
  if (on) {
    document.documentElement.setAttribute("data-laolao-mode", "metre");
  } else {
    document.documentElement.removeAttribute("data-laolao-mode");
  }
}

/** One work-process step whose card shows argument + output blocks. */
function cardStep(label: string, args: string, output: string, error = false): HTMLElement {
  const process = document.createElement("div");
  process.className = "pinkie-process";
  process.innerHTML = `
    <div class="chat-tool-msg-collapse">
      <div class="chat-tool-msg-summary"><span class="chat-tool-msg-summary__label"></span></div>
      <div class="chat-tool-msg-body">
        <div class="chat-tool-card${error ? " chat-tool-card--error" : ""}">
          <div class="chat-tool-card__block"><pre class="chat-tool-card__block-content"></pre></div>
          <div class="chat-tool-card__block"><pre class="chat-tool-card__block-content"></pre></div>
        </div>
      </div>
    </div>`;
  process.querySelector(".chat-tool-msg-summary__label")!.textContent = label;
  const blocks = process.querySelectorAll(".chat-tool-card__block-content");
  blocks[0].textContent = args;
  blocks[1].textContent = output;
  document.body.append(process);
  return process.querySelector<HTMLElement>(".chat-tool-msg-body")!;
}

const head = () => document.querySelector<HTMLElement>(".pk-mcmd");
const buttons = () => [...document.querySelectorAll<HTMLButtonElement>(".pk-mcmd__btn")];

afterEach(() => {
  boot?.dispose();
  boot = null;
  frames = [];
  vi.useRealTimers();
  document.body.innerHTML = "";
  metre(false);
});

describe("installMetreCmdout bridge", () => {
  it("publishes Pinkie.metreCmdout with the injection's shape and keeps other keys", () => {
    const { target } = makeTarget();
    const domWatch = (target.Pinkie as Record<string, unknown>).domWatch;
    boot = installMetreCmdout(target as never);
    expect(boot).not.toBeNull();
    const pinkie = target.Pinkie as Record<string, unknown>;
    expect(pinkie.domWatch).toBe(domWatch);
    const api = pinkie.metreCmdout as Record<string, unknown>;
    expect(Object.keys(api).toSorted()).toEqual([
      "commandOf",
      "model",
      "paint",
      "plainText",
      "statusOf",
    ]);
    expect(Object.isFrozen(api)).toBe(true);
    const statusOf = api.statusOf as (output: unknown, isError?: boolean) => { text: string };
    expect(statusOf("\u001b[31mboom\u001b[0m\n(Command exited with code 2)").text).toBe("退出码 2");
  });

  it("registers exactly one dom-watch subscription, immediate", () => {
    const { target, watch } = makeTarget();
    boot = installMetreCmdout(target as never);
    expect(watch).toHaveBeenCalledTimes(1);
    expect(watch.mock.calls[0][0]).toBe(".pinkie-process .chat-tool-msg-body, .pk-mcmd");
    expect(watch.mock.calls[0][2]).toEqual({ immediate: true });
  });

  it("is inert when the legacy injection already owns Pinkie.metreCmdout", () => {
    const legacy = { paint: () => {} };
    const { target, watch } = makeTarget();
    (target.Pinkie as Record<string, unknown>).metreCmdout = legacy;
    expect(installMetreCmdout(target as never)).toBeNull();
    expect((target.Pinkie as Record<string, unknown>).metreCmdout).toBe(legacy);
    expect(watch).not.toHaveBeenCalled();
  });

  it("does nothing without a document or with a primitive Pinkie", () => {
    expect(installMetreCmdout({} as never)).toBeNull();
    const { target } = makeTarget({ Pinkie: "marker" });
    expect(installMetreCmdout(target as never)).toBeNull();
    expect(target.Pinkie).toBe("marker");
  });
});

describe("command header", () => {
  it("reads the card once both blocks are drawn: command line, exit code, both copy buttons", () => {
    metre();
    cardStep(
      "执行命令",
      '{"command":"npm test\\nnpm run lint"}',
      "FAIL a.test\n(Command exited with code 1)",
    );
    const { target } = makeTarget();
    boot = installMetreCmdout(target as never);
    boot?.api.paint();
    flush();
    const h = head();
    expect(h?.getAttribute("role")).toBe("group");
    expect(h?.getAttribute("aria-label")).toBe("命令");
    expect(h?.parentElement?.firstElementChild).toBe(h);
    const line = h?.querySelector<HTMLElement>(".pk-mcmd__line");
    expect(line?.textContent).toBe("$ npm test");
    expect(line?.title).toBe("npm test\nnpm run lint");
    const status = h?.querySelector<HTMLElement>(".pk-mcmd__status");
    expect(status?.textContent).toBe("退出码 1");
    expect(status?.dataset.kind).toBe("fail");
    expect(buttons().map((b) => [b.textContent, b.dataset.action, b.type])).toEqual([
      ["复制命令", "command", "button"],
      ["复制输出", "output", "button"],
    ]);
  });

  it("an error card without an exit code says 没成功; a non-command step gets no header", () => {
    metre();
    cardStep("执行命令", '{"cmd":"make"}', "oops", true);
    cardStep("读文件", '{"command":"cat a"}', "text");
    const { target } = makeTarget();
    boot = installMetreCmdout(target as never);
    boot?.api.paint();
    flush();
    expect(document.querySelectorAll(".pk-mcmd")).toHaveLength(1);
    expect(head()?.querySelector(".pk-mcmd__status")?.textContent).toBe("没成功");
  });

  it("prefers this turn's history (by the tool-kind call id) over the card", () => {
    metre();
    const body = cardStep("git", "{}", "");
    const pane = document.createElement("openclaw-chat-pane") as HTMLElement & {
      state?: unknown;
    };
    pane.state = {
      chatMessages: [
        {
          role: "assistant",
          content: [
            {
              type: "toolCall",
              id: "call-1",
              name: "exec",
              arguments: { command: ["git", "status"] },
            },
          ],
        },
        {
          role: "toolResult",
          toolCallId: "call-1",
          isError: false,
          content: [{ type: "text", text: "Command still running (session abc, pid 42)" }],
        },
      ],
    };
    pane.append(body.closest(".pinkie-process")!);
    document.body.append(pane);
    const rowCallId = vi.fn(() => "call-1");
    const { target } = makeTarget({ [TOOL_KIND_KEY]: { rowCallId } });
    boot = installMetreCmdout(target as never);
    boot?.api.paint();
    flush();
    expect(rowCallId).toHaveBeenCalled();
    expect(head()?.querySelector(".pk-mcmd__line")?.textContent).toBe("$ git status");
    const status = head()?.querySelector<HTMLElement>(".pk-mcmd__status");
    expect(status?.textContent).toBe("还在后台跑");
    expect(status?.dataset.kind).toBe("running");
  });

  it("only in Metre: other modes get nothing, leaving Metre removes every header", () => {
    cardStep("执行命令", '{"command":"ls"}', "a\n(Command exited with code 0)");
    const { target } = makeTarget();
    boot = installMetreCmdout(target as never);
    boot?.api.paint();
    flush();
    expect(head()).toBeNull();
    metre();
    window.dispatchEvent(new Event("laolao:modechange"));
    flush();
    expect(head()?.querySelector(".pk-mcmd__status")?.textContent).toBe("退出码 0");
    metre(false);
    window.dispatchEvent(new Event("laolao:modechange"));
    flush();
    expect(head()).toBeNull();
  });

  it("an unchanged call keeps its header nodes (no re-render)", () => {
    metre();
    cardStep("执行命令", '{"command":"ls"}', "(Command exited with code 0)");
    const { target } = makeTarget();
    boot = installMetreCmdout(target as never);
    boot?.api.paint();
    flush();
    const line = head()?.querySelector(".pk-mcmd__line");
    window.dispatchEvent(new Event("pinkie:session-selected"));
    flush();
    expect(document.querySelectorAll(".pk-mcmd")).toHaveLength(1);
    expect(head()?.querySelector(".pk-mcmd__line")).toBe(line);
  });

  it("keeps focused copy actions and reads the latest output as the row updates", async () => {
    metre();
    const body = cardStep("exec", '{"command":"example"}', "one");
    const blocks = body.querySelectorAll(".chat-tool-card__block-content");
    const { target, writeText } = makeTarget();
    boot = installMetreCmdout(target as never);
    const paint = () => {
      boot?.api.paint();
      flush();
    };
    paint();
    const [command, output] = buttons();

    output.focus();
    blocks[1].textContent = "one more";
    paint();
    expect(document.activeElement).toBe(output);
    expect(buttons()[1]).toBe(output);
    blocks[1].textContent = "new text";
    paint();
    output.click();
    await settle();
    expect(writeText).toHaveBeenLastCalledWith("new text");

    command.focus();
    blocks[0].textContent = '{"command":"new example"}';
    blocks[1].textContent = "done\n(Command exited with code 0)";
    paint();
    expect(document.activeElement).toBe(command);
    expect(buttons()[0]).toBe(command);
    expect(head()?.querySelector(".pk-mcmd__line")?.textContent).toBe("$ new example");
    expect(head()?.querySelector(".pk-mcmd__status")?.textContent).toBe("退出码 0");
    command.click();
    await settle();
    expect(writeText).toHaveBeenLastCalledWith("new example");

    blocks[1].textContent = "";
    paint();
    expect(buttons()).toEqual([command]);
    expect(head()?.querySelector(".pk-mcmd__status")).toBeNull();
    blocks[1].textContent = "again";
    paint();
    expect(document.activeElement).toBe(command);
    expect(buttons()[1]?.textContent).toBe("复制输出");
  });

  it("does not take focus from another control when a tool body goes away", () => {
    metre();
    const body = cardStep("exec", '{"command":"example"}', "test");
    const next = document.createElement("button");
    document.body.append(next);
    boot = installMetreCmdout(makeTarget().target as never);
    boot?.api.paint();
    flush();
    next.focus();
    body.remove();
    boot?.api.paint();
    flush();
    expect(head()).toBeNull();
    expect(document.activeElement).toBe(next);
  });

  it("复制命令 / 复制输出 copy the command and the cleaned output, then reset the label", async () => {
    vi.useFakeTimers();
    metre();
    cardStep(
      "执行命令",
      '{"command":"npm test"}',
      "\u001b[32mok\u001b[0m\n(Command exited with code 0)\n\n",
    );
    const { target, writeText } = makeTarget();
    boot = installMetreCmdout(target as never);
    boot?.api.paint();
    flush();
    const [copyCommand, copyOutput] = buttons();
    copyCommand.click();
    await settle();
    expect(writeText).toHaveBeenLastCalledWith("npm test");
    expect(copyCommand.textContent).toBe("已复制");
    vi.advanceTimersByTime(1200);
    expect(copyCommand.textContent).toBe("复制命令");
    copyOutput.click();
    await settle();
    expect(writeText).toHaveBeenLastCalledWith("ok\n(Command exited with code 0)");
  });

  it.each([
    [true, false],
    [true, true],
    [false, false],
    [false, true],
  ])(
    "only shows the latest per-button copy result (success: %s, older result first: %s)",
    async (ok, oldFirst) => {
      vi.useFakeTimers();
      metre();
      const body = cardStep("exec", '{"command":"example"}', "first");
      const { target, writeText } = makeTarget();
      const finish: Array<(success: boolean) => void> = [];
      writeText.mockImplementation(
        () =>
          new Promise<void>((resolve, reject) => {
            finish.push((success) => (success ? resolve() : reject(new Error("refused"))));
          }),
      );
      boot = installMetreCmdout(target as never);
      boot?.api.paint();
      flush();
      const [command, output] = buttons();
      output.click();
      command.click();
      body.querySelectorAll(".chat-tool-card__block-content")[1].textContent = "newest text";
      boot?.api.paint();
      flush();
      output.click();
      expect(writeText.mock.calls.map(([text]) => text)).toEqual([
        "first",
        "example",
        "newest text",
      ]);

      const label = ok ? "已复制" : "没复制上";
      if (oldFirst) {
        finish[0](!ok);
        await settle();
        expect(output.textContent).toBe("复制输出");
      }
      finish[2](ok);
      await settle();
      expect(output.textContent).toBe(label);
      vi.advanceTimersByTime(600);
      if (!oldFirst) {
        finish[0](!ok);
      }
      finish[1](false);
      await settle();
      expect(output.textContent).toBe(label);
      expect(command.textContent).toBe("没复制上");
      vi.advanceTimersByTime(600);
      expect(output.textContent).toBe("复制输出");
      expect(command.textContent).toBe("没复制上");
    },
  );

  it("clears old feedback while a later copy is pending", async () => {
    vi.useFakeTimers();
    metre();
    cardStep("exec", '{"command":"example"}', "text");
    const { target, writeText } = makeTarget();
    boot = installMetreCmdout(target as never);
    boot?.api.paint();
    flush();
    const button = buttons()[1];
    button.click();
    await settle();
    expect(button.textContent).toBe("已复制");
    let fail!: () => void;
    writeText.mockImplementationOnce(
      () =>
        new Promise<void>((_resolve, reject) => {
          fail = () => reject(new Error("refused"));
        }),
    );
    vi.advanceTimersByTime(600);
    button.click();
    expect(button.textContent).toBe("复制输出");
    fail();
    await settle();
    vi.advanceTimersByTime(600);
    expect(button.textContent).toBe("没复制上");
    vi.advanceTimersByTime(600);
    expect(button.textContent).toBe("复制输出");
  });

  it("a refused clipboard says 没复制上", async () => {
    metre();
    cardStep("执行命令", '{"command":"ls"}', "(Command exited with code 0)");
    const { target, writeText } = makeTarget();
    writeText.mockRejectedValueOnce(new Error("denied"));
    boot = installMetreCmdout(target as never);
    boot?.api.paint();
    flush();
    buttons()[0].click();
    await settle();
    expect(buttons()[0].textContent).toBe("没复制上");
  });

  it("dispose stops painting and copying and removes the bridge", async () => {
    metre();
    cardStep("执行命令", '{"command":"ls"}', "(Command exited with code 0)");
    const { target, writeText } = makeTarget();
    boot = installMetreCmdout(target as never);
    boot?.api.paint();
    flush();
    const button = buttons()[0];
    boot?.dispose();
    boot = null;
    expect(Object.hasOwn(target.Pinkie as object, "metreCmdout")).toBe(false);
    button.click();
    await settle();
    expect(writeText).not.toHaveBeenCalled();
    head()?.remove();
    window.dispatchEvent(new Event("laolao:modechange"));
    flush();
    expect(head()).toBeNull();
  });
});
