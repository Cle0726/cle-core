import { afterEach, expect, it, vi } from "vitest";
import type { WhiteboardItem, WhiteboardNoteItem } from "./chat-whiteboard.ts";
import { createWhiteboardController, type WhiteboardController } from "./whiteboard-controller.ts";

const session = "agent:project:direct-edit";
const url = location.href;
let board: WhiteboardController;
const note = (id: string, x: number, y = 10): WhiteboardNoteItem => ({
  kind: "note",
  id,
  x,
  y,
  w: 80,
  h: 55,
  color: "sky",
  text: "**计划**",
  rev: 1,
});
const link: WhiteboardItem = { kind: "link", id: "link01", from: "note01", to: "note02", rev: 1 };
type Op =
  | { op: "put"; item: WhiteboardItem; baseRev: number }
  | { op: "del"; id: string; baseRev: number };

async function fixture(
  initial: WhiteboardItem[] = [note("note01", 10), note("note02", 130), link],
) {
  let tick = () => {};
  let updates: WhiteboardItem[] = [];
  let rev = 1;
  const writes: Op[][] = [];
  const store = new Map(initial.map((item) => [item.id, item]));
  vi.stubGlobal("Pinkie", {
    domWatch: {
      poll: (callback: () => void) => {
        tick = callback;
      },
    },
  });
  vi.spyOn(document, "hidden", "get").mockReturnValue(false);
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue(null);
  history.replaceState(null, "", `?session=${session}`);
  board = createWhiteboardController({
    win: window as unknown as Window & Record<string, unknown>,
    doc: document,
    request: async (method, params) => {
      const { ops, since } = params as { ops: Op[]; since: number };
      if (method.endsWith(".get")) {
        return { rev, items: since ? updates : [...store.values()] };
      }
      writes.push(ops);
      return {
        applied: ops.map((op) => {
          const id = op.op === "del" ? op.id : op.item.id;
          const item =
            op.op === "del" ? Object.assign({}, store.get(id)!, { deleted: true }) : op.item;
          const result = Object.assign({}, item, { rev: ++rev });
          store.set(id, result);
          return result;
        }),
      };
    },
  });
  await board.open();
  const dialog = document.querySelector<HTMLElement>(".pk-whiteboard")!;
  const svg = dialog.querySelector<SVGSVGElement>(".pk-whiteboard__svg")!;
  vi.spyOn(svg, "getBoundingClientRect").mockReturnValue(new DOMRect(0, 0, 800, 600));
  const node = (id: string) => svg.querySelector<SVGGElement>(`[data-id="${id}"]`)!;
  const pointer = (type: string, x: number, y: number, id = "", shiftKey = false) =>
    (id ? node(id) : svg).dispatchEvent(
      new PointerEvent("pointer" + type, {
        pointerId: 1,
        bubbles: true,
        clientX: x,
        clientY: y,
        shiftKey,
      }),
    );
  const press = (key: string, ctrlKey = false) =>
    dialog.dispatchEvent(new KeyboardEvent("keydown", { key, ctrlKey, bubbles: true }));
  const poll = async (delta: WhiteboardItem[] = []) => {
    updates = delta;
    tick();
    await Promise.resolve();
    await Promise.resolve();
  };
  return { dialog, svg, node, pointer, press, writes, poll };
}

