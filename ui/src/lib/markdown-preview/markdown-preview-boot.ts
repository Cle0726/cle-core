/**
 * K6 markdown-preview boot: wires `markdown-preview.ts` (ported from
 * super-pinkie `ui/injections/laolao-markdown-preview.js`) to the page.
 *
 * Publishes `window.__pinkieMarkdownPreview = { render }` and, when standalone
 * preview elements (`#pinkie-markdown-source` and `#pinkie-markdown-document`)
 * are present, renders the preview document cleanly with optional KaTeX math.
 *
 * Coexistence: defers until DOMContentLoaded (or window load fallback; "complete"
 * decides immediately) so any legacy `<script defer>` injection runs first.
 * When `window.__pinkieMarkdownPreview` is already owned, stays 100% inert.
 */
import {
  createMarkdownPreview,
  renderMarkdownPreviewDocument,
  type MarkdownPreview,
  type PreviewMathRenderer,
} from "./markdown-preview.ts";

export type MarkdownPreviewTarget = Record<string, unknown> & {
  document?: Document;
  addEventListener?: (
    type: string,
    listener: () => void,
    options?: AddEventListenerOptions,
  ) => void;
};

/** Installs now. Returns null without a DOM or when `__pinkieMarkdownPreview` is already owned. */
export function startMarkdownPreview(
  target: MarkdownPreviewTarget = globalThis as unknown as MarkdownPreviewTarget,
): MarkdownPreview | null {
  const doc = target.document;
  if (!doc?.documentElement) {
    return null;
  }
  if (Reflect.get(target, "__pinkieMarkdownPreview")) {
    return null;
  }
  const enhanced = Reflect.get(target, "__pinkieMarkdownEnhanced") === true;
  const rawToken = Reflect.get(target, "__pinkieMarkdownAssetToken");
  const assetToken = typeof rawToken === "string" ? rawToken : undefined;
  const preview = createMarkdownPreview({
    enhanced,
    assetToken,
    window: target as unknown as Window & typeof globalThis,
  });
  Reflect.set(target, "__pinkieMarkdownPreview", { render: preview.render });

  const source = doc.getElementById("pinkie-markdown-source");
  const container = doc.getElementById("pinkie-markdown-document");
  if (source && container) {
    const katex = Reflect.get(target, "katex") as PreviewMathRenderer | undefined;
    renderMarkdownPreviewDocument(source, container, preview, katex ?? null);
  }
  return preview;
}

/** Boot entry: defers until DOMContentLoaded/load unless `readyState === "complete"`. */
export function installMarkdownPreview(
  target: MarkdownPreviewTarget = globalThis as unknown as MarkdownPreviewTarget,
): void {
  const doc = target.document;
  if (!doc) {
    return;
  }
  if (doc.readyState === "complete") {
    startMarkdownPreview(target);
    return;
  }
  const start = () => {
    startMarkdownPreview(target);
  };
  doc.addEventListener("DOMContentLoaded", start, { once: true });
  target.addEventListener?.("load", start, { once: true });
}
