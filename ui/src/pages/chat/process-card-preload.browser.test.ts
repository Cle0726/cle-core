import { afterEach, expect, it, vi } from "vitest";
import {
  createProcessCardController,
  type ProcessCardController,
} from "./process-card-controller.ts";

const urls = [
  "/laolao-pinkie-status-thinking.png",
  "/laolao-pinkie-status-working.png",
  "/laolao-pinkie-status-writing.png",
  "/laolao-pinkie-status-asking.png",
  "/laolao-pinkie-status-done.png",
  "/laolao-pinkie-status-oops.png",
];
const controllers: ProcessCardController[] = [];
const frames: HTMLIFrameElement[] = [];
const scope = globalThis as unknown as Record<string, unknown>;

afterEach(() => {
  controllers.splice(0).forEach((controller) => controller.dispose());
  frames.splice(0).forEach((frame) => frame.remove());
  delete scope["__laolaoProcessCard"];
  delete scope["__pinkieProcessKeep"];
  vi.restoreAllMocks();
});

function browserImageWindow() {
  // Each actual browser frame has its own document and image resource timeline.
  // Observe src assignments but delegate to the real HTMLImageElement setter.
  const frame = document.createElement("iframe");
  document.body.append(frame);
  frames.push(frame);
  const win = frame.contentWindow as Window & typeof globalThis;
  const original = Object.getOwnPropertyDescriptor(win.HTMLImageElement.prototype, "src")!;
  const requested: string[] = [];
  Object.defineProperty(win.HTMLImageElement.prototype, "src", {
    ...original,
    set(this: HTMLImageElement, value: string) {
      requested.push(value);
      original.set!.call(this, value);
    },
  });
  const legacyBoot = () => {
    // Same first-owner guard and Image warming sequence as the Product
    // injection (legacy bundle is loaded separately by the product shell).
    if (scope["__laolaoProcessCard"]) {
      return;
    }
    for (const url of urls) {
      new win.Image().src = url;
    }
    scope["__laolaoProcessCard"] = { schedule() {} };
  };
  const start = () => {
    const controller = createProcessCardController({
      window: win,
      getSessionKey: () => "agent:main:synthetic",
      storage: null,
    });
    controllers.push(controller);
    controller.start();
    return controller;
  };
  const actualResourceUrls = () =>
    win.performance
      .getEntriesByType("resource")
      .filter(
        (entry) =>
          (entry as PerformanceResourceTiming).initiatorType === "img" &&
          urls.includes(new URL(entry.name).pathname),
      )
      .map((entry) => new URL(entry.name).pathname);
  return { requested, start, legacyBoot, actualResourceUrls };
}

it("native first warms the six real browser image paths without duplicating split-pane or late-legacy requests", async () => {
  const page = browserImageWindow();
  const first = page.start();
  const owner = scope["__laolaoProcessCard"];
  expect(page.requested).toEqual(urls);
  page.legacyBoot();
  expect(scope["__laolaoProcessCard"]).toBe(owner);
  const second = page.start();
  first.dispose();
  second.dispose();
  page.start();
  expect(page.requested).toEqual(urls);
  await vi.waitFor(() => expect(new Set(page.actualResourceUrls())).toEqual(new Set(urls)));
});

it("legacy first warms the same six paths once and native remounts do not repeat them", async () => {
  const page = browserImageWindow();
  page.legacyBoot();
  const owner = scope["__laolaoProcessCard"];
  const first = page.start();
  expect(page.requested).toEqual(urls);
  expect(scope["__laolaoProcessCard"]).toBe(owner);
  first.dispose();
  delete scope["__laolaoProcessCard"];
  page.start();
  expect(page.requested).toEqual(urls);
  await vi.waitFor(() => expect(new Set(page.actualResourceUrls())).toEqual(new Set(urls)));
});
