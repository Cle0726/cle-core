/* @vitest-environment jsdom */
import { expect, it, vi } from "vitest";
import type { ComposerLiveState } from "../controllers/composer-live-wiring.js";
import { INITIAL_ATTACHMENT_MODEL } from "../state/attachment-state.js";
import type { MetreComposerBar } from "./composer/metre-composer-bar.js";
import { MetreApp } from "./metre-app.js";

const live: ComposerLiveState = {
  sendKey: "modifier-enter", tempoTier: "high", queuedItems: [], attachments: INITIAL_ATTACHMENT_MODEL,
  quotedReply: null, slashCommands: [{ id: "think", label: "/think" }],
};
const row = { key: "A", thinkingDefault: "high",
  thinkingLevels: [{ id: "off", label: "Off" }, { id: "low", label: "Low" }] };
async function mount() {
  const app = new MetreApp();
  app.model = { sessions: [row], selectedKey: row.key, connection: "connected", composerLive: live };
  document.body.append(app);
  await app.updateComplete;
  const bar = app.shadowRoot!.querySelector<MetreComposerBar>("metre-composer-bar")!;
  await bar.updateComplete;
  const input = bar.shadowRoot!.querySelector("textarea")!;
  const picker = () => app.shadowRoot!.querySelector<HTMLSelectElement>(".session-think-draft");
  const settle = async () => { await app.updateComplete; await bar.updateComplete; };
  async function type(value: string) {
    input.value = value;
    input.dispatchEvent(new Event("input", { bubbles: true, composed: true }));
    await settle();
  }
  const send = vi.fn();
  app.addEventListener("metre-send-message", event => send((event as CustomEvent).detail));
  return { app, bar, input, picker, settle, type, send };
}

it("stages only advertised levels, uses ordinary explicit Send, and never reports an optimistic save", async () => {
  const { app, input, picker, settle, type, send } = await mount();
  try {
    await type("my draft");
    expect(picker()).toBeNull();
    await type("/think ");
    const select = picker()!;
    expect(select.assignedSlot?.name).toBe("command-args");
    expect(Array.from(select.options, option => [option.value, option.textContent])).toEqual([
      ["", "会话：默认（高）"], ["default", "沿用默认"], ["off", "关闭"], ["low", "低"],
    ]);
    expect(select.options[0]!.textContent).toContain("默认（高）");
    select.value = "off";
    select.dispatchEvent(new Event("change"));
    await settle();
    expect(picker()).toBeNull();
    expect(input.value).toBe("/think off");
    expect(send).not.toHaveBeenCalled();
    // Still editable and subject to the configured send key, not a hidden RPC.
    await type("/think low");
    input.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
    expect(send).not.toHaveBeenCalled();
    input.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", ctrlKey: true, bubbles: true }));
    expect(send.mock.calls).toEqual([[{ key: "A", text: "/think low" }]]);
    await type("/think ");
    expect(picker()!.options[0]!.textContent).toContain("默认（高）");
    app.model = { ...app.model, sessions: [{ ...row, thinkingLevel: "off" }] };
    await settle();
    expect(picker()!.options[0]!.textContent).toContain("会话：关闭");
    expect(app.model.composerLive!.tempoTier).toBe("high");
  } finally { app.remove(); }
});

it("ignores stale choices and does not send a staged command to a new session", async () => {
  const { app, bar, input, picker, settle, type, send } = await mount();
  try {
    await type("/think ");
    const old = picker()!;
    app.model = { ...app.model, selectedKey: "B" };
    app.model = { ...app.model, selectedKey: "A" };
    old.value = "low";
    old.dispatchEvent(new Event("change"));
    await settle();
    expect(input.value).toBe("/think ");
    const valid = picker()!;
    valid.value = "default";
    valid.dispatchEvent(new Event("change"));
    await settle();
    expect(input.value).toBe("/think default");
    app.model = { ...app.model, selectedKey: "B" };
    // An obsolete child may deliver its previous value before the parent renders.
    bar.dispatchEvent(new CustomEvent("metre-composer-submit", { detail: { value: "/think default" }, bubbles: true, composed: true }));
    expect(send).not.toHaveBeenCalled();
    await settle();
    expect(input.value).toBe("/think ");
    expect(picker()).toBeNull();
    app.model = { ...app.model, selectedKey: "A", composerLive: { ...live, slashCommands: [] } };
    await settle();
    expect(picker()).toBeNull();
    app.model = { ...app.model, composerLive: live, sessions: [{ key: "A" }] };
    await settle();
    expect(picker()).toBeNull();
  } finally { app.remove(); }
});

it("preserves both a prepared command and subsequently attached context rather than sending them together", async () => {
  const { app, input, picker, settle, type, send } = await mount();
  try {
    await type("/think ");
    const select = picker()!;
    select.value = "low";
    select.dispatchEvent(new Event("change"));
    await settle();
    const file = { id: "1", name: "note.txt", size: 1 };
    app.model = { ...app.model, composerLive: { ...live,
      quotedReply: { messageId: "m", excerpt: "quoted" },
      attachments: { entries: [{ file, displayName: file.name, kind: "document" }] },
    } };
    await settle();
    input.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", ctrlKey: true, bubbles: true }));
    expect(send).not.toHaveBeenCalled();
    expect(input.value).toBe("/think low");
    expect(app.model.composerLive!.attachments.entries).toHaveLength(1);
    expect(app.shadowRoot!.querySelector('[slot="command-args"][role="status"]')).not.toBeNull();
    app.model = { ...app.model, composerLive: live };
    await settle();
    input.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", ctrlKey: true, bubbles: true }));
    expect(send.mock.calls).toEqual([[{ key: "A", text: "/think low" }]]);
  } finally { app.remove(); }
});
