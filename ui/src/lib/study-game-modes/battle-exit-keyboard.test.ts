// @vitest-environment jsdom
import { expect, it, vi } from "vitest";
import { createBattleMode } from "./battle.ts";
import type { StudyGameHost } from "./types.ts";

it("leaves Enter on the exit button to the button, before and after checking an answer", async () => {
  const call = vi.fn().mockResolvedValue({ correct: true, answer: 0 });
  const game = {
    call,
    equippedForm: () => null,
    portrait: () => "",
    art: () => "",
  } satisfies Partial<StudyGameHost>;
  const host = document.createElement("section");
  document.body.append(host);
  const runtime = createBattleMode({ game: game as StudyGameHost }).mountGuard(host, {
    local: () => ({
      guardRoute: {
        payload: {
          attemptId: "guard",
          items: [
            { itemId: "one", prompt: "First?", options: ["A", "B"] },
            { itemId: "two", prompt: "Second?", options: ["A", "B"] },
          ],
        },
      },
    }),
  });
  try {
    host.addEventListener("keydown", (event) => runtime?.keydown?.(event));
    const enter = (target: HTMLElement) =>
      target.dispatchEvent(
        new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true }),
      );
    const exit = host.querySelector<HTMLButtonElement>(".pkb-guard__top button")!;
    host.querySelector<HTMLButtonElement>(".pkb-opt")!.click();
    exit.focus();
    expect(enter(exit)).toBe(true);
    expect(call).not.toHaveBeenCalled();

    // Outside the exit control, Enter still checks the selected answer.
    expect(enter(host)).toBe(false);
    await vi.waitFor(() => expect(host.querySelector(".pkb-guard__explain")).not.toBeNull());
    exit.focus();
    expect(enter(exit)).toBe(true);
    expect(host.querySelector(".pkb-guard__count")?.textContent).toBe("1 / 2");
    expect(enter(host)).toBe(false);
    expect(host.querySelector(".pkb-guard__count")?.textContent).toBe("2 / 2");
  } finally {
    runtime?.unmount?.();
    host.remove();
  }
});
