import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const css = readFileSync(join(import.meta.dirname, "metre-tasks.css"), "utf8");

describe("native background task status text", () => {
  it.each(["metre", "project"])("wraps only the Metre error paragraph in %s", (mode) => {
    const frame = document.createElement("iframe");
    document.body.append(frame);
    try {
      const doc = frame.contentDocument!;
      doc.documentElement.dataset.laolaoMode = mode;
      const sheet = doc.createElement("style");
      sheet.textContent =
        "p { overflow-wrap: normal; word-break: normal; white-space: normal; }\n" + css;
      doc.head.append(sheet);
      doc.body.innerHTML = `
        <div class="pk-wb-page pk-mtask">
          <p class="pk-mtask__msg pk-mtask__msg--error">读不到后台任务：${"SyntheticExample".repeat(7)}</p>
          <p class="pk-mtask__msg">还没取到状态，点「刷新」。</p>
          <p class="pk-mtask__msg pk-mtask__empty">暂无任务</p>
        </div>`;
      const [error, pending, empty] = Array.from(doc.querySelectorAll("p"), (p) =>
        frame.contentWindow!.getComputedStyle(p),
      );
      expect(error.overflowWrap).toBe(mode === "metre" ? "anywhere" : "normal");
      expect(error.wordBreak).toBe("normal");
      expect(error.whiteSpace).toBe("normal");
      expect(pending.overflowWrap).toBe("normal");
      expect(empty.overflowWrap).toBe("normal");
    } finally {
      frame.remove();
    }
  });
});
