import { expect, it, vi } from "vitest";
import { BoardActionsController } from "./board-actions-controller";

function response(paused: boolean) {
  return { control: { paused, pausedAt: paused ? 42 : null, lastStop: null } };
}

it.each(["success", "failure"])("ignores a delayed refresh %s after pause succeeds", async (result) => {
  let finish!: () => void;
  const slow = new Promise<void>((resolve) => {
    finish = resolve;
  });
  const request = vi.fn().mockImplementationOnce(async () => {
    await slow;
    if (result === "failure") {
      throw new Error("old refresh");
    }
    return response(false);
  }).mockResolvedValueOnce(response(true));
  const board = new BoardActionsController({ request }, "parent");
  const refresh = board.refresh();
  await board.pause();
  finish();
  await refresh;
  expect(board.getSnapshot()).toMatchObject({ paused: true, pausedAt: 42, inlineError: null });
});

it("keeps a confirmed pause even if the newer refresh fails", async () => {
  let finish!: (value: ReturnType<typeof response>) => void;
  const slow = new Promise<ReturnType<typeof response>>((resolve) => {
    finish = resolve;
  });
  const request = vi.fn().mockReturnValueOnce(slow).mockRejectedValueOnce(new Error("refresh failed"));
  const board = new BoardActionsController({ request }, "parent");
  const pause = board.pause();
  await board.refresh();
  finish(response(true));
  await pause;
  expect(board.getSnapshot()).toMatchObject({ paused: true, inlineError: "refresh failed" });
});
