// @vitest-environment jsdom
import { describe, expect, it, vi } from "vitest";
import { createStudyLecture, LECTURE_SIZE_KEY, normalizeLectureSize } from "./game-lecture.ts";

function makeMemoryStorage(): Storage {
  const map = new Map<string, string>();
  return {
    get length() {
      return map.size;
    },
    clear: () => map.clear(),
    getItem: (key) => (map.has(key) ? (map.get(key) ?? null) : null),
    key: (index) => Array.from(map.keys())[index] ?? null,
    removeItem: (key) => {
      map.delete(key);
    },
    setItem: (key, value) => {
      map.set(key, String(value));
    },
  };
}

describe("K6 study-game-modes game-lecture", () => {
  it("renders structured 6-section templates with word rows, memos, chunks, pitfalls, and pin", () => {
    const api = createStudyLecture({ doc: document, storage: () => makeMemoryStorage() });
    const text = [
      "官方参考译文：大家都很努力。",
      "这是一道核心句型题。",
      "逐词带读：",
      "第1句",
      "schedule 思凯就 安排 ✅ | 谐音记：事开就安排",
      "↳ 速记：schedule 就是 安排",
      "一块块大白话：",
      "on schedule -> 按时",
      "整句：会议按时开始了。",
      "⚠️ 避坑：不要漏掉介词 on。",
      "一句话钉牢：on schedule 表示按时。",
    ].join("\n");

    const node = api.lectureNode(text);
    expect(node.className).toContain("pkp-lecture");
    expect(node.querySelector(".pkp-refbox p")?.textContent).toBe("大家都很努力。");
    expect(node.querySelector(".pkp-lead")?.textContent).toBe("这是一道核心句型题。");
    const row = node.querySelector(".pkp-wrow");
    expect(row?.classList.contains("is-hit")).toBe(true);
    expect(row?.classList.contains("has-memo")).toBe(true);
    // Tautology memo ("schedule 就是 安排") must be filtered out while real memo remains
    expect(row?.querySelectorAll(".pkp-memo").length).toBe(1);
    expect(row?.querySelector(".pkp-memo")?.textContent).toContain("事开就安排");
    expect(node.querySelector(".pkp-bline .pkp-en")?.textContent).toBe("on schedule");
    expect(node.querySelector(".pkp-whole")?.textContent).toContain("会议按时开始了。");
    expect(node.querySelector(".pkp-pit")?.textContent).toContain("不要漏掉介词 on。");
    expect(node.querySelector(".pkp-pin .pkp-p")?.textContent).toBe("on schedule 表示按时。");
  });

  it("renders legacy slash-separated gloss runs and detects trailing whole-sentence translations", () => {
    const api = createStudyLecture({ doc: document, storage: () => makeMemoryStorage() });
    const legacy =
      "带读：When 当……时（温）/ arrives 到达（阿 瑞 夫 斯）。\n\n整句：当他到达时我们出发。";
    const node = api.lectureNode(legacy);
    const rows = node.querySelectorAll(".pkp-read .pkp-wrow");
    expect(rows.length).toBe(2);
    expect(rows[0]?.querySelector(".pkp-en")?.textContent).toBe("When");
    expect(rows[1]?.querySelector(".pkp-py")?.textContent).toBe("阿·瑞·夫·斯");
    expect(node.querySelector(".pkp-whole")?.textContent).toContain("当他到达时我们出发。");
  });

  it("normalizes, persists, and applies lecture font size through makeControls", () => {
    expect(normalizeLectureSize(null)).toBe(26);
    expect(normalizeLectureSize(10)).toBe(18);
    expect(normalizeLectureSize(99)).toBe(48);
    expect(normalizeLectureSize(27)).toBe(28);

    const store = makeMemoryStorage();
    store.setItem(LECTURE_SIZE_KEY, "30");
    const api = createStudyLecture({ doc: document, storage: () => store });
    const root = document.createElement("div");
    const controls = api.makeControls({
      state: { root },
      el: (tag, cls, text) => {
        const n = document.createElement(tag);
        if (cls) {
          n.className = cls;
        }
        if (text !== undefined) {
          n.textContent = text;
        }
        return n;
      },
      button: (label, onClick, cls) => {
        const b = document.createElement("button");
        b.type = "button";
        if (cls) {
          b.className = cls;
        }
        b.textContent = label;
        b.addEventListener("click", onClick);
        return b;
      },
    });

    const box = controls.lectureSizeControl();
    expect(controls.lectureSize()).toBe(30);
    expect(root.style.getPropertyValue("--pkp-lecture")).toBe("30px");

    const stepBtns = box.querySelectorAll<HTMLButtonElement>(".desk-lecture-size-step");
    stepBtns[1]?.click();
    expect(controls.lectureSize()).toBe(32);
    expect(store.getItem(LECTURE_SIZE_KEY)).toBe("32");
    expect(root.style.getPropertyValue("--pkp-lecture")).toBe("32px");
  });

  it("requests explanations, caches per mode, and offers model switch on error", async () => {
    const api = createStudyLecture({ doc: document, storage: () => makeMemoryStorage() });
    const box = document.createElement("div");
    const row = document.createElement("div");
    box.append(row);
    document.body.append(box);
    try {
      const openModel = vi.fn();
      const request = vi
        .fn()
        .mockResolvedValueOnce({ text: "逐词带读：\nhello 哈喽 你好" })
        .mockResolvedValueOnce({ error: "模型未就绪" });
      const makeButton = (label: string) => {
        const b = document.createElement("button");
        b.type = "button";
        const span = document.createElement("span");
        span.textContent = label;
        b.append(span);
        return b;
      };

      const buttons = api.makeExplanation({
        box,
        row,
        makeButton,
        request,
        base: { itemId: "q1" },
        openModel,
      });
      row.append(...buttons);

      // First click loads full mode and caches it
      buttons[0]?.click();
      await vi.waitFor(() => {
        expect(box.querySelector(".pkp-lecture")?.getAttribute("data-mode")).toBe("full");
      });
      expect(request).toHaveBeenCalledTimes(1);

      // Clicking read mode fails and shows retry + switch model button
      buttons[1]?.click();
      await vi.waitFor(() => {
        expect(box.querySelector(".pkq-fb__note")?.textContent).toContain("模型未就绪");
      });
      expect(buttons[1]?.querySelector("span")?.textContent).toBe("重试带读");
      const switchBtn = box.querySelector<HTMLButtonElement>(".pkq-fb__note button");
      switchBtn?.click();
      expect(openModel).toHaveBeenCalledTimes(1);

      // Clicking cached full mode does not re-request
      buttons[0]?.click();
      expect(request).toHaveBeenCalledTimes(2);
    } finally {
      box.remove();
    }
  });
});
