import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { page } from "vitest/browser";
import type { ExecApprovalRequest } from "../../app/exec-approval.ts";
import "../../components/exec-approval.ts";
import { i18n } from "../../i18n/index.ts";
import { DOM_WATCH_API } from "../dom-watch/dom-watch-boot.ts";
import { installMetrePerm } from "./metre-perm-runtime.ts";
import lockCss from "../../styles/boot/857-metre-lock.css?raw";
import permCss from "../../styles/metre-perm.css?raw";

const key = "agent:metre:browser-fixture";
const reset = new Date(2026, 2, 15, 13);
const target = window as unknown as NonNullable<Parameters<typeof installMetrePerm>[0]>;
let ctrl: ReturnType<typeof installMetrePerm>;
let fixture: HTMLElement;
let styles: HTMLStyleElement;
let request: ReturnType<typeof vi.fn>;
const saved = new Map<string, unknown>();
const override = (slot: string, value: unknown) => {
  saved.set(slot, target[slot]);
  target[slot] = value;
};
beforeEach(() => {
  document.documentElement.setAttribute("data-laolao-mode", "metre");
  styles = document.createElement("style");
  styles.textContent =
    permCss +
    "\n" +
    lockCss +
    `
    html { --metre-text:#292622;--metre-surface:#f6f4ee;--metre-bg:#fff;
      --metre-muted:#777;--metre-hover:#eee;--metre-line:#ccc;--metre-line-strong:#999;
      --metre-cobalt:#2a4199;--metre-danger:#a22;--metre-sans: sans-serif;--metre-serif:serif; }
    .chat-main {position: fixed; bottom: 12px; left: 12px; right: 12px;}
    .agent-chat__composer-controls {display:flex;align-items:center;justify-content:flex-end;}
    .pk-eng-chip { min-width:28px; }
  `;
  document.head.append(styles);
  fixture = document.createElement("section");
  fixture.innerHTML =
    '<openclaw-chat-pane></openclaw-chat-pane><div class="chat-main"><div class="agent-chat__composer-controls"></div></div>';
  Object.assign(fixture.querySelector("openclaw-chat-pane")!, { state: { sessionKey: key } });
  document.body.append(fixture);
  const replies: Record<string, unknown> = {
    "exec.approvals.get": {
      file: { agents: { metre: { security: "deny", ask: "off" } } },
      hash: "fixture",
    },
    "pinkie.metre.planMode.get": { on: true },
    "pinkie.plan.get": {
      plan: { items: [{ status: "completed" }, { status: "in_progress", text: "下一步" }] },
    },
    "usage.status": {
      providers: [
        {
          displayName: "Fixture",
          windows: [{ label: "5h", usedPercent: 91, resetAt: reset.getTime() }],
        },
      ],
    },
    "sessions.usage": {
      sessions: [{ key, model: "fixture", usage: { totalTokens: 1800, totalCost: 0.04 } }],
    },
    "pinkie.project.bind": { binding: { root: "/synthetic/fixture" } },
  };
  request = vi.fn(async (method: string) => replies[method]);
  override("Pinkie", { domWatch: DOM_WATCH_API });
  override("__laolaoSidebar", { gwRequest: request });
  override("PinkieMetrePerm", undefined);
  ctrl = null;
});
afterEach(() => {
  ctrl?.dispose();
  fixture.remove();
  styles.remove();
  for (const [slot, value] of saved) {
    if (value === undefined) {
      delete target[slot];
    } else {
      target[slot] = value;
    }
  }
  saved.clear();
  document.documentElement.removeAttribute("data-laolao-mode");
  document.documentElement.removeAttribute("data-theme");
});
describe("W3-5 production controller + stylesheet in Chromium", () => {
  it.each([
    [390, "light"],
    [760, "dark"],
  ] as const)("status, detail, and Escape focus at %dpx / %s", async (width, theme) => {
    await page.viewport(width, 500);
    document.documentElement.setAttribute("data-theme", theme);
    ctrl = installMetrePerm(target);
    await ctrl!.refresh();
    await page.getByRole("button", { name: /更多操作/ }).click();
    await page.getByRole("menuitem", { name: /会话详情/ }).click();
    const pop = document.querySelector<HTMLElement>(".pk-perm-pop")!;
    const bounds = pop.getBoundingClientRect();
    expect(bounds.left).toBeGreaterThanOrEqual(0);
    expect(bounds.right).toBeLessThanOrEqual(width);
    expect(bounds.top).toBeGreaterThanOrEqual(0);
    expect(bounds.bottom).toBeLessThanOrEqual(500);
    expect(pop.textContent).toContain("计划 1 / 2");
    expect(pop.textContent).toContain(
      "还剩 9% · " +
        (new Date().toDateString() === reset.toDateString() ? "13:00" : "3 月 15 日 13:00") +
        " 重置",
    );
    expect(pop.querySelector('[role="progressbar"]')?.getAttribute("aria-valuenow")).toBe("1");
    expect(getComputedStyle(pop.querySelector(".pk-perm-pop__k")!).color).toBe(
      theme === "dark" ? "rgb(176, 172, 163)" : "rgb(77, 74, 68)",
    );
    const desc = document.createElement("p");
    desc.className = "laolao-metre-lock-dialog__desc";
    fixture.append(desc);
    expect(getComputedStyle(desc).color).toBe(
      theme === "dark" ? "rgb(156, 163, 175)" : "rgb(91, 98, 112)",
    );
    document.activeElement?.dispatchEvent(
      new KeyboardEvent("keydown", { key: "Escape", bubbles: true }),
    );
    expect(document.querySelector(".pk-perm-pop")).toBeNull();
    expect(document.activeElement).toBe(document.querySelector(".pk-perm-chip--stat"));
    expect(
      request.mock.calls.every((c) => !["chat.send", "exec.approvals.set"].includes(c[0])),
    ).toBe(true);
  });
  it.each(["light", "dark"])("approval queue rest-state colors and scrolling in %s", (theme) => {
    document.documentElement.setAttribute("data-theme", theme);
    fixture.insertAdjacentHTML(
      "beforeend",
      '<openclaw-exec-approval><div class="exec-approval-card"><section class="pk-perm-q"><div class="pk-perm-q__head">Head</div><div class="pk-perm-q__row"><code class="pk-perm-q__cmd">test</code><span class="pk-perm-q__who">Who</span></div><div class="pk-perm-q__row">Next</div></section></div></openclaw-exec-approval>',
    );
    const ref = document.createElement("span");
    ref.style.borderTop = "1px solid var(--pk-perm-rule)";
    fixture.append(ref);
    const styleOf = (selector: string) => getComputedStyle(fixture.querySelector(selector)!);
    const queue = styleOf(".pk-perm-q");
    const color = theme === "dark" ? "rgb(176, 172, 163)" : "rgb(77, 74, 68)";
    expect(styleOf(".pk-perm-q__head").color).toBe(color);
    expect(styleOf(".pk-perm-q__who").color).toBe(color);
    expect(queue.borderTopColor).toBe(getComputedStyle(ref).borderTopColor);
    expect(styleOf(".pk-perm-q__cmd").borderTopColor).toBe(queue.borderTopColor);
    expect(styleOf(".pk-perm-q__row + .pk-perm-q__row").borderTopColor).toBe(queue.borderTopColor);
    expect(queue.overflowY).toBe("auto");
    expect(queue.overscrollBehavior).toBe("contain");
    expect(Number.parseFloat(queue.maxHeight)).toBeGreaterThan(0);
    expect(Number.parseFloat(queue.maxHeight)).toBeLessThanOrEqual(280);
  });
  it("keeps queued approval buttons compact and the working-directory label exact in Metre", async () => {
    await page.viewport(820, 800);
    const previousLocale = i18n.getLocale();
    try {
      await i18n.setLocale("zh-CN");
      const queue: ExecApprovalRequest[] = ["first", "second"].map((id) => ({
        id,
        kind: "exec",
        request: { command: id, cwd: "/synthetic/fixture", sessionKey: key },
        createdAtMs: Date.now(),
        expiresAtMs: Date.now() + 60000,
      }));
      const card = document.createElement("openclaw-exec-approval");
      Object.assign(card, {
        props: { queue, busy: false, error: null, onDecision: vi.fn(), onDecideFor: vi.fn() },
      });
      fixture.append(card);
      await expect.poll(() => card.querySelectorAll(".pk-perm-q").length).toBe(1);
      const buttons = [...card.querySelectorAll<HTMLButtonElement>(".pk-perm-q__btn")];
      expect(buttons.map((button) => button.textContent?.trim())).toEqual(["允许一次", "拒绝"]);
      for (const button of buttons) {
        const style = getComputedStyle(button);
        expect(style.minHeight).toBe("30px");
        expect(style.paddingLeft).toBe("10px");
        expect(style.paddingRight).toBe("10px");
        expect(style.fontSize).toBe("12.5px");
        expect(button.getBoundingClientRect().height).toBe(30);
      }
      const primary = getComputedStyle(card.querySelector(".exec-approval-actions .btn.primary")!);
      expect(primary.minHeight).toBe("32px");
      expect(primary.paddingLeft).toBe("15px");
      expect(primary.fontSize).toBe("13.5px");
      const metadata = [...card.querySelectorAll(".exec-approval-meta-row")].map((row) =>
        [...row.children].map((field) => field.textContent?.trim()),
      );
      expect(metadata).toContainEqual(["工作目录", "/synthetic/fixture"]);
      expect(metadata.some(([label]) => label === "文件夹")).toBe(false);
    } finally {
      await i18n.setLocale(previousLocale);
    }
  });
  it("native approval failure stays in the card and emits only a safe diagnostic", async () => {
    ctrl = installMetrePerm(target);
    await ctrl!.refresh();
    const queue: ExecApprovalRequest[] = ["first", "second"].map((id) => ({
      id,
      kind: "exec",
      request: {
        command: "fixture-private-command",
        sessionKey: "agent:metre:fixture-private-session",
        allowedDecisions: ["deny"],
      },
      createdAtMs: Date.now(),
      expiresAtMs: Date.now() + 60000,
    }));
    const onDecideFor = vi
      .fn()
      .mockRejectedValueOnce(new Error("gateway timeout: fixture-private-payload"))
      .mockResolvedValueOnce(undefined);
    const card = document.createElement("openclaw-exec-approval");
    Object.assign(card, {
      props: { queue, busy: false, error: null, onDecision: vi.fn(), onDecideFor },
    });
    fixture.append(card);
    await expect.poll(() => card.querySelectorAll(".pk-perm-q").length).toBe(1);
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    try {
      const row = card.querySelector<HTMLElement>(".pk-perm-q__row")!;
      const deny = row.querySelector<HTMLButtonElement>("button")!;
      deny.click();
      await expect.poll(() => row.dataset.error).toBe("没批成：网关暂时没有回应，请稍后再试");
      expect(deny.disabled).toBe(false);
      expect(warn.mock.calls).toEqual([["[pinkie-metre-perm] approval decision failed"]]);
      expect(onDecideFor.mock.calls).toEqual([["second", "deny"]]);
      deny.click();
      await expect.poll(() => row.querySelector(".pk-perm-q__done")?.textContent).toBe("已拒绝");
      expect(onDecideFor.mock.calls).toEqual([
        ["second", "deny"],
        ["second", "deny"],
      ]);
      expect(warn).toHaveBeenCalledTimes(1);
      expect(request.mock.calls.some((c) => String(c[0]).endsWith(".approval.resolve"))).toBe(
        false,
      );
      expect(card.querySelectorAll(".pk-perm-q")).toHaveLength(1);
    } finally {
      warn.mockRestore();
    }
  });
  it("native approval component remains single-owner, with one explicit per-row decision", async () => {
    ctrl = installMetrePerm(target);
    await ctrl!.refresh();
    const queue: ExecApprovalRequest[] = ["first", "second"].map((id) => ({
      id,
      kind: "exec",
      request: { command: id, sessionKey: key, allowedDecisions: ["deny"] },
      createdAtMs: Date.now(),
      expiresAtMs: Date.now() + 60000,
    }));
    const onDecideFor = vi.fn(async () => {});
    const card = document.createElement("openclaw-exec-approval");
    Object.assign(card, {
      props: { queue, busy: false, error: null, onDecision: vi.fn(), onDecideFor },
    });
    fixture.append(card);
    await expect.poll(() => card.querySelectorAll(".pk-perm-q").length).toBe(1);
    ctrl!.paintApproval();
    expect(card.querySelectorAll(".pk-perm-q")).toHaveLength(1);
    const deny = card.querySelector<HTMLButtonElement>(".pk-perm-q button")!;
    expect(deny.textContent).toBe("拒绝");
    deny.click();
    await expect.poll(() => onDecideFor.mock.calls.length).toBe(1);
    expect(onDecideFor).toHaveBeenCalledWith("second", "deny");
    expect(request.mock.calls.some((c) => String(c[0]).endsWith(".approval.resolve"))).toBe(false);
    expect(installMetrePerm(target)).toBeNull();
  });
});
