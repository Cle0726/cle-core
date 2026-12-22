// DOM search, CSS Custom Highlight API painting, and scrolling helpers for
// Metre's in-thread find bar (<metre-find-bar>).
//
// Searches across Shadow DOM boundaries inside <metre-timeline> (turn items,
// thinking blocks, tool cards, code blocks) without mutating message DOM.
// Adopts a single shared constructible CSSStyleSheet into each visited
// ShadowRoot so ::highlight(...) rules render identically in Chromium and
// WebKit, with literal day/night colors matching legacy laolao-metre-find.css.

export const METRE_FIND_HIGHLIGHT = "metre-find";
export const METRE_FIND_CURRENT_HIGHLIGHT = "metre-find-current";
export const MAX_FIND_MATCHES = 1000;
export const MAX_SELECTION_SEED_LENGTH = 200;

const SKIP_TAGS = new Set(["SCRIPT", "STYLE", "TEMPLATE", "SVG", "BUTTON"]);
const BLOCK_TAGS = new Set([
  "ARTICLE",
  "ASIDE",
  "BLOCKQUOTE",
  "BR",
  "DD",
  "DIV",
  "DL",
  "DT",
  "FOOTER",
  "H1",
  "H2",
  "H3",
  "H4",
  "H5",
  "H6",
  "HEADER",
  "LI",
  "MAIN",
  "METRE-TURN-ITEM",
  "NAV",
  "OL",
  "P",
  "PRE",
  "SECTION",
  "TABLE",
  "TBODY",
  "TD",
  "TH",
  "THEAD",
  "TR",
  "UL",
]);

const LIGHT_HIGHLIGHT_CSS = [
  `::highlight(${METRE_FIND_HIGHLIGHT}) { background-color: rgba(47, 75, 176, 0.24); }`,
  `::highlight(${METRE_FIND_CURRENT_HIGHLIGHT}) { background-color: #2f4bb0; color: #ffffff; }`,
].join("\n");

const DARK_HIGHLIGHT_CSS = [
  `::highlight(${METRE_FIND_HIGHLIGHT}) { background-color: rgba(147, 165, 238, 0.32); }`,
  `::highlight(${METRE_FIND_CURRENT_HIGHLIGHT}) { background-color: #93a5ee; color: #151514; }`,
].join("\n");

export interface ThreadFindCollection {
  readonly ranges: readonly Range[];
  readonly shadowRoots: readonly ShadowRoot[];
}

export interface FindCountDisplay {
  readonly label: string;
  readonly state: "hit" | "none" | "";
}

interface HighlightRegistryLike {
  set(name: string, highlight: unknown): unknown;
  delete(name: string): boolean;
}

type HighlightConstructorLike = new (...ranges: Range[]) => unknown;

interface HighlightGlobalLike {
  readonly CSS?: { readonly highlights?: HighlightRegistryLike };
  readonly Highlight?: HighlightConstructorLike;
  readonly CSSStyleSheet?: typeof CSSStyleSheet;
}

let sharedHighlightSheet: CSSStyleSheet | null = null;
let sharedHighlightTheme: "light" | "dark" | null = null;
const adoptedRoots = new WeakSet<Document | ShadowRoot>();

/** Preserves string length during case folding so Range character offsets never drift. */
function foldCasePreservingLength(value: string): string {
  // Greek final sigma and ordinary sigma are the same case-insensitive letter.
  const lowered = value.toLowerCase().replaceAll("ς", "σ");
  if (lowered.length === value.length) {
    return lowered;
  }
  // Keep only expanding characters literal (e.g. U+0130); don't turn off
  // case-insensitive search for the rest of the message. Slice the whole-string
  // mapping so contextual lowercase forms such as Greek final sigma survive.
  let stable = "";
  let offset = 0;
  for (const point of value) {
    const width = point.toLowerCase().length;
    stable += width === point.length ? lowered.slice(offset, offset + width) : point;
    offset += width;
  }
  return stable;
}

