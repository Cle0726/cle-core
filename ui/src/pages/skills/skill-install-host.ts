import { watchTree } from "../../lib/dom-watch/dom-watch.ts";
import { SkillInstallCard } from "./skill-install-card.ts";
import { localizeSkillStatusTab } from "./view.ts";

const installer = Object.freeze({ mount: SkillInstallCard.mount });
const tabSelector = ".agent-tabs button";
const catalogLabel = "ClawHub";
const hostLabelSelector = `${tabSelector}, [aria-label="${catalogLabel}"]`;

function localizeHostLabels(element: Element): void {
  if (element.matches(tabSelector)) {
    localizeSkillStatusTab(element);
  }
  // Match the registry name only; don't rewrite user-provided skill names.
  if (element.getAttribute("aria-label") === catalogLabel) {
    element.setAttribute("aria-label", "技能库");
  }
}

export function connectSkillInstallHost(page: HTMLElement): (() => void) | undefined {
  // Bare Core renders in its configured locale. A Product script loaded first
  // already owns both the mount API and its own late-label reconciliation.
  if (!page.ownerDocument.documentElement.hasAttribute("data-laolao-mode")) {
    return;
  }
  const host = window as Window & { Pinkie?: { skillInstall?: unknown } };
  const ns = (host.Pinkie ??= {});
  if (typeof ns !== "object" || (ns.skillInstall && ns.skillInstall !== installer)) {
    return;
  }
  if (ns.skillInstall !== installer && !Reflect.set(ns, "skillInstall", installer)) {
    return;
  }

  // Lit localizes its own template. Only reconcile host-provided nodes, which
  // can arrive after the component's updated() hook, without polling the app.
  const sync = (node: Node) => {
    const element = node.nodeType === Node.ELEMENT_NODE ? (node as Element) : node.parentElement;
    if (!element) {
      return;
    }
    localizeHostLabels(element);
    if (node.nodeType === Node.ELEMENT_NODE) {
      element.querySelectorAll(hostLabelSelector).forEach(localizeHostLabels);
    }
  };
  const watcher = watchTree(
    page,
    (records) => {
      for (const record of records) {
        if (record.type === "attributes") {
          localizeHostLabels(record.target as Element);
        } else if (record.type === "characterData") {
          sync(record.target);
        } else {
          record.addedNodes.forEach(sync);
        }
      }
    },
    { childList: true, characterData: true, attributeFilter: ["aria-label"] },
  );
  sync(page);
  return () => watcher.disconnect();
}
