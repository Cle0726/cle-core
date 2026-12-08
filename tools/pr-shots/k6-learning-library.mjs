// K6: laolao-learning-library.js migrated into cle-core. The bookshelf / clip / import / split
// reader (pdf.js, EPUB, highlight, progress, companion, selection actions, composer entry) was
// ported to ui/src/lib/learning-suite/library-view.ts; learning-library-boot.ts installs it as
// Pinkie.learning.library.
//
// Blocked legacy injection (coordinator rule 12-07 17:32, every K6 migration):
//   laolao-learning-library.js   -> 200, empty body
// NOT blocked: laolao-learning-library.css stays in super-pinkie for this PR (coordinator ruling
// (a)). Its priority-flagged rules re-grid the composer while the reader is split and compete
// with equally flagged rules in laolao-theme.css; K6 forbids the flag, so plain rules would lose
// and the split layout would change. The styles move once laolao-theme.css has been migrated.
// The shot switches to learning mode, opens the shelf and an article in the split reader through
// Pinkie.learning.library; the gateway is wrapped so only library calls get canned answers.
import { captureShots } from "./lib.mjs";

const BLOCKED = /\/laolao-learning-library\.js(?:[?#]|$)/;

const blocked = new Set();

await captureShots({
  name: "k6-learning-library",
  route: "chat",
  widths: [1440, 820],
  // lib.mjs contract: stub the legacy injection before navigation (no reload in setup).
  async prepare({ page }) {
    await page.route(BLOCKED, (route) => {
      blocked.add(new URL(route.request().url()).pathname);
      return route.fulfill({ status: 200, contentType: "text/javascript", body: "" });
    });
  },
  async setup({ page }) {
    await page.waitForFunction(
      () => typeof window.Pinkie?.learning?.library?.open === "function",
      null,
      { timeout: 30_000 },
    );
    const report = await page.evaluate(async () => {
      const books = [
        {
          id: "shot-art",
          title: "牛顿运动定律导读",
          type: "article",
          author: "物理教研组",
          bytes: 0,
          locations: 3,
          lastOpenedAt: Date.now(),
          progress: { location: 2 },
        },
        {
          id: "shot-pdf",
          title: "大学物理（上册）",
          type: "pdf",
          author: "",
          bytes: 0,
          locations: 320,
        },
      ];
      const sidebarKey = "__laolaoSidebar";
      const sidebar = window[sidebarKey] || (window[sidebarKey] = {});
      const real = sidebar.gwRequest;
      sidebar.gwRequest = (method, params, timeout) => {
        if (!method.startsWith("pinkie.learning.library.")) {
          return typeof real === "function"
            ? real.call(sidebar, method, params, timeout)
            : Promise.reject(new Error("offline"));
        }
        const m = method.slice("pinkie.learning.library.".length);
        const book = books.find((b) => b.id === params?.id);
        const answer =
          m === "list"
            ? { books }
            : m === "book"
              ? { book, locations: [1, 2, 3].map((n) => ({ location: n, label: `第${n}节` })) }
              : m === "range"
                ? {
                    pages: [
                      {
                        html: "<h2>第二定律</h2><p>物体加速度的大小跟作用力成正比，跟物体的质量成反比，加速度的方向跟作用力的方向相同。</p><p>F = ma 把力、质量和加速度联系在一起。</p>",
                      },
                    ],
                  }
                : m === "progress"
                  ? { book }
                  : {};
        return Promise.resolve(structuredClone(answer));
      };
      document.documentElement.dataset.laolaoMode = "learning";
      window.dispatchEvent(new Event("laolao:modechange"));
      const library = window.Pinkie.learning.library;
      await library.shelf();
      let reader = false;
      try {
        await library.open("shot-art", { location: 2, quote: "F = ma" });
        reader = Boolean(document.querySelector(".pinkie-reader mark"));
        await library.shelf();
      } catch (error) {
        console.warn("k6-learning-library: reader not mounted", error);
      }
      const drawer = document.querySelector(".pinkie-library");
      return {
        legacy: Object.hasOwn(window, "__pinkieLibrary"),
        entry: Boolean(document.querySelector(".pinkie-library-entry")),
        cards: document.querySelectorAll(".pinkie-library__card").length,
        reader,
        paper: drawer ? getComputedStyle(drawer).getPropertyValue("--lib-paper").trim() : "",
      };
    });
    console.log(`k6-learning-library: ${JSON.stringify(report)}`);
    if (report.legacy) {
      throw new Error("legacy __pinkieLibrary still installed");
    }
    if (report.cards !== 2) {
      throw new Error(
        `native library shelf did not render as expected (${JSON.stringify(report)})`,
      );
    }
    if (!report.paper) {
      throw new Error("laolao-learning-library.css not applied (--lib-paper missing)");
    }
    if (blocked.size === 0) {
      throw new Error("k6-learning-library: legacy library injection was never requested");
    }
    console.log(`k6-learning-library: blocked ${[...blocked].join(", ")}`);
    await page.waitForTimeout(300);
  },
});
