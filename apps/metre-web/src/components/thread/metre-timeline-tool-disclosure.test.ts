/* @vitest-environment jsdom */
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { ThreadTurnItem } from "../../state/thread-store.js";
import type { MetreToolCard } from "../tool-cards/metre-tool-card.js";
import { MetreTimeline } from "./metre-timeline.js";
import type { MetreTurnItem } from "./metre-turn-item.js";

const fetchMock = vi.fn();
const webSocketMock = vi.fn();
const writeText = vi.fn();
let originalClipboard: PropertyDescriptor | undefined;

beforeEach(() => {
  fetchMock.mockClear();
  webSocketMock.mockClear();
  writeText.mockClear();
  originalClipboard = Object.getOwnPropertyDescriptor(navigator, "clipboard");
  Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText } });
  vi.stubGlobal("fetch", fetchMock);
  vi.stubGlobal("WebSocket", webSocketMock);
});

afterEach(() => {
  document.body.replaceChildren();
  if (originalClipboard) {
    Object.defineProperty(navigator, "clipboard", originalClipboard);
  } else {
    Reflect.deleteProperty(navigator, "clipboard");
  }
  vi.unstubAllGlobals();
  expect(fetchMock).not.toHaveBeenCalled();
  expect(webSocketMock).not.toHaveBeenCalled();
  expect(writeText).not.toHaveBeenCalled();
});

const session = "synthetic-history";

function toolEvent(id: string, toolName: string, stdout: string): ThreadTurnItem {
  const sequence = 11;
  const kind = "tool_call";
  return {
    type: "event",
    id,
    threadId: session,
    sequence,
    kind,
    envelope: {
      id,
      threadId: session,
      sequence,
      kind,
      payload: { toolName, status: "completed", stdout },
    },
  };
}

async function readDisclosure(timeline: MetreTimeline) {
  await timeline.updateComplete;
  const row = timeline.shadowRoot!.querySelector<MetreTurnItem>("metre-turn-item")!;
  await row.updateComplete;
  const card = row.shadowRoot!.querySelector<MetreToolCard>("metre-tool-card")!;
  await card.updateComplete;
  const header = card.shadowRoot!.querySelector<HTMLButtonElement>(".header")!;
  const body = card.shadowRoot!.querySelector(".body");
  return {
    card,
    header,
    title: header.querySelector(".title")!.textContent!.trim(),
    expanded: header.getAttribute("aria-expanded"),
    hasBody: body !== null,
    output: body?.querySelector("pre")?.textContent?.trim() ?? null,
  };
}

function mountTimeline(item: ThreadTurnItem): MetreTimeline {
  const timeline = new MetreTimeline();
  timeline.pinStorage = null;
  timeline.sessionKey = session;
  timeline.items = [item];
  document.body.append(timeline);
  return timeline;
}

it("starts a fresh tool record collapsed and toggles only its own output", async () => {
  const timeline = mountTimeline(toolEvent("record-b", "tool-b", "body-b"));
  const initial = await readDisclosure(timeline);
  expect(initial).toMatchObject({ title: "tool-b", expanded: "false", hasBody: false });

  initial.header.click();
  const opened = await readDisclosure(timeline);
  expect(opened).toMatchObject({ expanded: "true", output: "body-b" });

  opened.header.click();
  expect(await readDisclosure(timeline)).toMatchObject({ expanded: "false", hasBody: false });
});

it("keeps an open tool record expanded when that event ID receives updated output", async () => {
  const timeline = mountTimeline(toolEvent("record-a", "tool-a", "body-a1"));
  (await readDisclosure(timeline)).header.click();
  const opened = await readDisclosure(timeline);
  expect(opened).toMatchObject({ expanded: "true", output: "body-a1" });

  timeline.items = [toolEvent("record-a", "tool-a", "body-a2")];

  const updated = await readDisclosure(timeline);
  expect(updated.card).toBe(opened.card);
  expect(updated).toMatchObject({ expanded: "true", output: "body-a2" });
});

it("does not transfer open state to a different tool event in the same position and session", async () => {
  const timeline = mountTimeline(toolEvent("record-a", "tool-a", "body-a"));
  (await readDisclosure(timeline)).header.click();
  expect(await readDisclosure(timeline)).toMatchObject({ expanded: "true", output: "body-a" });

  timeline.items = [toolEvent("record-b", "tool-b", "body-b")];

  const replacement = await readDisclosure(timeline);
  expect(replacement.card.id).toBe("record-b");
  expect(replacement).toMatchObject({
    title: "tool-b",
    expanded: "false",
    hasBody: false,
    output: null,
  });

  replacement.header.click();
  expect(await readDisclosure(timeline)).toMatchObject({ expanded: "true", output: "body-b" });
});