/**
 * Pure non-overlapping case-insensitive substring matcher returning `[start, end)`
 * offset pairs, capped at `maxMatches`. Returns empty for blank queries.
 */
export function findMatchPositions(
  text: string,
  query: string,
  maxMatches: number = MAX_FIND_MATCHES,
): ReadonlyArray<readonly [number, number]> {
  const needle = foldCasePreservingLength(query);
  if (needle.trim().length === 0 || maxMatches <= 0) {
    return [];
  }
  const haystack = foldCasePreservingLength(text);
  const out: Array<readonly [number, number]> = [];
  let at = haystack.indexOf(needle);
  while (at >= 0 && out.length < maxMatches) {
    out.push([at, at + needle.length]);
    at = haystack.indexOf(needle, at + needle.length);
  }
  return out;
}

/** Formats the find bar's status counter (`"1/5"`, `"1/1000+"`, `"无匹配"`, or `""`). */
export function formatFindCountLabel(
  total: number,
  currentIndex: number,
  query: string,
  maxMatches: number = MAX_FIND_MATCHES,
): FindCountDisplay {
  const hasMatches = total > 0 && currentIndex >= 0;
  const asked = query.trim().length > 0;
  if (hasMatches) {
    const suffix = total >= maxMatches ? "+" : "";
    return { label: `${currentIndex + 1}/${total}${suffix}`, state: "hit" };
  }
  if (asked) {
    return { label: "无匹配", state: "none" };
  }
  return { label: "", state: "" };
}

/** Reads a short single-line selection to seed the find query on initial open. */
export function readSelectedFindSeed(): string {
  if (typeof window === "undefined" || typeof window.getSelection !== "function") {
    return "";
  }
  const raw = String(window.getSelection()?.toString() ?? "").trim();
  if (raw.length === 0 || raw.length > MAX_SELECTION_SEED_LENGTH || /[\r\n]/.test(raw)) {
    return "";
  }
  return raw;
}

function shouldSkipElement(element: Element): boolean {
  const tag = element.tagName.toUpperCase();
  if (SKIP_TAGS.has(tag)) {
    return true;
  }
  if (element.hasAttribute("hidden") || element.getAttribute("aria-hidden") === "true") {
    return true;
  }
  if (element.classList.contains("kind") || element.classList.contains("empty")) {
    return true;
  }
  return false;
}

function isBlockBoundary(element: Element): boolean {
  // Metre renders each source line as a block span without a newline text node.
  return element.classList.contains("code-line") || BLOCK_TAGS.has(element.tagName.toUpperCase());
}

function mapOffsetToTextNode(
  nodes: readonly Text[],
  starts: readonly number[],
  pos: number,
  isEnd: boolean,
): readonly [Text, number] {
  let index = nodes.length - 1;
  while (index > 0) {
    const start = starts[index] ?? 0;
    if (isEnd ? start >= pos : start > pos) {
      index -= 1;
    } else {
      break;
    }
  }
  const node = nodes[index]!;
  const base = starts[index] ?? 0;
  return [node, pos - base];
}

/**
 * Collects DOM `Range` objects for every case-insensitive match of `query`
 * inside `scope`, traversing nested open ShadowRoots while keeping every Range
 * strictly inside a single tree root and block container.
 */
