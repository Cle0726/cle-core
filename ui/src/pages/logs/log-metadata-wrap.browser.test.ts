/// <reference types="vite/client" />

import { ContextProvider } from "@lit/context";
import { expect, it } from "vitest";
import { applicationContext, type ApplicationContext } from "../../app/context.ts";
import baseCss from "../../styles/base.css?raw";
import componentsCss from "../../styles/components.css?raw";
import settingsCss from "../../styles/config-quick.css?raw";
import layoutCss from "../../styles/layout.css?raw";
import mobileCss from "../../styles/layout.mobile.css?raw";
import "./logs-page.ts";

const longFile = `/synthetic/${"a".repeat(184)}.log`;
const longSubsystem = `plugin.${"x".repeat(86)}`;
const message = "Synthetic first event";

async function withLogs(
  width: number,
  theme: "light" | "dark",
  file: string,
  subsystem: string,
  check: (card: HTMLElement) => void,
) {
  const frame = document.createElement("iframe");
  frame.style.cssText = `display:block;width:${width}px;height:420px;border:0`;
  document.body.append(frame);
  try {
    const doc = frame.contentDocument!;
    doc.documentElement.dataset.themeMode = theme;
    const css = doc.createElement("style");
    css.textContent = [baseCss, layoutCss, componentsCss, settingsCss, mobileCss].join("\n");
    doc.head.append(css);

    const content = doc.createElement("main");
    content.className = "content";
    const requests: string[] = [];
    const provider = new ContextProvider(content, { context: applicationContext });
    provider.setValue({
      basePath: "",
      gateway: {
        snapshot: {
          connected: true,
          client: {
            request: async (method: string) => {
              requests.push(method);
              if (method !== "logs.tail") {
                throw new Error("Only synthetic log reads are expected");
              }
              return {
                file,
                cursor: 1,
                lines: [
                  JSON.stringify({
                    0: subsystem,
                    1: message,
                    time: "2026-06-14T12:00:00Z",
                    _meta: { logLevelName: "info" },
                  }),
                ],
              };
            },
          },
        },
        subscribe: () => () => {},
      },
      navigate: () => {},
    } as unknown as ApplicationContext);

    // Create via the registered custom element, then mount through the usual
    // settings content container. The injected client has no transport.
    const page = document.createElement("openclaw-logs-page");
    doc.body.append(content);
    content.append(page);

    await expect.poll(() => page.querySelector(".log-message")?.textContent).toBe(message);
    check(page.querySelector<HTMLElement>(".logs-card")!);
    expect(new Set(requests)).toEqual(new Set(["logs.tail"]));
  } finally {
    frame.remove();
  }
}

function textBounds(node: HTMLElement) {
  const range = node.ownerDocument.createRange();
  range.selectNodeContents(node);
  return range.getBoundingClientRect();
}

it.each([
  [320, "light"],
  [390, "dark"],
  [820, "light"],
] as const)("keeps a long log file inside the %dpx %s Logs card", async (width, theme) => {
  await withLogs(width, theme, longFile, "plugin.sample", (card) => {
    const label = card.querySelector<HTMLElement>(":scope > .muted")!;
    expect(label.textContent).toContain(longFile);
    expect(textBounds(label).right).toBeLessThanOrEqual(label.getBoundingClientRect().right + 1);
    expect(card.querySelector(".log-message")?.textContent).toBe(message);
  });
});

it.each([
  [820, "dark"],
  [1280, "light"],
] as const)("wraps a long subsystem inside its own %dpx %s Logs column", async (width, theme) => {
  await withLogs(width, theme, "/synthetic/sample.log", longSubsystem, (card) => {
    const subsystem = card.querySelector<HTMLElement>(".log-subsystem")!;
    expect(subsystem.textContent).toBe(longSubsystem);
    expect(textBounds(subsystem).right).toBeLessThanOrEqual(
      subsystem.getBoundingClientRect().right + 1,
    );
    expect(card.querySelector(".log-message")?.textContent).toBe(message);
  });
});

it("keeps ordinary log metadata on one line when there is room", async () => {
  await withLogs(1280, "light", "/synthetic/sample.log", "plugin.sample", (card) => {
    for (const selector of [":scope > .muted", ".log-subsystem"]) {
      const node = card.querySelector<HTMLElement>(selector)!;
      const range = node.ownerDocument.createRange();
      range.selectNodeContents(node);
      expect(range.getClientRects()).toHaveLength(1);
    }
  });
});
