import type { ContextCompactionController } from "../../pages/chat/context-compaction-controller.ts";

type Mount = (controller: ContextCompactionController) => () => void;
let mount: Mount | undefined;
const waiting = new Set<() => void>();

/** Chat panes and boot modules may become ready in either order. */
export function installContextCompactRenderer(renderer: Mount): void {
  mount = renderer;
  for (const attach of waiting) {
    attach();
  }
  waiting.clear();
}

export function attachContextCompactPane(controller: ContextCompactionController): () => void {
  let detach: (() => void) | undefined;
  const attach = () => {
    detach = mount?.(controller);
  };
  if (mount) {
    attach();
  } else {
    waiting.add(attach);
  }
  return () => {
    waiting.delete(attach);
    detach?.();
  };
}