export function collectThreadRanges(
  scope: Element | ShadowRoot | null,
  query: string,
  maxMatches: number = MAX_FIND_MATCHES,
): ThreadFindCollection {
  if (!scope || query.trim().length === 0 || maxMatches <= 0) {
    return { ranges: [], shadowRoots: [] };
  }
  const ownerDoc = scope.ownerDocument ?? (typeof document !== "undefined" ? document : null);
  if (!ownerDoc) {
    return { ranges: [], shadowRoots: [] };
  }

  const ranges: Range[] = [];
  const shadowRoots: ShadowRoot[] = [];
  const seenRoots = new Set<ShadowRoot>();

  const flushRun = (run: Text[], activeShadowRoot: ShadowRoot | null): void => {
    if (run.length === 0 || ranges.length >= maxMatches) {
      run.length = 0;
      return;
    }
    const starts: number[] = [];
    let combined = "";
    for (const node of run) {
      starts.push(combined.length);
      combined += node.data;
    }
    const remaining = maxMatches - ranges.length;
    const hits = findMatchPositions(combined, query, remaining);
    for (const [startPos, endPos] of hits) {
      if (ranges.length >= maxMatches) {
        break;
      }
      const [startNode, startOffset] = mapOffsetToTextNode(run, starts, startPos, false);
      const [endNode, endOffset] = mapOffsetToTextNode(run, starts, endPos, true);
      const range = ownerDoc.createRange();
      range.setStart(startNode, startOffset);
      range.setEnd(endNode, endOffset);
      ranges.push(range);
      if (activeShadowRoot && !seenRoots.has(activeShadowRoot)) {
        seenRoots.add(activeShadowRoot);
        shadowRoots.push(activeShadowRoot);
      }
    }
    run.length = 0;
  };

  const walkChildren = (
    container: ParentNode,
    run: Text[],
    activeShadowRoot: ShadowRoot | null,
  ): void => {
    for (const child of Array.from(container.childNodes)) {
      if (ranges.length >= maxMatches) {
        return;
      }
      if (child.nodeType === 3) {
        const textNode = child as Text;
        if (textNode.data.length > 0) {
          run.push(textNode);
        }
        continue;
      }
      if (child.nodeType !== 1) {
        continue;
      }
      const el = child as Element;
      if (shouldSkipElement(el)) {
        flushRun(run, activeShadowRoot);
        continue;
      }
      if (el.shadowRoot) {
        flushRun(run, activeShadowRoot);
        const shadowRun: Text[] = [];
        walkChildren(el.shadowRoot, shadowRun, el.shadowRoot);
        flushRun(shadowRun, el.shadowRoot);
        continue;
      }
      if (isBlockBoundary(el)) {
        flushRun(run, activeShadowRoot);
        const blockRun: Text[] = [];
        walkChildren(el, blockRun, activeShadowRoot);
        flushRun(blockRun, activeShadowRoot);
        continue;
      }
      walkChildren(el, run, activeShadowRoot);
    }
  };

  if ("shadowRoot" in scope && scope.shadowRoot) {
    const rootRun: Text[] = [];
    walkChildren(scope.shadowRoot, rootRun, scope.shadowRoot);
    flushRun(rootRun, scope.shadowRoot);
  } else {
    const initialShadow = scope.nodeType === 11 ? (scope as ShadowRoot) : null;
    const rootRun: Text[] = [];
    walkChildren(scope, rootRun, initialShadow);
    flushRun(rootRun, initialShadow);
  }

  return { ranges, shadowRoots };
}

/** Picks the first match whose bottom edge sits below the container's top edge (or 0). */
export function findFirstVisibleMatchIndex(
  ranges: readonly Range[],
  scope: Element | null,
): number {
  if (ranges.length === 0) {
    return -1;
  }
  const containerTop = scope?.getBoundingClientRect?.().top ?? 0;
  const idx = ranges.findIndex((range) => {
    const bottom = range.getBoundingClientRect?.().bottom ?? 0;
    return bottom > containerTop;
  });
  return Math.max(idx, 0);
}

function getHighlightSupport(): {
  readonly registry: HighlightRegistryLike;
  readonly HighlightCtor: HighlightConstructorLike;
} | null {
  const g = globalThis as unknown as HighlightGlobalLike;
  if (g.CSS?.highlights && typeof g.Highlight === "function") {
    return { registry: g.CSS.highlights, HighlightCtor: g.Highlight };
  }
  return null;
}

