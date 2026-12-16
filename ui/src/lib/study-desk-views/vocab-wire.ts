/**
 * N15 wiring: registers the native vocab view on the N10 study-desk host.
 * Pure module: no window.__* globals, no observers, no module-load side effects.
 */
import type {
  StudyDeskController,
  StudyDeskViewContext,
  StudyDeskViewSpec,
} from "../study-desk/index.ts";
import { formatRefToken } from "./handbook.ts";
import { mountVocabView, type VocabKitAdapter, type VocabViewContext } from "./vocab.ts";

export type VocabWireHost = Pick<
  StudyDeskController,
  "registerView" | "askBiqi" | "icon" | "sticker" | "pages" | "go" | "notice"
>;

export interface VocabWireOptions {
  /** Shows a resolved origin (desk-chat reveal). Without it the host notice shows the quote. */
  onRevealOrigin?: (origin: Record<string, unknown> | undefined) => void;
}

/** Same text as the legacy laolao-study-desk.js askRef; the marker lets desk-chat draw the ref card. */
export function vocabAskRefMessage(ref: string, label: string): string {
  return formatRefToken(`请帮我讲清楚「${label}」，先引导我回忆。`, ref);
}

type RefRequest = (
  method: string,
  params?: Record<string, unknown>,
  timeout?: number,
) => Promise<{ cards?: Array<{ origin?: Record<string, unknown> }> } | undefined>;

/** Legacy revealRef: resolve the ref, then reveal cards[0].origin. */
async function revealVocabRef(
  host: VocabWireHost,
  ctx: StudyDeskViewContext,
  options: VocabWireOptions,
  ref: string,
): Promise<void> {
  let origin: Record<string, unknown> | undefined;
  try {
    const result = await (ctx.request as unknown as RefRequest)("pinkie.learning.ref.resolve", {
      refs: [ref],
    });
    origin = result?.cards?.[0]?.origin;
  } catch (error) {
    host.notice(error instanceof Error ? error.message : String(error));
    return;
  }
  if (options.onRevealOrigin) {
    options.onRevealOrigin(origin);
    return;
  }
  const quote = typeof origin?.quote === "string" ? origin.quote.slice(0, 120) : "";
  host.notice(quote ? `出处是这句话：「${quote}」` : "这一条没有记下出处");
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
        void host.askBiqi(vocabAskRefMessage(ref, label));
      },
      revealRef: (ref) => {
        void revealVocabRef(host, ctx, options, ref);
      },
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
