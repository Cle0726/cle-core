/**
 * Which of Pinkie's old injected stylesheets are linked right now, as
 * `html[data-legacy-css~="classic-shell"]`.
 *
 * Native rules stand down while the old sheet is present. They used to ask with
 * `:root:not(:has(> head > link[href*="…"]))` in some 170 rules, and the browser
 * re-checked every one of them for each token of a streaming reply, so long
 * replies dropped to a few frames per second.
 */
const ATTR = "data-legacy-css";
const NAMES = ["classic-shell", "cle-stage", "metre-contrast", "tool-stream"] as const;

function linked(doc: Document, name: (typeof NAMES)[number]): boolean {
  // tool-stream also stands down for a link that is switched off or parked.
  const off = name === "tool-stream" ? ":not([disabled]):not([data-pinkie-parked])" : "";
  return (
    doc.head.querySelector(`link[rel~="stylesheet"][href*="laolao-${name}.css"]${off}`) !== null
  );
}

export function syncLegacyCssFlags(doc: Document = document): void {
  const value = NAMES.filter((name) => linked(doc, name)).join(" ");
  const root = doc.documentElement;
  if (!value) {
    root.removeAttribute(ATTR);
  } else if (root.getAttribute(ATTR) !== value) {
    root.setAttribute(ATTR, value);
  }
}

/** Sets the flags now and keeps them right as links come and go. */
export function installLegacyCssFlags(doc: Document = document): () => void {
  syncLegacyCssFlags(doc);
  const observer = new MutationObserver(() => syncLegacyCssFlags(doc));
  observer.observe(doc.head, {
    childList: true,
    subtree: true,
    attributes: true,
    attributeFilter: ["href", "rel", "disabled", "data-pinkie-parked"],
  });
  return () => observer.disconnect();
}