afterEach(() => {
  board?.dispose();
  history.replaceState(null, "", url);
  localStorage.removeItem("pinkie-whiteboard-view:" + session);
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

it("keeps every item through idle pulls and drag frames, then updates only the moved note and its arrow", async () => {
  const { svg, node, pointer, writes, poll } = await fixture();
  const first = node("note01"),
    second = node("note02"),
    line = node("link01").querySelector("line")!;
  const create = vi.spyOn(document, "createElementNS");
  await poll();
  expect(create).not.toHaveBeenCalled();
  const initialX = line.getAttribute("x1");
  pointer("down", 60, 60, "note01");
  create.mockClear();
  for (let i = 1; i <= 30; i++) {
    pointer("move", 60 + i, 60 + i);
  }
  await vi.waitFor(() => expect(first.getAttribute("transform")).toBe("translate(30 30)"));
  expect(create).not.toHaveBeenCalled();
  expect(node("note02")).toBe(second);
  expect(line.getAttribute("x1")).not.toBe(initialX);
  expect(writes).toHaveLength(0);
  pointer("up", 90, 90);
  await vi.waitFor(() => expect(writes).toHaveLength(1));
  expect(node("note01").querySelector("rect")?.getAttribute("x")).toBe("40");
  expect(node("note02")).toBe(second);
  expect(svg.querySelector(".pk-wb-overlay")?.hasAttribute("transform")).toBe(false);
  await poll([{ ...note("note01", 300), rev: 4 }]);
  expect(node("note02")).toBe(second);
  expect(node("note01").querySelector("rect")?.getAttribute("x")).toBe("300");
});

it("selects in world coordinates, arranges, moves, duplicates internal arrows and undoes group deletion", async () => {
  const { dialog, node, pointer, press, svg, writes } = await fixture([
    note("note01", 10),
    note("note02", 130, 25),
    note("note03", 400),
    link,
    { ...link, id: "link02", from: "note02", to: "note03" },
  ]);
  press("m");
  pointer("down", 270, 145);
  pointer("move", 41, 41);
  pointer("up", 41, 41);
  expect(dialog.dataset.tool).toBe("select");
  expect(svg.querySelectorAll(".pk-wb-overlay rect")).toHaveLength(2);
  const arrange = dialog.querySelector<HTMLSelectElement>(".pk-whiteboard__arrange")!;
  expect(arrange.hidden).toBe(false);
  arrange.value = "column";
  arrange.dispatchEvent(new Event("change"));
  expect(node("note02").querySelector("rect")?.getAttribute("x")).toBe("10");
  expect(node("note02").querySelector("rect")?.getAttribute("y")).toBe("89");
  press("z", true);
  pointer("down", 65, 65, "note01");
  pointer("move", 110, 85);
  pointer("up", 110, 85);
  expect(node("note01").querySelector("rect")?.getAttribute("x")).toBe("55");
  expect(node("note02").querySelector("rect")?.getAttribute("x")).toBe("175");
  expect(node("note03").querySelector("rect")?.getAttribute("x")).toBe("400");
  press("d", true);
  expect(svg.querySelectorAll('[data-kind="note"]')).toHaveLength(5);
  expect(svg.querySelectorAll('[data-kind="link"]')).toHaveLength(3);
  press("Delete");
  expect(svg.querySelectorAll('[data-kind="note"]')).toHaveLength(3);
  press("z", true);
  await vi.waitFor(() => expect(writes).toHaveLength(6));
  expect(writes.map((ops) => ops.length)).toEqual([2, 2, 2, 3, 3, 3]);
  expect(svg.querySelectorAll('[data-kind="note"]')).toHaveLength(5);
  expect(svg.querySelectorAll('[data-kind="link"]')).toHaveLength(3);
  const copied = writes[3].map((op) => op.op === "put" && op.item);
  expect(copied[2]).toMatchObject({
    kind: "link",
    from: copied[0] && copied[0].id,
    to: copied[1] && copied[1].id,
  });
  expect(writes[5].every((op) => op.baseRev > 0)).toBe(true);
});

it("supports Shift toggles and cancels previews without writing or moving anything", async () => {
  const { pointer, press, svg, node, writes } = await fixture();
  pointer("down", 41, 41, "", true);
  pointer("move", 300, 170);
  pointer("up", 300, 170);
  pointer("down", 200, 72, "note02", true);
  pointer("up", 200, 72);
  expect(svg.querySelector("[data-handle=note01]")).not.toBeNull();
  for (const how of ["Escape", "cancel"]) {
    pointer("down", 80, 80, "note01");
    pointer("move", 180, 180);
    await vi.waitFor(() => expect(node("note01").hasAttribute("transform")).toBe(true));
    if (how === "Escape") {
      press("Escape");
    } else {
      pointer("cancel", 180, 180);
    }
    expect(node("note01").hasAttribute("transform")).toBe(false);
    expect(node("note01").querySelector("rect")?.getAttribute("x")).toBe("10");
  }
  expect(writes).toHaveLength(0);
});

it("uses bounded batches for large selections, preserving a single undo", async () => {
  const { press, writes, node } = await fixture(
    Array.from({ length: 201 }, (_, i) => note("note" + i, i)),
  );
  press("a", true);
  press("ArrowRight");
  expect(node("note200").querySelector("rect")?.getAttribute("x")).toBe("204");
  press("z", true);
  await vi.waitFor(() => expect(writes).toHaveLength(4));
  expect(writes.map((ops) => ops.length)).toEqual([200, 1, 200, 1]);
  expect(node("note200").querySelector("rect")?.getAttribute("x")).toBe("200");
});

it("keeps both ends of long pen strokes and never exceeds 2000 saved samples", async () => {
  const { press, pointer, writes } = await fixture([]);
  press("p");
  pointer("down", 40, 40);
  for (let i = 1; i <= 4001; i++) {
    pointer("move", 40 + 2 * i, 40);
  }
  pointer("up", 8042, 40);
  await vi.waitFor(() => expect(writes).toHaveLength(1));
  const op = writes[0][0];
  if (op.op !== "put" || op.item.kind !== "ink") {
    throw new Error("Missing ink");
  }
  expect(op.item.points).toHaveLength(2000);
  expect(op.item.points[0]).toEqual([0, 0]);
  expect(op.item.points.at(-1)).toEqual([8002, 0]);
});

it("waits for Chinese search composition and keeps non-matching cards intact", async () => {
  const { dialog, node, press } = await fixture([
    note("note01", 10),
    { ...note("note02", 130), text: "其他内容" },
  ]);
  const first = node("note01");
  const other = node("note02");
  press("f", true);
  const input = dialog.querySelector<HTMLInputElement>('input[type="search"]')!;
  expect(document.activeElement).toBe(input);
  input.value = "计";
  input.dispatchEvent(new InputEvent("input", { isComposing: true }));
  for (const key of ["Enter", "Escape"]) {
    const event = new KeyboardEvent("keydown", { key, isComposing: true, cancelable: true });
    expect(input.dispatchEvent(event)).toBe(true);
  }
  expect(node("note01")).toBe(first);
  input.value = "计划";
  input.dispatchEvent(new CompositionEvent("compositionend"));
  expect(node("note01")).not.toBe(first);
  expect(dialog.querySelector(".pk-whiteboard__find-count")?.textContent).toBe("1 处");
  expect(node("note02")).toBe(other);
});

it("formats flat cramped notes into structured Markdown, prevents overlaps, and supports single-step undo", async () => {
  const wide1 = {
    ...note("wide01", 10),
    y: 10,
    w: 960,
    h: 56,
    text: "绿「XY 01 · 端面相机」——固定镜头加环灯，从接插件的插合面正面拍一张高清照片，按壳体特征对齐图纸，找出每个针尖的平面位置",
  };
  const wide2 = {
    ...note("wide02", 10),
    y: 80,
    w: 960,
    h: 56,
    text: "蓝「3D/Z · 面阵测高」——静态面阵 3D 测头，测针尖相对高度 Z，也就是针有没有退进去、低了 0.60 毫米这种深度问题。",
  };
  const wide3 = {
    ...note("wide03", 10),
    y: 150,
    w: 780,
    h: 72,
    text: "前站：上板前的动作——建档扫码、按图板捆扎、卡扣纠偏、拍照测卡扣，也就是“采集”那一层。\n后站：上原台后的动作——插接、导通检测、端子诊断、返修登记、修后复查，也就是“读数和判定”那一层。",
  };
  const { dialog, press, writes, node } = await fixture([wide1, wide2, wide3]);
  press("a", true);
  const formatBtn = dialog.querySelector<HTMLButtonElement>(".pk-whiteboard__format")!;
  expect(formatBtn.hidden).toBe(false);
  formatBtn.click();
  await vi.waitFor(() => expect(writes).toHaveLength(1));
  const formatted = writes[0].map((op) => {
    if (op.op !== "put" || op.item.kind !== "note") {
      throw new Error("Expected formatted note put op");
    }
    return op.item;
  });
  expect(formatted).toHaveLength(3);
  // Card 1: title heading + bullet points + tightened readable width
  expect(formatted[0].text).toContain("## 绿「XY 01 · 端面相机」");
  expect(formatted[0].text).toContain("- 固定镜头加环灯");
  expect(formatted[0].w).toBeLessThanOrEqual(460);
  // Card 2: highlighted metric & takeaway callout quote
  expect(formatted[1].text).toContain("## 蓝「3D/Z · 面阵测高」");
  expect(formatted[1].text).toContain("==0.60 毫米==");
  expect(formatted[1].text).toContain("> 也就是");
  // Card 3: dual-section divider + bold quoted concepts
  expect(formatted[2].text).toContain("### 前站 · 上板前的动作");
  expect(formatted[2].text).toContain("---");
  expect(formatted[2].text).toContain("### 后站 · 上原台后的动作");
  expect(formatted[2].text).toContain("**“采集”**");
  // Vertically stacked cards no longer overlap after growing taller
  expect(formatted[1].y).toBeGreaterThanOrEqual(formatted[0].y + formatted[0].h + 18);
  expect(formatted[2].y).toBeGreaterThanOrEqual(formatted[1].y + formatted[1].h + 18);
  // Single-step undo restores original width and text
  press("z", true);
  await vi.waitFor(() => expect(writes).toHaveLength(2));
  expect(Number(node("wide01").querySelector("rect")?.getAttribute("width"))).toBe(960);
});

it("never spawns a sticky note when clicking or double-clicking blank canvas in select mode", async () => {
  const { dialog, writes } = await fixture([]);
  const svg = dialog.querySelector("svg")!;
  const bg = dialog.querySelector("rect")!;
  for (let i = 0; i < 2; i++) {
    bg.dispatchEvent(
      new PointerEvent("pointerdown", {
        bubbles: true,
        button: 0,
        clientX: 200,
        clientY: 160,
        pointerId: 1,
        pointerType: "mouse",
      }),
    );
    svg.dispatchEvent(
      new PointerEvent("pointerup", {
        bubbles: true,
        button: 0,
        clientX: 200,
        clientY: 160,
        pointerId: 1,
        pointerType: "mouse",
      }),
    );
  }
  await Promise.resolve();
  expect(writes).toHaveLength(0);
  expect(dialog.querySelectorAll("[data-id]")).toHaveLength(0);
  expect(dialog.querySelector<HTMLTextAreaElement>(".pk-whiteboard__edit")?.hidden).toBe(true);
});