function ensureHighlightStylesheet(
  theme: "light" | "dark",
  shadowRoots: readonly ShadowRoot[],
): void {
  const g = globalThis as unknown as HighlightGlobalLike;
  const SheetCtor = g.CSSStyleSheet;
  if (typeof SheetCtor !== "function") {
    return;
  }
  try {
    if (!sharedHighlightSheet) {
      sharedHighlightSheet = new SheetCtor();
    }
    if (sharedHighlightTheme !== theme) {
      sharedHighlightSheet.replaceSync(theme === "dark" ? DARK_HIGHLIGHT_CSS : LIGHT_HIGHLIGHT_CSS);
      sharedHighlightTheme = theme;
    }
    const targets: Array<Document | ShadowRoot> = [...shadowRoots];
    if (typeof document !== "undefined") {
      targets.push(document);
    }
    for (const target of targets) {
      if (adoptedRoots.has(target) || !Array.isArray(target.adoptedStyleSheets)) {
        continue;
      }
      target.adoptedStyleSheets = [...target.adoptedStyleSheets, sharedHighlightSheet];
      adoptedRoots.add(target);
    }
  } catch {
    // Environments without constructible stylesheets (e.g. jsdom) safely degrade.
  }
}

/** Paints all matches + the active match via CSS Custom Highlight API. */
export function applyThreadHighlights(
  ranges: readonly Range[],
  currentIndex: number,
  shadowRoots: readonly ShadowRoot[],
  theme: "light" | "dark",
): void {
  const support = getHighlightSupport();
  const activeRange = currentIndex >= 0 ? ranges[currentIndex] : undefined;
  if (support) {
    ensureHighlightStylesheet(theme, shadowRoots);
    const rest = ranges.filter((_range, index) => index !== currentIndex);
    if (rest.length > 0) {
      support.registry.set(METRE_FIND_HIGHLIGHT, new support.HighlightCtor(...rest));
    } else {
      support.registry.delete(METRE_FIND_HIGHLIGHT);
    }
    if (activeRange) {
      support.registry.set(METRE_FIND_CURRENT_HIGHLIGHT, new support.HighlightCtor(activeRange));
    } else {
      support.registry.delete(METRE_FIND_CURRENT_HIGHLIGHT);
    }
  }
}

/** Clears every highlight registered by Metre's in-thread find bar. */
export function clearThreadHighlights(): void {
  const support = getHighlightSupport();
  if (!support) {
    return;
  }
  support.registry.delete(METRE_FIND_HIGHLIGHT);
  support.registry.delete(METRE_FIND_CURRENT_HIGHLIGHT);
}

function findScrollParent(element: Element): Element | null {
  let current: Element | null = element;
  while (current) {
    if (
      current.clientHeight > 0 &&
      current.scrollHeight > current.clientHeight &&
      ["auto", "scroll"].includes(getComputedStyle(current).overflowY)
    ) {
      return current;
    }
    const root = current.getRootNode();
    current = current.parentElement ?? (root instanceof ShadowRoot ? root.host : null);
  }
  return null;
}

/** Reveal the actual hit, even when its paragraph spans several screens. */
export function revealMatchRange(range: Range | undefined): void {
  if (!range) {
    return;
  }
  const node = range.startContainer;
  const host = node.nodeType === 3 ? node.parentElement : (node as Element | null);
  const hit = range.getBoundingClientRect?.();
  if (host && hit && hit.height > 0) {
    const scroll = findScrollParent(host);
    if (scroll && scroll.scrollBy && host.getBoundingClientRect().height > scroll.clientHeight) {
      const center = scroll.getBoundingClientRect().top + scroll.clientTop + scroll.clientHeight / 2;
      scroll.scrollBy({ top: hit.top + hit.height / 2 - center });
      return;
    }
  }
  host?.scrollIntoView?.({ block: "center", inline: "nearest" });
}
