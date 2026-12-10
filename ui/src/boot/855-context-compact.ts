import { installContextCompactRenderer } from "../lib/composer-extensions/context-compact-bridge.ts";
import { createContextCompactDom } from "../lib/composer-extensions/context-compact.ts";

export function install(): void {
  installContextCompactRenderer((controller) => {
    const dom = createContextCompactDom({ controller });
    dom.mount();
    return dom.dispose;
  });
}
