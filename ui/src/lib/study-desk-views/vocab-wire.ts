/**
 * N15 wiring: registers the native vocab view on the N10 study-desk host.
 * Pure module: no window.__* globals, no observers, no module-load side effects.
 */
import type {
  StudyDeskController,
  StudyDeskViewContext,
  StudyDeskViewSpec,
} from "../study-desk/index.ts";
import { mountVocabView, type VocabKitAdapter, type VocabViewContext } from "./vocab.ts";

export type VocabWireHost = Pick<
  StudyDeskController,
  "registerView" | "askBiqi" | "icon" | "sticker" | "pages" | "go"
>;

export interface VocabWireOptions {
  onRevealOrigin?: (ref: string) => void;
}

function fallbackIcon(name: string): HTMLElement {
  const span = document.createElement("span");
  span.dataset.icon = name;
  return span;
}

export function buildVocabViewContext(
  host: VocabWireHost,
  ctx: StudyDeskViewContext,
  options: VocabWireOptions = {},
): VocabViewContext {
  const kit = ctx.deskKit;
  const localState = (ctx.local?.() ?? ctx.pane?.state ?? {}) as Record<string, unknown>;
  return {
    desk: {
      icon: (name, opts) => (ctx.icon?.(name, opts) as HTMLElement | null) ?? fallbackIcon(name),
      sticker: ctx.sticker,
      local: () => localState,
      isFocused: () => {
        const state = ctx.pane?.state;
        return host.pages().some((p) => p.state === state && p.focused);
      },
      askRef: (ref, label) => {
        void host.askBiqi(`关于生词「${label}」(${ref})：`);
      },
      revealRef: (ref) => options.onRevealOrigin?.(ref),
    },
    pane: ctx.pane,
    motion: ctx.motion,
    kit: kit
      ? ({
          star: (kind) => kit.star(kind) as unknown as HTMLElement,
          stars: (kinds, opts) => kit.stars(kinds, opts),
        } satisfies VocabKitAdapter)
      : undefined,
    request: (method, params, timeout) =>
      (ctx.request as (m: string, p?: Record<string, unknown>, t?: number) => Promise<never>)(
        method,
        params,
        timeout,
      ),
    go: (view, params) => ctx.go(view, params),
    startDrill: (opts) =>
      ctx.go("drill", {
        source: opts.source,
        scope: opts.scope,
        size: opts.size,
        returnTo: opts.returnTo,
      }),
  };
}

export function registerVocabView(host: VocabWireHost, options: VocabWireOptions = {}): () => void {
  const spec: StudyDeskViewSpec & { keydown?: (e: KeyboardEvent) => void } = {
    title: "生词本",
    mount: (root, ctx) => {
      const handle = mountVocabView(root, buildVocabViewContext(host, ctx, options));
      return {
        unmount: handle.unmount,
        pause: handle.pause,
        resume: handle.resume,
        keydown: handle.keydown,
      } as ReturnType<StudyDeskViewSpec["mount"]>;
    },
  };
  return host.registerView("vocab", spec);
}
