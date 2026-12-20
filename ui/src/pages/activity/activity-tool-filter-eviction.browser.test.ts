/// <reference types="vite/client" />

import { ContextProvider } from "@lit/context";
import { expect, it } from "vitest";
import type { GatewayEventFrame } from "../../api/gateway.ts";
import { applicationContext, type ApplicationContext } from "../../app/context.ts";
import activityCss from "../../styles/activity.css?raw";
import baseCss from "../../styles/base.css?raw";
import componentsCss from "../../styles/components.css?raw";
import "./activity-page.ts";

const oldTool = "synthetic-old";
const currentTool = "synthetic-current";
const visibleTool = "synthetic-target";

function toolEvent(i: number, name: string, phase: "start" | "result") {
  return {
    type: "event",
    ts: i,
    event: "session.tool",
    payload: {
      stream: "tool",
      runId: `synthetic-run-${i}`,
      data: { toolCallId: `synthetic-event-${i}`, name, phase },
    },
  } satisfies GatewayEventFrame & { ts: number };
}

it.each([
  [390, "light"],
  [390, "dark"],
  [820, "light"],
  [820, "dark"],
] as const)("releases only an evicted tool filter at %dpx in %s mode", async (width, theme) => {
  const frame = document.createElement("iframe");
  frame.style.cssText = `display:block;width:${width}px;height:480px;border:0`;
  document.body.append(frame);

  try {
    const doc = frame.contentDocument!;
    doc.documentElement.dataset.themeMode = theme;
    const style = doc.createElement("style");
    style.textContent = [baseCss, componentsCss, activityCss].join("\n");
    doc.head.append(style);

    const host = doc.createElement("main");
    doc.body.append(host);
    let notify: ((event: GatewayEventFrame) => void) | undefined;
    const eventLog = [
      toolEvent(0, oldTool, "result"),
      ...Array.from({ length: 99 }, (_, i) => toolEvent(i + 1, currentTool, "start")),
    ].toReversed();
    const provider = new ContextProvider(host, { context: applicationContext });
    provider.setValue({
      gateway: {
        snapshot: { hello: null },
        eventLog,
        subscribe: () => () => {},
        subscribeEvents: (listener: (event: GatewayEventFrame) => void) => {
          notify = listener;
          return () => {
            notify = undefined;
          };
        },
      },
    } as unknown as ApplicationContext);
    const page = document.createElement("openclaw-activity-page");
    host.append(page);
    const visible = () =>
      [...page.querySelectorAll(".activity-entry__tool")].map((entry) => entry.textContent?.trim());
    await expect.poll(() => visible().length).toBe(100);
    const select = page.querySelector<HTMLSelectElement>(".activity-field select")!;
    const search = page.querySelector<HTMLInputElement>('input[type="search"]')!;
    const running = page.querySelector<HTMLInputElement>(".activity-status-filter--running input")!;
    expect([...select.options].some((option) => option.value === oldTool)).toBe(true);

    select.value = oldTool;
    select.dispatchEvent(new Event("change", { bubbles: true }));
    await expect.poll(visible).toEqual([oldTool]);
    notify!(toolEvent(0, oldTool, "result"));
    await expect.poll(visible).toEqual([oldTool]);
    expect(select.value).toBe(oldTool);

    running.click();
    search.value = visibleTool;
    search.dispatchEvent(new Event("input", { bubbles: true }));
    await expect.poll(visible).toEqual([]);
    expect(select.value).toBe(oldTool);
    select.focus();
    expect(doc.activeElement).toBe(select);

    notify!(toolEvent(100, visibleTool, "result"));
    await expect
      .poll(() => [...select.options].some((option) => option.value === oldTool))
      .toBe(false);
    expect(visible()).toEqual([visibleTool]);
    expect(select.value).toBe("");
    expect(doc.activeElement).toBe(select);
    expect(search.value).toBe(visibleTool);
    expect(running.checked).toBe(false);

    search.value = "";
    search.dispatchEvent(new Event("input", { bubbles: true }));
    await expect.poll(visible).toEqual([visibleTool]);
  } finally {
    frame.remove();
  }
});
