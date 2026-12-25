import { watchTree } from "../../lib/dom-watch/dom-watch.ts";
import { SkillInstallCard } from "./skill-install-card.ts";
import { localizeSkillStatusTab } from "./view.ts";

const installer = Object.freeze({ mount: SkillInstallCard.mount });
const tabSelector = ".agent-tabs button";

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
    if (element.matches(tabSelector)) {
      localizeSkillStatusTab(element);
    } else if (node.nodeType === Node.ELEMENT_NODE) {
      element.querySelectorAll(tabSelector).forEach(localizeSkillStatusTab);
    }
  };
  const watcher = watchTree(
    page,
    (records) => {
      for (const record of records) {
        if (record.type === "characterData") {
          sync(record.target);
        } else {
          record.addedNodes.forEach(sync);
        }
      }
    },
    { childList: true, characterData: true },
  );
  sync(page);
  return () => watcher.disconnect();
}
