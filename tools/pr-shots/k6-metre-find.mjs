// K6 PR screenshots: Metre native find bar (laolao-metre-find).
//
// Run with:
//   SHOTS_MODE=pinkie node --import tsx tools/pr-shots/k6-metre-find.mjs --out shots
//
// K6 wires Pinkie's injected `laolao-metre-find.js` + `laolao-metre-find.css`
// into cle-core itself (`ui/src/lib/metre-find/metre-find-boot.ts` +
// `ui/src/styles/metre-find.css`). To prove the bundled implementation is the
// one rendering, `page.route` stubs ONLY `**/laolao-metre-find.js*` -> 200 empty
// `text/javascript` and `**/laolao-metre-find.css*` -> 200 empty `text/css`.
// No other injection is blocked.

import { captureShots } from "./lib.mjs";

if (process.env.SHOTS_MODE !== "pinkie") {
  console.error("k6-metre-find: SHOTS_MODE=pinkie is required");
  process.exit(1);
}

let interceptedJs = 0;
let interceptedCss = 0;

const scenario = {
  assistantName: "Pinkie",
  sessionKey: "main",
  historyMessages: [
    {
      role: "user",
      content: [{ type: "text", text: "请检查 Metre 查找条和匹配高亮。" }],
      timestamp: 1_765_000_000_000,
    },
    {
      role: "assistant",
      content: [{ type: "text", text: "Metre 查找条已定位全部匹配项。" }],
      timestamp: 1_765_000_005_000,
    },
  ],
  methodResponses: {
    "skills.status": { skills: [] },
    "pinkie.session.lineage": { sessionKey: "main", lineage: [] },
    "pinkie.session.title.metadata": { sessionKey: "main", title: null },
    "exec.approval.list": { approvals: [] },
    "plugin.approval.list": { approvals: [] },
  },
};

async function prepare({ page }) {
  interceptedJs = 0;
  interceptedCss = 0;
  await page.route("**/laolao-metre-find.js*", async (route) => {
    interceptedJs += 1;
    await route.fulfill({ status: 200, contentType: "text/javascript", body: "" });
  });
  await page.route("**/laolao-metre-find.css*", async (route) => {
    interceptedCss += 1;
    await route.fulfill({ status: 200, contentType: "text/css", body: "" });
  });
}

async function setup({ page }) {
  await page.waitForSelector("#laolao-session-manager", { timeout: 30_000 });
  await page.waitForSelector("#laolao-splash", { state: "hidden", timeout: 30_000 });

  await page.evaluate(() => {
    document.documentElement.setAttribute("data-laolao-mode", "metre");
  });

  await page.waitForFunction(() => Boolean(window.Pinkie?.metreFind), null, {
    timeout: 15_000,
  });

  await page.evaluate(() => {
    window.Pinkie.metreFind.open();
  });
  await page.waitForSelector(".pk-metre-find", { state: "visible", timeout: 10_000 });
  await page.fill(".pk-metre-find input", "Metre");
  await page.waitForTimeout(400);

  const findState = await page.evaluate(() => {
    const finder = window.Pinkie.metreFind;
    const bar = document.querySelector(".pk-metre-find");
    return {
      open: finder.state().open,
      hl: finder.HL,
      text: bar ? bar.textContent || "" : "",
    };
  });
  if (findState.open !== true) {
    throw new Error("k6-metre-find: metreFind.state().open is not true");
  }
  if (findState.hl !== "pk-metre-find") {
    throw new Error(`k6-metre-find: unexpected metreFind.HL ${JSON.stringify(findState.hl)}`);
  }
  if (!findState.text.includes("1/2")) {
    throw new Error(
      `k6-metre-find: expected live match count "1/2", got ${JSON.stringify(findState.text)}`,
    );
  }

  const hasBundledRules = await page.evaluate(() => {
    for (const sheet of Array.from(document.styleSheets)) {
      if (sheet.href && sheet.href.includes("laolao-metre-find.css")) {
        continue;
      }
      let rules;
      try {
        rules = sheet.cssRules;
      } catch {
        continue;
      }
      for (const rule of Array.from(rules)) {
        if (rule.cssText && rule.cssText.includes(".pk-metre-find")) {
          return true;
        }
      }
    }
    return false;
  });
  if (!hasBundledRules) {
    throw new Error("k6-metre-find: cle-core bundled stylesheet has no .pk-metre-find rules");
  }

  if (interceptedJs < 1) {
    throw new Error("k6-metre-find: laolao-metre-find.js was never requested/stubbed");
  }
  if (interceptedCss < 1) {
    throw new Error("k6-metre-find: laolao-metre-find.css was never requested/stubbed");
  }
}

await captureShots({ name: "k6-metre-find", route: "chat", scenario, prepare, setup });
