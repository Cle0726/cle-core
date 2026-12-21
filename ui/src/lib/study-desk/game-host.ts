import type { RewardController } from "../study-desk-views/reward.ts";
import type { DeskConversationController } from "./conversation.ts";
import type { DeskChatController } from "./desk-chat.ts";
import type { StudyDeskController } from "./study-desk.ts";
import type { StudyDeskViewContext, StudyDeskViewHandle } from "./types.ts";

function adaptGo(go: StudyDeskController["go"]) {
  return (view: string, opts?: unknown) =>
    go(view, opts && typeof opts === "object" ? { ...opts } : undefined);
}

type GameView = {
  title: string;
  unmount?: () => void;
  mount: (
    host: HTMLElement,
    ctx: Omit<StudyDeskViewContext, "go"> & { go: ReturnType<typeof adaptGo> },
  ) => StudyDeskViewHandle | void | Promise<StudyDeskViewHandle | void>;
};

const hosts = new WeakMap<object, ReturnType<typeof createHost>>();

type Services = {
  reward: RewardController;
  conversation: DeskConversationController;
  chat: DeskChatController;
};

function createHost(controller: StudyDeskController, doc: Document, services?: Services) {
  return {
    ...controller,
    services,
    icon: (name: string, opts?: { size?: string }) => controller.icon?.(name, opts) ?? "",
    go: adaptGo(controller.go),
    pane: () => {
      // A game can launch from chat before its study pane is visible.
      const current = controller.local?.();
      return controller.pages().find((page) => page.state === current || page.focused) ?? null;
    },
    rootElement: () => doc.getElementById("pinkie-study-desk"),
    registerView(id: string, spec: GameView) {
      return controller.registerView(id, {
        title: spec.title,
        mount(host, ctx) {
          let disposed = false;
          let paused = false;
          let runtime: StudyDeskViewHandle | void;
          const attach = (view: StudyDeskViewHandle | void) => {
            if (disposed) {
              view?.unmount?.();
              return;
            }
            runtime = view ?? (spec.unmount ? { unmount: () => spec.unmount?.() } : undefined);
            if (paused) {
              runtime?.pause?.();
            }
          };
          const result = spec.mount(host, { ...ctx, go: adaptGo(ctx.go) });
          if (result && "then" in result) {
            void result.then(attach, (error) => {
              if (!disposed) {
                controller.notice(error instanceof Error ? error.message : String(error));
              }
            });
          } else {
            attach(result);
          }
          return {
            unmount() {
              disposed = true;
              runtime?.unmount?.();
            },
            keydown(event) {
              runtime?.keydown?.(event);
            },
            pause() {
              paused = true;
              runtime?.pause?.();
            },
            resume() {
              paused = false;
              runtime?.resume?.();
            },
          };
        },
      });
    },
  };
}

export function bindGameHost(
  target: object,
  controller: StudyDeskController,
  doc: Document,
  services?: Services,
) {
  const host = createHost(controller, doc, services);
  hosts.set(target, host);
  return () => {
    if (hosts.get(target) === host) {
      hosts.delete(target);
    }
  };
}

export function nativeGameHost(target: object) {
  return hosts.get(target);
}
