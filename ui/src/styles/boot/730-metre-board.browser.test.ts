/// <reference types="vite/client" />

import { expect, it, vi } from "vitest";
import { createBoardPanel } from "../../lib/metre-board-data/board-panel.ts";
import { createMetreBoard } from "../../lib/metre-board/metre-board.ts";
import base from "../base.css?raw";
import classicShell from "../classic-shell.css?raw";
import layout from "../layout.css?raw";
import mobileLayout from "../layout.mobile.css?raw";
import skin from "../skin-metre.css?raw";
import subtraction from "../skin-ui-subtraction.css?raw";
import boardCss from "./730-metre-board.css?raw";
import sideLayout from "./859-side-layout.css?raw";

function fixture(theme: "light" | "dark", mode = "metre") {
  const frame = document.createElement("iframe");
  frame.style.cssText = "width:1440px;height:900px;border:0";
  document.body.append(frame);
  const doc = frame.contentDocument!;
  const win = frame.contentWindow!;
  const root = doc.documentElement;
  root.dataset.laolaoMode = mode;
  root.dataset.themeMode = theme;
  root.toggleAttribute("data-pinkie-night", theme === "dark");
  root.dataset.laolaoClassicShell = "1";
  root.dataset.metreBoard = "dock";
  root.style.setProperty("--metre-board-w", "420px");
  const style = doc.createElement("style");
  style.textContent = [
    base,
    layout,
    mobileLayout,
    classicShell,
    skin,
    subtraction,
    boardCss,
    sideLayout,
  ].join("\n");
  doc.head.append(style);
  doc.body.innerHTML =
    '<div class="shell shell--chat"><main class="content content--chat"></main></div>' +
    '<section class="pk-metre-board is-docked"></section>' +
    '<div class="pk-metre-quick"></div><button class="pk-metre-nav"></button>';
  const main = doc.querySelector("main.content")!;
  const board = doc.querySelector(".pk-metre-board")!;
  return { frame, doc, win, root, main, board };
}

it.each(["light", "dark"] as const)(
  "keeps the dock's right reservation in lockstep with its width (%s)",
  (theme) => {
    const { frame, win, root, main, board } = fixture(theme);
    try {
      expect(win.getComputedStyle(board).display).toBe("flex");
      expect(win.getComputedStyle(main).marginRight).toBe("420px");
      expect(win.getComputedStyle(main).transitionProperty).toBe("margin-bottom");
      // Read the old geometry first, then resize as the board's splitter does.
      main.getBoundingClientRect();
      root.style.setProperty("--metre-board-w", "500px");
      expect(win.getComputedStyle(main).marginRight).toBe("500px");
      expect(
        main.getAnimations().filter((animation) => "transitionProperty" in animation),
      ).toHaveLength(0);
    } finally {
      frame.remove();
    }
  },
);

it.each(["light", "dark"] as const)(
  "does not reserve chat space or expose Metre UI outside Metre (%s)",
  (theme) => {
    const { frame, doc, win, root, main, board } = fixture(theme, "chat");
    try {
      expect(win.getComputedStyle(board).display).toBe("none");
      expect(win.getComputedStyle(doc.querySelector(".pk-metre-quick")!).display).toBe("none");
      expect(win.getComputedStyle(doc.querySelector(".pk-metre-nav")!).display).toBe("none");
      // A mode switch can hide the board before boot code clears the old marker.
      expect(win.getComputedStyle(main).marginRight).toBe("0px");
      root.removeAttribute("data-metre-board");
      expect(win.getComputedStyle(main).transitionProperty).toBe("margin-bottom, margin-right");
    } finally {
      frame.remove();
    }
  },
);

it.each(["light", "dark"] as const)(
  "reserves the board's exact width even while the Product classic-shell stylesheet still owns margin-right (%s)",
  (theme) => {
    const { frame, doc, win, root, main } = fixture(theme);
    try {
      // Product's retained classic shell is loaded after the compiled bundle
      // and resolves the rail token with an existing !important declaration.
      const legacy = doc.createElement("style");
      legacy.textContent =
        'html[data-laolao-classic-shell="1"] .shell.shell--chat > main.content { margin-right: var(--laolao-classic-rail-width) !important; }';
      doc.head.append(legacy);
      const railWidth = win.getComputedStyle(root).getPropertyValue("--laolao-classic-rail-width");
      expect(win.getComputedStyle(main).marginRight).toBe("420px");
      root.style.setProperty("--metre-board-w", "500px");
      expect(win.getComputedStyle(main).marginRight).toBe("500px");
      expect(win.getComputedStyle(root).getPropertyValue("--laolao-classic-rail-width")).toBe(
        railWidth,
      );
      // Mode and dock changes must release the reservation rather than leave
      // it sticky on the normal chat surface.
      const released = () => {
        // Releasing the board allows the ordinary shell's horizontal
        // transition again; inspect the settled margin, not the old frame.
        expect(
          win.getComputedStyle(main).getPropertyValue("--laolao-classic-rail-width").trim(),
        ).not.toBe("500px");
        main.getBoundingClientRect();
        for (const animation of main.getAnimations()) {
          animation.finish();
        }
        expect(win.getComputedStyle(main).marginRight).not.toBe("500px");
      };
      root.dataset.laolaoMode = "chat";
      released();
      root.dataset.laolaoMode = "metre";
      root.dataset.metreBoard = "overlay";
      released();
    } finally {
      frame.remove();
    }
  },
);

