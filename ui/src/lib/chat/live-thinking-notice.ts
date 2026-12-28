/** Says where a thinking level changed during a run starts, in the shared toast. */
export function announceLiveThinking(applies: "next-step" | "next-turn" | undefined): void {
  if (!applies) {
    return;
  }
  const message =
    applies === "next-step"
      ? "思考档位已改：下一步起用，正在跑的这一步不变"
      : "思考档位已改：这一轮不变，下一条消息起用";
  window.dispatchEvent(new CustomEvent("laolao:toast", { detail: { message } }));
}
