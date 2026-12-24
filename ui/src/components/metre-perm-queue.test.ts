/* @vitest-environment jsdom */
// K6: Metre's in-card list of the other pending approvals (legacy
// laolao-metre-perm.js P1 / P4) rendered by the native openclaw-exec-approval.
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import type { ExecApprovalDecision, ExecApprovalRequest } from "../app/exec-approval.ts";
import { clip } from "../lib/metre-perm/index.ts";
import "./exec-approval.ts";
import {
  metreApprovalTitle,
  metreQueueActive,
  metreRowDecisions,
  metreRowError,
  metreRowText,
  metreSessionName,
} from "./metre-perm-queue.ts";

type Props = {
  queue: readonly ExecApprovalRequest[];
  busy: boolean;
  error: string | null;
  onDecision: (decision: ExecApprovalDecision) => void | Promise<void>;
  onDecideFor?: (id: string, decision: ExecApprovalDecision) => void | Promise<void>;
};
type Host = HTMLElement & { props?: Props; updateComplete: Promise<boolean> };

function item(id: string, over: Partial<ExecApprovalRequest> = {}): ExecApprovalRequest {
  return {
    id,
    kind: "exec",
    createdAtMs: 1,
    expiresAtMs: Date.now() + 5 * 60_000,
    request: { command: `echo ${id}`, sessionKey: "agent:metre:demo" },
    ...over,
  } as ExecApprovalRequest;
}

async function mount(props: Props): Promise<Host> {
  const host = document.createElement("openclaw-exec-approval") as Host;
  host.props = props;
  document.body.append(host);
  await host.updateComplete;
  return host;
}

const flush = () =>
  new Promise<void>((resolve) => {
    setTimeout(resolve, 0);
  });

beforeAll(() => {
  const proto = globalThis.HTMLDialogElement?.prototype as
    | (HTMLDialogElement & { showModal?: () => void })
    | undefined;
  if (proto && typeof proto.showModal !== "function") {
    proto.showModal = function showModal(this: HTMLDialogElement) {
      this.setAttribute("open", "");
    };
    proto.close = function close(this: HTMLDialogElement) {
      this.removeAttribute("open");
    };
  }
});

afterEach(() => {
  document.body.replaceChildren();
  document.documentElement.removeAttribute("data-laolao-mode");
  delete (globalThis as { PinkieMetrePerm?: unknown }).PinkieMetrePerm;
});

function metre() {
  document.documentElement.setAttribute("data-laolao-mode", "metre");
}

const queue = [item("a"), item("b"), item("c", { request: { command: "pnpm test" } })];

describe("metre-perm-queue helpers", () => {
  it("is active only in Metre and only without the legacy painter", () => {
    const root = { getAttribute: (n: string) => (n === "data-laolao-mode" ? "metre" : null) };
    expect(metreQueueActive({ root, legacyInstalled: false })).toBe(true);
    expect(metreQueueActive({ root, legacyInstalled: true })).toBe(false);
    expect(
      metreQueueActive({ root: { getAttribute: () => "project" }, legacyInstalled: false }),
    ).toBe(false);
    expect(metreQueueActive({ root: null, legacyInstalled: false })).toBe(false);
  });

  it("caps the list height so many pending items cannot push the card buttons off screen", () => {
    const css = readFileSync(
      path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../styles/metre-perm.css"),
      "utf8",
    );
    const start = css.indexOf("openclaw-exec-approval .pk-perm-q {");
    expect(start).toBeGreaterThan(-1);
    const block = css.slice(start, css.indexOf("}", start));
    expect(block).toContain("max-height: min(40vh, 280px)");
    expect(block).toContain("overflow-y: auto");
  });

  it("draws the command as the legacy content-width chip, not a full-row strip", () => {
    const css = readFileSync(
      path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../styles/metre-perm.css"),
      "utf8",
    );
    const start = css.indexOf("openclaw-exec-approval .pk-perm-q__cmd {");
    expect(start).toBeGreaterThan(-1);
    const block = css.slice(start, css.indexOf("}", start));
    for (const decl of [
      "align-self: flex-start",
      "max-width: 100%",
      "box-sizing: border-box",
      "padding: 1px 6px",
      "border-radius: 4px",
      "border: 1px solid var(--pk-perm-rule)",
      "background: var(--metre-bg, var(--bg))",
    ]) {
      expect(block).toContain(decl);
    }
    // The explicit permission rule preserves the original strong line by day,
    // and follows the legacy translucent rule at night.
    expect(css).toContain("--pk-perm-rule: var(--metre-line-strong);");
    expect(css).toContain(
      "--pk-perm-rule: color-mix(in srgb, var(--metre-muted) 60%, transparent);",
    );
  });

  it("keeps the legacy wording, defaults and clipping", () => {
    expect(metreApprovalTitle(item("x"))).toBe("要跑一条命令，等你批");
    expect(metreApprovalTitle(item("x", { kind: "plugin" }))).toBe("一个插件在等你批");
    expect(metreRowDecisions(item("x"))).toEqual(["allow-once", "deny"]);
    expect(
      metreRowDecisions(item("x", { request: { command: "ls", allowedDecisions: ["deny"] } })),
    ).toEqual(["deny"]);
    expect(metreRowText(item("x", { kind: "plugin", pluginTitle: "装插件" }))).toBe("装插件");
    expect(metreRowText(item("x", { kind: "plugin" }))).toBe("插件审批");
    expect(metreRowText(item("x", { request: { command: "y".repeat(200) } }))).toBe(
      clip("y".repeat(200), 80),
    );
    expect(metreSessionName("agent:metre:demo", () => "  改登录页  ")).toBe("改登录页");
    expect(metreSessionName("agent:metre:demo", () => null)).toBe("demo");
    expect(metreSessionName(null)).toBe("");
    expect(metreRowError(new Error("boom"))).toBe("没批成：boom");
    expect(metreRowError(new Error(""))).toBe("没批成：网关暂时没有回应，请稍后再试");
  });
});

