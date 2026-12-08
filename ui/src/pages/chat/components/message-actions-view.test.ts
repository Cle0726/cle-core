/* @vitest-environment jsdom */
import { render } from "lit";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { MessageActionsRuntime } from "../message-actions-runtime.ts";
import { renderNativeAssistantActions, type SideBySideStarter } from "./message-actions-view.ts";

const SVG_NS = "http://www.w3.org/2000/svg";
const runtime = { rating: () => null } as unknown as MessageActionsRuntime;

function mount(
  extra: Partial<Parameters<typeof renderNativeAssistantActions>[0]> = {},
  host: HTMLElement = document.createElement("div"),
) {
  render(
    renderNativeAssistantActions({
      runtime,
      userId: "user",
      ownId: "own",
      markdown: "hi",
      busy: false,
      editable: true,
      models: [],
      sessionKey: "agent:main:s1",
      ...extra,
    }),
    host,
  );
  return host;
}

const labels = (host: HTMLElement) =>
  [...host.querySelectorAll<HTMLButtonElement>(".pinkie-msg-btn")].map((button) =>
    button.getAttribute("aria-label"),
  );
const sbsButton = (host: HTMLElement) =>
  host.querySelector<HTMLButtonElement>('.pinkie-msg-btn--sbs[aria-label="并排再答"]');
const flush = () =>
  new Promise((resolve) => {
    setTimeout(resolve, 0);
  });

afterEach(() => {
  delete (globalThis as { Pinkie?: unknown }).Pinkie;
  document.body.innerHTML = "";
  vi.restoreAllMocks();
});

describe("native assistant action icons", () => {
  it("draws every button icon as SVG-namespace paths", () => {
    const host = mount({ sideBySide: { supported: () => true, startComparison: vi.fn() } });
    const buttons = [...host.querySelectorAll<HTMLButtonElement>(".pinkie-msg-btn")];
    expect(labels(host)).toEqual([
      "重新回答",
      "换个模型重新回答",
      "并排再答",
      "复制",
      "复制方式",
      "有帮助",
      "不太好",
    ]);
    for (const button of buttons) {
      const paths = [...button.querySelectorAll("svg > *")];
      expect(paths.length, button.getAttribute("aria-label") ?? "").toBeGreaterThan(0);
      for (const path of paths) {
        expect(path.namespaceURI).toBe(SVG_NS);
        expect(path).toBeInstanceOf(SVGElement);
      }
    }
  });
});

describe("并排再答 key", () => {
  it("sits after the regenerate split, before copy, with the legacy two-column icon", () => {
    const host = mount({ sideBySide: { startComparison: vi.fn() } });
    const sbs = sbsButton(host)!;
    expect(sbs.previousElementSibling?.classList.contains("pinkie-msg-split")).toBe(true);
    expect(sbs.nextElementSibling?.querySelector('[aria-label="复制"]')).not.toBeNull();
    expect(sbs.title).toBe("并排再答");
    expect([...sbs.querySelectorAll("svg > rect")].map((rect) => rect.getAttribute("x"))).toEqual([
      "3.5",
      "13.5",
    ]);
  });

  it("is absent without side-by-side, when unsupported, or when the turn is not editable", () => {
    expect(sbsButton(mount({ sideBySide: null }))).toBeNull();
    expect(sbsButton(mount({ sideBySide: { supported: () => false } }))).toBeNull();
    expect(
      sbsButton(mount({ sideBySide: { startComparison: vi.fn() }, editable: false })),
    ).toBeNull();
    expect(sbsButton(mount({ sideBySide: { startComparison: vi.fn() }, userId: "" }))).toBeNull();
  });

  it("counts an undefined supported() as supported, like the legacy probe", () => {
    expect(sbsButton(mount({ sideBySide: { supported: () => undefined } }))).not.toBeNull();
  });

  it("reads the live Pinkie.sideBySide by default", () => {
    expect(sbsButton(mount({ sideBySide: undefined }))).toBeNull();
    (globalThis as { Pinkie?: unknown }).Pinkie = {
      sideBySide: { supported: () => true, startComparison: vi.fn() },
    };
    expect(sbsButton(mount({ sideBySide: undefined }))).not.toBeNull();
  });

  it("is disabled while the pane is busy, like regenerate", () => {
    expect(
      sbsButton(mount({ sideBySide: { startComparison: vi.fn() }, busy: true }))!.disabled,
    ).toBe(true);
  });

  it("hands the legacy start the pane, key, user entry and message group", () => {
    const pane = document.createElement("openclaw-chat-pane");
    const group = document.createElement("div");
    group.className = "chat-group";
    const host = document.createElement("div");
    group.append(host);
    pane.append(group);
    document.body.append(pane);
    const start = vi.fn();
    const startComparison = vi.fn();
    mount({ sideBySide: { start, startComparison } as SideBySideStarter }, host);
    sbsButton(host)!.click();
    expect(start).toHaveBeenCalledWith({
      pane,
      key: "agent:main:s1",
      entryId: "user",
      anchor: group,
    });
    expect(startComparison).not.toHaveBeenCalled();
  });

  it("starts the native comparison for the user entry and toasts why it did not start", async () => {
    const startComparison = vi.fn(async () => ({ ok: false, message: "先选两个模型" }));
    const host = mount({ sideBySide: { startComparison } });
    sbsButton(host)!.click();
    expect(startComparison).toHaveBeenCalledWith({ key: "agent:main:s1", entryId: "user" });
    await flush();
    expect(document.querySelector(".pinkie-msg-toast")?.textContent).toBe("先选两个模型");
  });

  it("toasts a thrown start error instead of breaking the row", async () => {
    const host = mount({
      sideBySide: {
        start: () => {
          throw new Error("当前内核暂不支持并排对比回答");
        },
      },
    });
    sbsButton(host)!.click();
    await flush();
    expect(document.querySelector(".pinkie-msg-toast")?.textContent).toBe(
      "当前内核暂不支持并排对比回答",
    );
  });
});
