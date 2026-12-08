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
// The page boots on the learning session (scenario.sessionKey, and the mode seed captureShots
// writes is rewritten to learning before navigation, so no reload), then the shot opens the shelf
// and an article in the split reader through Pinkie.learning.library; the gateway is wrapped so
// only library calls get canned answers. Before the capture it re-checks that the drawer and the
// reader are still on screen, so a page that falls back to another mode cannot pass blank.
import { captureShots } from "./lib.mjs";

const BLOCKED = /\/laolao-learning-library\.js(?:[?#]|$)/;

const blocked = new Set();

await captureShots({
  name: "k6-learning-library",
  route: "chat",
  scenario: { sessionKey: "agent:learning:main" },
  widths: [1440, 820],
  // Learning mode hides the project sidebar, so the default #laolao-session-manager landmark is
  // never visible. The shelf is open at capture (setup calls library.shelf() last), which also
  // hides its own entry button; a card inside the open drawer is the visible landmark instead
  // (runs 48164142387 / 48182104377).
  ready: ".pinkie-library:not([hidden]) .pinkie-library__card >> nth=0",
  // lib.mjs contract: stub the legacy injection before navigation (no reload in setup).
  async prepare({ page }) {
    await page.route(BLOCKED, (route) => {
      blocked.add(new URL(route.request().url()).pathname);
      return route.fulfill({ status: 200, contentType: "text/javascript", body: "" });
    });
    // captureShots registers its project-mode seed after this script; store learning instead.
    await page.addInitScript(() => {
      const pending = new Set(["laolao:active-mode", "laolao.workspaceMode.v1"]);
      const setItem = Storage.prototype.setItem;
      Storage.prototype.setItem = function seedLearning(key, value) {
        const next = pending.delete(key) ? "learning" : value;
        if (pending.size === 0) {
          Storage.prototype.setItem = setItem;
        }
        return setItem.call(this, key, next);
      };
    });
  },
  async setup({ page }) {
    await page.locator("#laolao-splash").waitFor({ state: "hidden", timeout: 30_000 });
    await page.locator('html[data-laolao-mode="learning"]').waitFor({
      state: "attached",
      timeout: 30_000,
    });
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
    await page.waitForTimeout(600);
    const onScreen = await page.evaluate(() => {
      const visible = (node) => {
        if (!node || node.hidden) {
          return false;
        }
        const box = node.getBoundingClientRect();
        return box.width > 0 && box.height > 0;
      };
      return {
        mode: document.documentElement.dataset.laolaoMode ?? "",
        drawer: visible(document.querySelector(".pinkie-library")),
        reader: visible(document.querySelector(".pinkie-reader")),
        cards: document.querySelectorAll(".pinkie-library:not([hidden]) .pinkie-library__card")
          .length,
      };
    });
    console.log(`k6-learning-library: on screen ${JSON.stringify(onScreen)}`);
    if (
      onScreen.mode !== "learning" ||
      !onScreen.drawer ||
      !onScreen.reader ||
      onScreen.cards !== 2
    ) {
      throw new Error(
        `library shelf / reader not on screen at capture (${JSON.stringify(onScreen)})`,
      );
    }
  },
});