it.each(["light", "dark"] as const)(
  "live score refresh marks quiet voices, animates new geometry and keeps the action busy (%s)",
  async (theme) => {
    const { frame, doc, win, root, board } = fixture(theme);
    board.remove();
    root.removeAttribute("data-metre-board");
    const host = createMetreBoard({ doc, win });
    const key = "agent:metre:main";
    const at = 1_000_000;
    const voice = {
      key: "child",
      title: "网关声部",
      status: "running",
      state: "run",
      statusText: "在奏",
      startedAt: at - 180_000,
      lastActiveAt: at - 1000,
      spans: [{ from: at - 180_000, to: at, kind: "run" }],
    };
    const initial = {
      at,
      overview: {
        state: "Metre 在做",
        running: 1,
        limit: 4,
        parentRunning: true,
        parentLastActiveAt: at - 1000,
      },
      sessions: [voice],
      timeline: [],
    };
    const refreshed = {
      ...initial,
      overview: { ...initial.overview, parentLastActiveAt: at - 120_000 },
      sessions: [
        {
          ...voice,
          lastActiveAt: at - 120_000,
          spans: [{ from: at - 180_000, to: at - 20_000, kind: "run" }],
        },
        { ...voice, key: "new", title: "新增声部" },
      ],
      timeline: [{ at, kind: "dispatch", text: "新事件" }],
    };
    let resolve!: (value: unknown) => void;
    const request = vi.fn(
      () =>
        new Promise((done) => {
          resolve = done;
        }),
    );
    const toast = vi.fn();
    const panel = createBoardPanel({
      document: doc,
      host: () => host.api,
      request,
      current: () => true,
      refresh: () => panel.paint(key, refreshed),
      navigate: vi.fn(),
      openFile: vi.fn(),
      toast,
    });
    try {
      host.api.open("sessions");
      panel.paint(key, initial);
      const pause = doc.querySelector<HTMLButtonElement>("[data-metre-action=pause]")!;
      pause.click();
      expect([pause.textContent, pause.getAttribute("aria-busy"), pause.disabled]).toEqual([
        "暂停中…",
        "true",
        true,
      ]);
      panel.paint(key, refreshed);
      expect([pause.textContent, pause.getAttribute("aria-busy"), pause.disabled]).toEqual([
        "暂停中…",
        "true",
        true,
      ]);
      pause.click();
      expect(request).toHaveBeenCalledExactlyOnceWith(
        "pinkie.metre.pause",
        { key, paused: true },
        8000,
      );
      const row = doc.querySelector<HTMLElement>(".pk-mb-score__row")!;
      expect(row.querySelector(".pk-mb-chip")?.textContent).toBe("没动静");
      expect(row.querySelector(".pk-mb-chip")?.getAttribute("data-state")).toBe("wait");
      expect(row.querySelector(".pk-mb-fail")?.textContent).toContain("2:00 没有动静");
      expect(doc.querySelector("[data-metre-stat=state]")?.textContent).toBe("Metre 2:00没动静");
      const track = row.querySelector<HTMLElement>(".pk-mb-score__track i")!;
      const newRow = doc.querySelector<HTMLElement>(".pk-mb-score__row.is-new")!;
      const event = doc.querySelector<HTMLElement>(".pk-mb-events li.is-new")!;
      expect(newRow.textContent).toContain("新增声部");
      expect(event.textContent).toContain("新事件");
      expect(track.style.getPropertyValue("--mb-s")).toBe("1.1250");
      expect(win.getComputedStyle(track).animationName).toBe("pk-metre-grow");
      expect(win.getComputedStyle(newRow).animationName).toBe("pk-metre-new");
      expect(win.getComputedStyle(event).animationName).toBe("pk-metre-new");
      root.setAttribute("data-pinkie-reduce-motion", "");
      expect(win.getComputedStyle(track).animationName).toBe("none");
      expect(win.getComputedStyle(newRow).animationName).toBe("none");
      expect(win.getComputedStyle(event).animationName).toBe("none");
      resolve({ ok: false, error: "稍后再试" });
      await vi.waitFor(() =>
        expect([pause.textContent, pause.getAttribute("aria-busy"), pause.disabled]).toEqual([
          "暂停分谱",
          null,
          false,
        ]),
      );
      expect(toast).toHaveBeenCalledExactlyOnceWith("稍后再试");
      expect(
        doc.querySelectorAll("#pk-metre-board .is-moving, #pk-metre-board .is-new"),
      ).toHaveLength(0);
    } finally {
      host.dispose();
      frame.remove();
    }
  },
);
