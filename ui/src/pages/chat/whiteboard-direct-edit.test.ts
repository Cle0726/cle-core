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
