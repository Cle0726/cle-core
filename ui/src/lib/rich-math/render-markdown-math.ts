import type katexDefault from "katex";
import { isDisplayMath, katexOptions } from "./rich-math.ts";

type Katex = typeof katexDefault;

const PENDING_MATH_SELECTOR = ".pk-math:not([data-pk-done]):not(.is-error)";

let katexApi: Katex | null = null;
let loadPromise: Promise<Katex> | null = null;

/** Singleton cached promise: the heavy KaTeX bundle (JS + mhchem + fonts/CSS) is
 * fetched at most once, only once a `.pk-math` placeholder is actually found. */
export function loadKatex(): Promise<Katex> {
  if (katexApi) {
    return Promise.resolve(katexApi);
  }
  if (!loadPromise) {
    loadPromise = Promise.all([import("katex"), import("katex/dist/katex.min.css")])
      .then(async ([mod]) => {
        // Match the Product loader: chemistry notation is optional, ordinary
        // formulas remain readable when that extra chunk is unavailable.
        await import("katex/contrib/mhchem").catch(() => undefined);
        const resolved =
          (mod as unknown as { default?: Katex }).default ?? (mod as unknown as Katex);
        katexApi = resolved;
        return resolved;
      })
      .catch((error: unknown) => {
        // An asset failure must not permanently poison all later formulas.
        loadPromise = null;
        throw error;
      });
  }
  return loadPromise;
}

function typesetNode(katex: Katex, node: HTMLElement): void {
  const tex = node.getAttribute("data-pk-tex") ?? node.textContent ?? "";
  const display = isDisplayMath(Array.from(node.classList));
  try {
    katex.render(tex, node, {
      ...katexOptions(display),
      throwOnError: true,
      maxSize: 100,
    });
  } catch {
    // KaTeX may clear the host before detecting an error. Restore the exact input.
    node.textContent = tex;
    node.classList.add("is-error");
  }
  node.setAttribute("data-pk-tex", tex);
  // Packaged Super Pinkie still runs its legacy renderer. It skips these nodes.
  node.setAttribute("data-pk-done", "");
}

/**
 * Only called on markdown-it formula placeholders after Markdown sanitization.
 *
 * Cheap, synchronous scan for pending `.pk-math` nodes in `root`:
 * - Zero matches: returns immediately. KaTeX is never imported.
 * - KaTeX already warm (loaded once, anywhere): typesets every match
 *   synchronously in place, exactly like a static import would.
 * - Otherwise: kicks off the on-demand dynamic import (singleton cached
 *   promise, so concurrent callers never trigger a duplicate fetch) and
 *   returns without waiting. Once the import resolves, it re-scans the
 *   *live* `document` for any `.pk-math` nodes still pending — by then
 *   `root` (often a detached DOM fragment) has already been serialized
 *   into an HTML string and reinserted as different DOM nodes, so the
 *   live document is the only reliable place left to typeset them.
 */
export function renderMarkdownMath(root: ParentNode): void {
  const pending = root.querySelectorAll<HTMLElement>(PENDING_MATH_SELECTOR);
  if (pending.length === 0) {
    return;
  }
  if (katexApi) {
    for (const node of pending) {
      typesetNode(katexApi, node);
    }
    return;
  }
  void loadKatex()
    .then((katex) => {
      const stillPending = document.querySelectorAll<HTMLElement>(PENDING_MATH_SELECTOR);
      for (const node of stillPending) {
        typesetNode(katex, node);
      }
    })
    .catch(() => {
      // Keep the original placeholder text and pending marker readable; the
      // next Markdown render can retry rather than caching a broken result.
    });
}

/**
 * True when `root` still has at least one `.pk-math` placeholder that
 * `renderMarkdownMath` has not (yet) typeset synchronously — i.e. KaTeX was
 * cold and the on-demand import is still in flight. Callers that cache
 * rendered HTML must check this *after* calling `renderMarkdownMath`: caching
 * while this is true would persist the raw, un-typeset placeholder forever
 * (see cle-core markdownCache katex-cache-fix).
 */
export function hasPendingMath(root: ParentNode): boolean {
  return root.querySelectorAll<HTMLElement>(PENDING_MATH_SELECTOR).length > 0;
}
