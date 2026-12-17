// @vitest-environment jsdom
import { afterEach, expect, it, vi } from "vitest";
import "../components/ensemble/metre-board-controls";
import { BoardActionsController, type BoardActionsRpc } from "../controllers/board-actions-controller";

afterEach(() => { document.body.replaceChildren(); });

it.each([
  { title: "built-in", external: false },
  { title: "external", external: true },
])("removes Stop when the $title voice finishes and ignores a click before rerender", async ({ title, external }) => {
  const request = vi.fn(async (): Promise<never> => {
    throw new Error("unexpected board request");
  }) satisfies BoardActionsRpc["request"];
  const el = document.createElement("metre-board-controls");
  el.controller = new BoardActionsController({ request }, "parent");
  const voice = { threadId: "voice", title, external, running: true };
  el.voices = [voice];
  document.body.append(el);
  await el.updateComplete;
  const button = (id: string) => el.renderRoot.querySelector<HTMLButtonElement>(`[data-contract-btn="${id}"]`);
  const stop = button("voice-stop")!;

  el.voices = [{ ...voice, running: false }];
  stop.click(); // Lit has not yet committed the new snapshot to the DOM.
  await el.updateComplete;

  expect(request).not.toHaveBeenCalled();
  expect(button("voice-stop")).toBeNull();
  expect(button("voice-open")?.disabled).toBe(false);
  expect(button("voice-send")?.disabled).toBe(false);
});


it.each([true, false])(
  "returns focus to the same voice when Stop disappears (board owned focus: %s)",
  async (ownsFocus) => {
    const el = document.createElement("metre-board-controls");
    const outside = document.createElement("button");
    const voice = { threadId: "voice", title: "Voice", external: false, running: true };
    el.voices = [voice, { ...voice, threadId: "other", title: "Other" }];
    document.body.append(el, outside);
    await el.updateComplete;
    const firstRow = el.renderRoot.querySelector(".voice-row")!;
    const stop = firstRow.querySelector<HTMLButtonElement>('[data-contract-btn="voice-stop"]')!;
    const open = firstRow.querySelector<HTMLButtonElement>('[data-contract-btn="voice-open"]')!;
    (ownsFocus ? stop : outside).focus();
    expect(ownsFocus ? el.shadowRoot?.activeElement : document.activeElement).toBe(
      ownsFocus ? stop : outside,
    );
    el.voices = [{ ...voice, running: false }, ...el.voices.slice(1)];
    await el.updateComplete;
    expect(stop.isConnected).toBe(false);
    expect(ownsFocus ? el.shadowRoot?.activeElement : document.activeElement).toBe(
      ownsFocus ? open : outside,
    );
  },
);

it.each([true, false])("ignores stale Stop after switching from external=%s", async (external) => {
  const request = vi.fn(async () => undefined as never);
  const el = document.createElement("metre-board-controls");
  el.controller = new BoardActionsController({ request }, "parent");
  const voice = { threadId: "voice", title: "Voice", external, running: true };
  el.voices = [voice];
  document.body.append(el);
  await el.updateComplete;
  const stop = () => el.renderRoot.querySelector<HTMLButtonElement>('[data-contract-btn="voice-stop"]')!;

  el.voices = [{ ...voice, external: !external }];
  stop().click();
  expect(request).not.toHaveBeenCalled();

  await el.updateComplete;
  stop().click();
  expect(request).toHaveBeenCalledExactlyOnceWith(
    external ? "chat.abort" : "agents.bridge.stop",
    external ? { sessionKey: "voice" } : { threadId: "voice" },
  );
});