describe("openclaw-exec-approval in Metre", () => {
  it("lists the other pending items in the card with the Metre title", async () => {
    metre();
    const host = await mount({
      queue,
      busy: false,
      error: null,
      onDecision: vi.fn(),
      onDecideFor: vi.fn(),
    });
    expect(host.querySelector(".exec-approval-title")?.textContent?.trim()).toBe(
      "要跑一条命令，等你批",
    );
    const list = host.querySelector(".exec-approval-card > .pk-perm-q");
    expect(list?.querySelector(".pk-perm-q__head")?.textContent).toBe("还有 2 处在等你批");
    const rows = [...(list?.querySelectorAll(".pk-perm-q__row") ?? [])];
    expect(rows.map((row) => row.getAttribute("data-id"))).toEqual(["b", "c"]);
    expect(rows[1]?.querySelector(".pk-perm-q__cmd")?.textContent).toBe("pnpm test");
    expect(rows[0]?.querySelector(".pk-perm-q__who")?.textContent).toBe("demo");
    // Sits above the card's own buttons.
    expect(list?.nextElementSibling?.classList.contains("exec-approval-actions")).toBe(true);
  });

  it("resolves a row by id, disabling only that row while it settles", async () => {
    metre();
    let settle!: () => void;
    const onDecideFor = vi.fn(
      () =>
        new Promise<void>((resolve) => {
          settle = resolve;
        }),
    );
    const onDecision = vi.fn();
    const host = await mount({ queue, busy: false, error: null, onDecision, onDecideFor });
    const rowC = () => host.querySelector('.pk-perm-q__row[data-id="c"]');
    rowC()?.querySelector<HTMLButtonElement>(".pk-perm-q__btn--yes")?.click();
    await host.updateComplete;
    expect(onDecideFor).toHaveBeenCalledWith("c", "allow-once");
    expect(onDecision).not.toHaveBeenCalled();
    expect([...(rowC()?.querySelectorAll("button") ?? [])].every((b) => b.disabled)).toBe(true);
    const rowB = host.querySelector('.pk-perm-q__row[data-id="b"]');
    expect([...(rowB?.querySelectorAll("button") ?? [])].some((b) => b.disabled)).toBe(false);
    // A second click while pending does not send again.
    rowC()?.querySelector<HTMLButtonElement>(".pk-perm-q__btn--yes")?.click();
    expect(onDecideFor).toHaveBeenCalledTimes(1);
    settle();
    await flush();
    host.props = { ...host.props!, queue: [queue[0]!, queue[1]!] };
    await host.updateComplete;
    expect(rowC()).toBeNull();
    expect(host.querySelector(".pk-perm-q__head")?.textContent).toBe("还有 1 处在等你批");
  });

  it("shows the gateway error on the row and re-enables it", async () => {
    metre();
    const onDecideFor = vi.fn(() => Promise.reject(new Error("gateway unavailable")));
    const host = await mount({ queue, busy: false, error: null, onDecision: vi.fn(), onDecideFor });
    host
      .querySelector('.pk-perm-q__row[data-id="b"]')
      ?.querySelectorAll<HTMLButtonElement>(".pk-perm-q__btn")[1]
      ?.click();
    await flush();
    await host.updateComplete;
    expect(onDecideFor).toHaveBeenCalledWith("b", "deny");
    const row = host.querySelector('.pk-perm-q__row[data-id="b"]');
    expect(row?.querySelector(".pk-perm-q__err")?.textContent).toBe("没批成：gateway unavailable");
    expect([...(row?.querySelectorAll("button") ?? [])].some((b) => b.disabled)).toBe(false);
    // The active prompt's own error slot is untouched.
    expect(host.querySelector(".exec-approval-error")).toBeNull();
  });

  it("only offers the decisions the request allows", async () => {
    metre();
    const host = await mount({
      queue: [queue[0]!, item("d", { request: { command: "rm x", allowedDecisions: ["deny"] } })],
      busy: false,
      error: null,
      onDecision: vi.fn(),
      onDecideFor: vi.fn(),
    });
    const labels = [...host.querySelectorAll('.pk-perm-q__row[data-id="d"] .pk-perm-q__btn')].map(
      (b) => b.textContent?.trim(),
    );
    expect(labels).toEqual(["拒绝"]);
  });

  it("stays native outside Metre, with the legacy painter, or without a per-item resolver", async () => {
    const props = { queue, busy: false, error: null, onDecision: vi.fn(), onDecideFor: vi.fn() };
    let host = await mount(props);
    expect(host.querySelector(".pk-perm-q")).toBeNull();
    expect(host.querySelector(".exec-approval-title")?.textContent?.trim()).not.toBe(
      "要跑一条命令，等你批",
    );
    document.body.replaceChildren();

    metre();
    (globalThis as { PinkieMetrePerm?: unknown }).PinkieMetrePerm = {};
    host = await mount(props);
    expect(host.querySelector(".pk-perm-q")).toBeNull();
    document.body.replaceChildren();
    delete (globalThis as { PinkieMetrePerm?: unknown }).PinkieMetrePerm;

    host = await mount({ ...props, onDecideFor: undefined });
    expect(host.querySelector(".pk-perm-q")).toBeNull();
  });

  it("re-renders on laolao:modechange: the list follows Metre in and out while the card is open", async () => {
    metre();
    const host = await mount({
      queue,
      busy: false,
      error: null,
      onDecision: vi.fn(),
      onDecideFor: vi.fn(),
    });
    expect(host.querySelector(".pk-perm-q")).not.toBeNull();

    document.documentElement.setAttribute("data-laolao-mode", "chat");
    globalThis.dispatchEvent(new CustomEvent("laolao:modechange", { detail: { mode: "chat" } }));
    await host.updateComplete;
    expect(host.querySelector(".pk-perm-q")).toBeNull();
    expect(host.querySelector(".exec-approval-title")?.textContent?.trim()).not.toBe(
      "要跑一条命令，等你批",
    );

    metre();
    globalThis.dispatchEvent(new CustomEvent("laolao:modechange", { detail: { mode: "metre" } }));
    await host.updateComplete;
    expect(host.querySelectorAll(".pk-perm-q__row")).toHaveLength(2);
  });

  it("stops listening for mode changes once removed", async () => {
    metre();
    const host = await mount({
      queue,
      busy: false,
      error: null,
      onDecision: vi.fn(),
      onDecideFor: vi.fn(),
    });
    const update = vi.spyOn(host as unknown as { requestUpdate: () => void }, "requestUpdate");
    host.remove();
    globalThis.dispatchEvent(new CustomEvent("laolao:modechange", { detail: { mode: "chat" } }));
    expect(update).not.toHaveBeenCalled();
  });

  it("puts the full command in the row title when the shown text is clipped", async () => {
    metre();
    const long = `pnpm run ${"x".repeat(120)}`;
    const host = await mount({
      queue: [item("a"), item("b", { request: { command: long } })],
      busy: false,
      error: null,
      onDecision: vi.fn(),
      onDecideFor: vi.fn(),
    });
    const cmd = host.querySelector(".pk-perm-q__row .pk-perm-q__cmd");
    expect(cmd?.textContent).toBe(clip(long, 80));
    expect(cmd?.getAttribute("title")).toBe(long);
  });

  it("renders no list when only one item is pending", async () => {
    metre();
    const host = await mount({
      queue: [queue[0]!],
      busy: false,
      error: null,
      onDecision: vi.fn(),
      onDecideFor: vi.fn(),
    });
    expect(host.querySelector(".pk-perm-q")).toBeNull();
    expect(host.querySelector(".exec-approval-title")?.textContent?.trim()).toBe(
      "要跑一条命令，等你批",
    );
  });
});
