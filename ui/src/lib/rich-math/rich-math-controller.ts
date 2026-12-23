/**
 * K6-19d rich-math runtime controller.
 *
 * Owns the load-once / theme-switch / validate-before-render state machine
 * for mermaid and KaTeX, injected with a renderer by the host. No DOM access,
 * no CSS, no window globals, no MutationObserver. The host owns all element
 * work; this controller only decides when to render and what configuration
 * to pass, and reports errors as Chinese status strings.
 */

import { isDisplayMath, katexOptions, mermaidInitOptions, type RichTheme } from "./rich-math.ts";

export type MermaidRenderer = {
  initialize: (options: Record<string, unknown>) => void;
  parse: (source: string) => Promise<unknown>;
  render: (id: string, source: string) => Promise<{ svg: string }>;
};

export type KatexRenderer = {
  render: (tex: string, node: unknown, options: Record<string, unknown>) => void;
};

export type RichMathSnapshot = {
  theme: RichTheme | null;
  mermaidSeq: number;
  busy: boolean;
  error: string;
};

export type RichMathControllerOptions = {
  loadMermaid: () => Promise<MermaidRenderer>;
  loadKatex: () => Promise<KatexRenderer>;
  onMermaidSvg?: (svg: string, id: string) => void;
  onMathRendered?: (node: unknown) => void;
  onChange?: (snapshot: RichMathSnapshot) => void;
};

export type RichMathControllerApi = {
  setTheme: (theme: RichTheme) => void;
  renderMermaid: (source: string) => Promise<void>;
  renderMath: (
    nodes: readonly {
      getAttribute: (name: string) => string | null;
      classList: Iterable<string>;
      textContent?: string | null;
    }[],
  ) => Promise<void>;
  getSnapshot: () => RichMathSnapshot;
  dispose: () => void;
};

export function createRichMathController(
  options: RichMathControllerOptions,
): RichMathControllerApi {
  let snapshot: RichMathSnapshot = { theme: null, mermaidSeq: 0, busy: false, error: "" };
  let disposed = false;
  let mermaid: MermaidRenderer | null = null;
  let katex: KatexRenderer | null = null;
  let initializedTheme: RichTheme | null = null;
  let renderSequence = 0;
  const effectiveTheme = (): RichTheme => snapshot.theme ?? "day";

  const emit = (): void => {
    if (!disposed) {
      options.onChange?.({ ...snapshot });
    }
  };

  const patch = (next: Partial<RichMathSnapshot>): void => {
    snapshot = { ...snapshot, ...next };
    emit();
  };

  return {
    setTheme: (theme) => {
      if (snapshot.theme !== theme) {
        patch({ theme });
      }
    },

    async renderMermaid(source) {
      if (disposed || snapshot.busy) {
        return;
      }
      patch({ busy: true, error: "" });
      try {
        const mermaidModule = mermaid ?? (await options.loadMermaid());
        mermaid = mermaidModule;
        // A theme change can arrive while Mermaid awaits parse/render. Retry
        // the same source under the latest theme, never publish stale SVG.
        for (;;) {
          if (disposed) {
            return;
          }
          const currentTheme = effectiveTheme();
          if (initializedTheme !== currentTheme) {
            mermaidModule.initialize(mermaidInitOptions(currentTheme));
            initializedTheme = currentTheme;
          }
          // Validate first: a bad diagram must not leave a broken SVG behind.
          await mermaidModule.parse(source);
          if (disposed) {
            return;
          }
          if (effectiveTheme() !== currentTheme) {
            continue;
          }
          const sequence = ++renderSequence;
          const id = `pk-mermaid-${sequence}`;
          const { svg } = await mermaidModule.render(id, source);
          if (disposed) {
            return;
          }
          if (effectiveTheme() !== currentTheme) {
            continue;
          }
          patch({ mermaidSeq: sequence });
          options.onMermaidSvg?.(svg, id);
          break;
        }
      } catch (error) {
        patch({ error: error instanceof Error ? error.message : "流程图渲染失败" });
      } finally {
        if (!disposed) {
          patch({ busy: false });
        }
      }
    },

    async renderMath(nodes) {
      if (disposed || snapshot.busy) {
        return;
      }
      patch({ busy: true, error: "" });
      try {
        const katexModule = katex ?? (await options.loadKatex());
        katex = katexModule;
        for (const node of nodes) {
          if (disposed) {
            return;
          }
          if (node.getAttribute("data-pk-done") !== null) {
            continue;
          }
          const tex = node.getAttribute("data-pk-tex") ?? node.textContent ?? "";
          const displayMode = isDisplayMath(Array.from(node.classList));
          try {
            katexModule.render(tex, node, katexOptions(displayMode));
            options.onMathRendered?.(node);
          } catch {
            // One bad formula must not block the others (injection: is-error).
          }
        }
      } catch (error) {
        patch({ error: error instanceof Error ? error.message : "公式渲染失败" });
      } finally {
        if (!disposed) {
          patch({ busy: false });
        }
      }
    },

    getSnapshot: () => snapshot,

    dispose: () => {
      disposed = true;
    },
  };
}
