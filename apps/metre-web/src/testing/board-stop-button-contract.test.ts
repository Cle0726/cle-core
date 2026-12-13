// @vitest-environment jsdom
import { afterEach, expect, it, vi } from "vitest";
import "../components/ensemble/metre-board-controls";
import { BoardActionsController, type BoardActionsRpc } from "../controllers/board-actions-controller";

afterEach(() => { document.body.replaceChildren(); });

it.each([
  { title: "built-in", external: false },
  { title: "external", external: true },
])("removes Stop when the $title voice finishes and ignores a click before rerender", async ({ title, external }) => {
  const request = vi.fn<BoardActionsRpc["request"]>();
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
