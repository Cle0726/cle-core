import { expect, it, vi } from "vitest";
import { mountSettingsUserCards } from "./settings-user-cards.ts";

it("keeps unchanged About version and kernel credit text nodes intact on gateway-ready", async () => {
  const root = document.createElement("div");
  const config = { current: { serverVersion: "2027.1.7" as string | null } };
  const gateway = { snapshot: { hello: { server: { version: "2027.1.6" } } } };
  const shell = Object.assign(document.createElement("openclaw-app-shell"), {
    context: { config, gateway },
  });
  document.body.append(root, shell);
  const dispose = mountSettingsUserCards(
    root,
    vi.fn(async () => ({})),
  );
  const observer = new MutationObserver(() => {});
  try {
    window.dispatchEvent(new Event("load"));
    await vi.waitFor(() => expect(root.textContent).toContain("C.le. 内核 2027.1.7"));
    const version = [...root.querySelectorAll(".pinkie-user-settings__value")].find(
      (node) => node.textContent === "2027.1.7",
    )!;
    const credit = [...root.querySelectorAll(".pinkie-user-settings__soft-note")].find(
      (node) => node.textContent === "C.le. 内核 2027.1.7",
    )!;
    const nodes = [version, credit];
    const originalTextNodes = nodes.map((node) => node.firstChild);
    expect(originalTextNodes.every((node) => node instanceof Text)).toBe(true);
    for (const node of nodes) {
      observer.observe(node, {
        attributes: true,
        childList: true,
        characterData: true,
        subtree: true,
      });
    }

    const ready = () => window.dispatchEvent(new Event("pinkie:sidebar-gateway-ready"));
    ready();
    ready();
    expect(observer.takeRecords()).toHaveLength(0);
    expect(version.firstChild).toBe(originalTextNodes[0]);
    expect(credit.firstChild).toBe(originalTextNodes[1]);

    config.current.serverVersion = null;
    ready();
    expect(version.textContent).toBe("2027.1.6");
    expect(credit.textContent).toBe("C.le. 内核 2027.1.6");
    expect(observer.takeRecords().length).toBeGreaterThan(0);
    const updatedTextNodes = nodes.map((node) => node.firstChild);
    ready();
    expect(observer.takeRecords()).toHaveLength(0);
    expect(version.firstChild).toBe(updatedTextNodes[0]);
    expect(credit.firstChild).toBe(updatedTextNodes[1]);
  } finally {
    observer.disconnect();
    dispose();
    root.remove();
    shell.remove();
  }
});
