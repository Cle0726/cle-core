import { expect, it, vi } from "vitest";
import { BOARD_LOCKED_ERROR, BOARD_OFFLINE_ERROR, BoardActionsController } from "./board-actions-controller.js";

it.each(["pause", "stop", "send"] as const)("rechecks access after announcing %s", async (action) => {
  const request = vi.fn().mockResolvedValue({ control: { paused: true } });
  const board = new BoardActionsController({ request }, "parent");
  const target = { threadId: "child", external: true };
  const run = () => {
    if (action === "send") {
      return board.sendToVoice(target, "hello");
    }
    return action === "stop" ? board.stopVoice(target) : board.pause();
  };
  const unsubscribe = board.subscribe((state) => {
    if (state.busyAction && state.connected && !state.locked) {
      if (action === "stop") {
        board.setConnected(false);
      } else {
        board.setLocked(true);
      }
    }
  });
  await run();
  expect(request).not.toHaveBeenCalled();
  expect(board.getSnapshot()).toMatchObject({
    busyAction: null,
    inlineError: action === "stop" ? BOARD_OFFLINE_ERROR : BOARD_LOCKED_ERROR,
  });
  unsubscribe();
  board.setLocked(false);
  board.setConnected(true);
  await run();
  expect(request).toHaveBeenCalledOnce();
});
