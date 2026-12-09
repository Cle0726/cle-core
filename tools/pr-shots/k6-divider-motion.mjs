// K6: laolao-divider.css + laolao-motion-system.css migrated into cle-core
// (ui/src/styles/boot/892-motion-system.css and 893-divider.css).
// Blocked legacy injection (200, empty body): laolao-divider.css, laolao-motion-system.css, plus the five
// legacy skin sheets that cle-core#653 replaces: while those still load, their important-flag rules
// decide the cascade and the native port cannot be seen at all.
// laolao-night.css is NOT blocked (cle-core#653 Option B keeps it legacy until night-skin is
// migrated). In the dark theme its ID-specificity important rules still own the chat bubbles
// (user bubble 1px border, assistant bubble gradient + shadow); the legacy divider used to beat
// them with :not(#p1):not(#p2):not(#p3), the native port (no important flag) cannot. So the
// bubble checks are per theme: light asserts the native divider look, dark asserts what
// laolao-night actually paints. Thread veil, the turn separator and motion tokens are native
// in both themes.
import assert from "node:assert/strict";
import { captureShots } from "./lib.mjs";

const SHOT_NAME = "k6-divider-motion";

if ((process.env.SHOTS_MODE || "pinkie") !== "pinkie") {
  console.log(
    `[${SHOT_NAME}] skip: SHOTS_MODE=${process.env.SHOTS_MODE} (only runs in pinkie mode)`,
  );
  process.exit(0);
}

const BLOCKED = [
  "laolao-divider.css",
  "laolao-motion-system.css",
  "laolao-theme.css",
  "laolao-ui-subtraction.css",
  "laolao-redesign.css",
  "laolao-platform-surface.css",
];

const now = Date.now();
const text = (t) => [{ type: "text", text: t }];
const hitsByPage = new WeakMap();
const legacyPorts = BLOCKED.slice(0, 2);

async function blockCss(page, files, hits) {
  for (const file of files) {
    await page.route(`**/${file}*`, async (route) => {
      hits.set(file, hits.get(file) + 1);
      await route.fulfill({ status: 200, contentType: "text/css", body: "" });
    });
  }
}

async function waitForChatLayout(page) {
  await page.locator("#laolao-splash").waitFor({ state: "hidden", timeout: 30000 });
  await page.locator("#laolao-session-manager").waitFor({ timeout: 30000 });
  await page.locator(".chat-thread-inner > .chat-group.user").nth(1).waitFor({ timeout: 30000 });
  await page
    .locator(".chat-thread-inner > .chat-group.assistant .msg-meta__model")
    .filter({ hasText: /\S/ })
    .first()
    .waitFor({ state: "visible", timeout: 30_000 });
  await page.evaluate(() => document.fonts.ready.then(() => undefined));
  await waitForFooterGeometry(page);
}

async function waitForFooterGeometry(page) {
  await page.evaluate(
    () =>
      new Promise((resolve, reject) => {
        let frame = 0;
        let previous;
        let similarFrames = 0;
        const timeout = setTimeout(() => {
          cancelAnimationFrame(frame);
          reject(new Error("assistant label and reply geometry did not settle within two seconds"));
        }, 2_000);
        const sample = () => {
          const group = document.querySelector(".chat-thread-inner > .chat-group.assistant");
          const label = group?.querySelector(".chat-group-footer .msg-meta__model");
          const reply = group?.querySelector(
            ".chat-bubble:not(.chat-bubble--tool-shell) .chat-text",
          );
          const labelBox = label?.getBoundingClientRect();
          const replyBox = reply?.getBoundingClientRect();
          const current =
            label?.textContent?.trim() && labelBox?.width && replyBox?.width
              ? [labelBox.x, labelBox.y, labelBox.width, replyBox.x, replyBox.y, replyBox.width]
              : null;
          similarFrames =
            current && previous && current.every((value, i) => Math.abs(value - previous[i]) < 0.1)
              ? similarFrames + 1
              : 0;
          previous = current;
          if (similarFrames >= 3) {
            clearTimeout(timeout);
            resolve();
          } else {
            frame = requestAnimationFrame(sample);
          }
        };
        frame = requestAnimationFrame(sample);
      }),
  );
}

async function readFooterLayout(page) {
  return page.evaluate(() => {
    const group = document.querySelector(".chat-thread-inner > .chat-group.assistant");
    const els = {
      body: group?.querySelector(".chat-bubble:not(.chat-bubble--tool-shell) .chat-text"),
      model: group?.querySelector(".chat-group-footer .msg-meta__model"),
      timestamp: group?.querySelector(".chat-group-footer .chat-group-timestamp"),
      summary: group?.querySelector(".chat-group-footer .msg-meta__summary"),
      sender: group?.querySelector(".chat-group-footer .chat-sender-name"),
      footer: group?.querySelector(".chat-group-footer"),
    };
    const read = (el) => {
      if (!el) {
        return null;
      }
      const css = getComputedStyle(el);
      const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
      let wordX = null;
      for (let node = walker.nextNode(); node; node = walker.nextNode()) {
        const first = node.textContent?.search(/\S/) ?? -1;
        if (first >= 0) {
          const range = document.createRange();
          range.setStart(node, first);
          range.setEnd(node, first + 1);
          wordX = range.getBoundingClientRect().left;
          break;
        }
      }
      return {
        text: el.textContent.trim(),
        x: el.getBoundingClientRect().left,
        right: el.getBoundingClientRect().right,
        wordX,
        display: css.display,
        position: css.position,
        paddingLeft: css.paddingLeft,
        marginLeft: css.marginLeft,
        left: css.left,
        transform: css.transform,
        gridColumn: css.gridColumn,
        order: css.order,
      };
    };
    return Object.fromEntries(Object.entries(els).map(([key, el]) => [key, read(el)]));
  });
}

async function assertFooterOrderScope(page) {
  const state = await page.evaluate(() => {
    const footer = document.querySelector(".chat-group.assistant .chat-group-footer__meta");
    const model = footer?.querySelector(".msg-meta__model");
    const meta = model?.closest(".msg-meta") ?? model?.closest(".msg-meta__summary");
    const userMeta = document.querySelector(".chat-group.user .chat-group-footer__meta");
    const order = (el) => (el ? getComputedStyle(el).order : null);
    const current = order(meta);
    let withoutModel = null;
    if (model?.parentNode) {
      const parent = model.parentNode;
      const next = model.nextSibling;
      model.remove();
      try {
        withoutModel = order(meta);
      } finally {
        parent.insertBefore(model, next);
      }
    }
    return { current, withoutModel, user: Array.from(userMeta?.children ?? [], order) };
  });
  assert.equal(state.current, "-1", "assistant model metadata leads the footer");
  assert.equal(state.withoutModel, "0", "assistant metadata without a label is unaffected");
  assert.ok(
    state.user.length > 0 && state.user.every((order) => order !== "-1"),
    "user footer order is unchanged",
  );
}

async function assertMetreKeepsItsOwnLayout(page) {
  const layouts = await page.evaluate(() => {
    const root = document.documentElement;
    const mode = root.getAttribute("data-laolao-mode");
    const thread =
      document.querySelector(".chat-main > .chat-thread") ?? document.querySelector(".chat-thread");
    const turn = document.querySelectorAll(".chat-thread-inner > .chat-group.user")[1];
    // Probe the same fallbacks used by the independently migrated mode-transition
    // and menu-halo styles in the real browser cascade, without changing controls.
    const outside = document.createElement("span");
    outside.hidden = true;
    outside.style.transitionTimingFunction = "var(--ease-in, ease-in)";
    outside.style.animationTimingFunction = "var(--ease-standard, cubic-bezier(.4, 0, .2, 1))";
    document.body.append(outside);
    const normalize = (value) => value.replace(/\s+/g, "");
    const read = () => {
      const rootStyle = getComputedStyle(root);
      const outsideStyle = getComputedStyle(outside);
      return {
        mode: root.getAttribute("data-laolao-mode"),
        divider: rootStyle.getPropertyValue("--pv-accent").trim(),
        metreLine: rootStyle.getPropertyValue("--metre-line").trim(),
        motion: rootStyle.getPropertyValue("--motion-fast").trim(),
        standard: normalize(rootStyle.getPropertyValue("--pinkie-motion-ease-standard")),
        baseInOut: normalize(rootStyle.getPropertyValue("--ease-in-out")),
        outsideIn: normalize(outsideStyle.transitionTimingFunction),
        outsideStandard: normalize(outsideStyle.animationTimingFunction),
        veil: thread ? getComputedStyle(thread).backgroundImage : null,
        star: turn ? getComputedStyle(turn, "::after").content : null,
      };
    };
    try {
      const before = read();
      let metre;
      root.setAttribute("data-laolao-mode", "metre");
      try {
        metre = read();
      } finally {
        if (mode === null) {
          root.removeAttribute("data-laolao-mode");
        } else {
          root.setAttribute("data-laolao-mode", mode);
        }
      }
      return { before, metre, restored: read() };
    } finally {
      outside.remove();
    }
  });
  console.log(`[${SHOT_NAME}] project → Metre → project: ${JSON.stringify(layouts)}`);
  assert.equal(layouts.before.mode, "project", "the capture is a real project chat view");
  assert.match(layouts.before.veil ?? "", /linear-gradient/, "project uses the divider veil");
  assert.equal(layouts.before.star, '"✦"', "project uses the turn separator");
  assert.ok(layouts.before.divider, "project resolves the divider tokens");
  assert.equal(layouts.metre.mode, "metre");
  // The existing Metre skin exports a neutral --pv-accent alias of its own.
  assert.ok(layouts.metre.metreLine, "the existing Metre palette is available");
  assert.equal(layouts.metre.divider, layouts.metre.metreLine, "Metre retains its own line color");
  assert.notEqual(layouts.metre.divider, layouts.before.divider, "project accent does not leak");
  assert.notEqual(layouts.metre.veil, layouts.before.veil, "Metre keeps its own thread background");
  assert.notEqual(layouts.metre.star, '"✦"', "Metre does not gain a turn separator");
  assert.equal(layouts.metre.motion, layouts.before.motion, "892 stays active in Metre");
  for (const layout of [layouts.before, layouts.metre]) {
    assert.match(layout.standard, /^cubic-bezier\(0?\.4,0,0?\.2,1\)$/);
    assert.match(layout.baseInOut, /^cubic-bezier\(0?\.4,0,0?\.2,1\)$/);
    assert.equal(layout.outsideIn, "ease-in", "outside transition keeps its original fallback");
    assert.match(layout.outsideStandard, /^cubic-bezier\(0?\.4,0,0?\.2,1\)$/);
  }
  assert.deepEqual(layouts.restored, layouts.before, "default layout returns when leaving Metre");
}

await captureShots({
  name: SHOT_NAME,
  route: "chat",
  widths: [1440, 820],
  scenario: {
    sessionKey: "agent:project:k6-divider-motion",
    assistantName: "Pinkie",
    models: [{ provider: "openai", id: "gpt-5.5", name: "GPT-5.5" }],
    historyMessages: [
      { role: "user", content: text("看一下项目说明。"), timestamp: now - 90_000 },
      {
        role: "assistant",
        model: "gpt-5.5",
        provider: "openai",
        content: text("好的，项目说明在 README 里，主要讲了安装和打包两件事。"),
        stopReason: "stop",
        timestamp: now - 80_000,
      },
      {
        role: "user",
        content: text("再列一下**待办**：\n\n- 复核日夜主题\n- 检查窄屏侧栏"),
        timestamp: now - 70_000,
      },
      {
        role: "assistant",
        model: "gpt-5.5",
        provider: "openai",
        content: text("待办有两项：日夜主题对比度复核、820px 窄屏侧栏展开收起。"),
        stopReason: "stop",
        timestamp: now - 60_000,
      },
    ],
  },
  async prepare({ page }) {
    const hits = new Map(BLOCKED.map((file) => [file, 0]));
    hitsByPage.set(page, hits);
    await blockCss(page, BLOCKED, hits);
  },
  async setup({ page, theme, width }) {
    await waitForChatLayout(page);
    const hits = hitsByPage.get(page);
    for (const [file, n] of hits) {
      assert.ok(n > 0, `${file} was never requested (block not exercised)`);
    }
    if (width === 1440 && theme === "light") {
      for (const file of legacyPorts) {
        await page.unroute(`**/${file}*`);
      }
      const legacyResponses = legacyPorts.map((file) =>
        page.waitForResponse((response) => new URL(response.url()).pathname.endsWith(`/${file}`)),
      );
      await page.reload();
      const responses = await Promise.all(legacyResponses);
      assert.ok(
        responses.every((response) => response.ok()),
        "legacy stylesheets restored",
      );
      await waitForChatLayout(page);
      console.log(
        `[${SHOT_NAME}] 1440 day legacy footer: ${JSON.stringify(await readFooterLayout(page))}`,
      );
      await blockCss(page, legacyPorts, hits);
      await page.reload();
      await waitForChatLayout(page);
    }
    const footer = await readFooterLayout(page);
    console.log(`[${SHOT_NAME}] ${width} ${theme} boot footer: ${JSON.stringify(footer)}`);
    await assertFooterOrderScope(page);
    await assertMetreKeepsItsOwnLayout(page);
    const got = await page.evaluate(() => {
      const thread =
        document.querySelector(".chat-main > .chat-thread") ||
        document.querySelector(".chat-thread");
      const users = [...document.querySelectorAll(".chat-thread-inner > .chat-group.user")];
      const userBubble = users[0]?.querySelector(".chat-bubble:not(.chat-bubble--tool-shell)");
      const aBubble = document.querySelector(
        ".chat-group.assistant .chat-bubble:not(.chat-bubble--tool-shell)",
      );
      const cs = (el, pe) => (el ? getComputedStyle(el, pe) : null);
      const aGroup = document.querySelector(".chat-thread-inner > .chat-group.assistant");
      const left = (el) => (el ? Math.round(el.getBoundingClientRect().left) : null);
      const root = getComputedStyle(document.documentElement);
      const token = (key) => root.getPropertyValue(key).replace(/\s+/g, "");
      return {
        sheets: Array.from(document.styleSheets, (sheet) =>
          sheet.href ? new URL(sheet.href).pathname : "(inline)",
        ),
        threadBg: cs(thread)?.backgroundImage || "",
        userBorderRight: cs(userBubble)?.borderRightWidth || "",
        userBorderStyle: cs(userBubble)?.borderRightStyle || "",
        userBorderTop: cs(userBubble)?.borderTopWidth || "",
        assistantBg: cs(aBubble)?.backgroundImage || "",
        assistantShadow: cs(aBubble)?.boxShadow || "",
        star: cs(users[1], "::after")?.content || "",
        firstStar: cs(users[0], "::after")?.display || "",
        textLeft: left(
          aGroup?.querySelector(".chat-bubble:not(.chat-bubble--tool-shell) .chat-text"),
        ),
        modelLeft: left(aGroup?.querySelector(".chat-group-footer .msg-meta__model")),
        motionFast: token("--motion-fast"),
        baseEaseOut: token("--ease-out"),
        baseEaseSpring: token("--ease-spring"),
        ownEaseOut: token("--pinkie-motion-ease-out"),
        ownEaseSpring: token("--pinkie-motion-ease-spring"),
      };
    });
    // Emit computed values even if a later cascade assertion fails.
    console.log(`[${SHOT_NAME}] cascade ${theme}: ${JSON.stringify(got)}`);
    assert.match(got.threadBg, /linear-gradient/, `reading veil missing: ${got.threadBg}`);
    assert.equal(got.userBorderStyle, "solid", "user message rule style");
    if (theme === "dark") {
      // laolao-night.css (legacy, Option B) owns the bubbles at night; see the header comment.
      assert.equal(got.userBorderRight, "1px", "night: laolao-night user bubble border");
      assert.equal(got.userBorderTop, "1px", "night: laolao-night border is on every side");
      assert.match(got.assistantBg, /linear-gradient/, "night: laolao-night assistant gradient");
      assert.notEqual(got.assistantShadow, "none", "night: laolao-night assistant shadow");
    } else {
      assert.equal(got.userBorderRight, "3px", "user message pink rule");
      assert.equal(got.userBorderTop, "0px", "user message has only the right rule");
      assert.equal(got.assistantBg, "none", "assistant bubble must be flat");
      assert.equal(got.assistantShadow, "none", "assistant bubble must have no shadow");
    }
    assert.equal(got.star, '"✦"', "turn separator ✦");
    assert.equal(got.firstStar, "none", "no separator before the first turn");
    assert.match(got.motionFast, /^(160ms|0?\.16s)$/, "motion fast token resolves to 160 ms");
    assert.match(got.baseEaseOut, /^cubic-bezier\(0?\.16,1,0?\.3,1\)$/);
    assert.match(got.baseEaseSpring, /^cubic-bezier\(0?\.34,1\.56,0?\.64,1\)$/);
    assert.match(got.ownEaseOut, /^cubic-bezier\(0?\.2,0?\.78,0?\.28,1\)$/);
    assert.match(got.ownEaseSpring, /^cubic-bezier\(0?\.34,1\.32,0?\.64,1\)$/);
    // cle-core#702 coordinator 09:25: the footer model chip starts at the reply text's left edge,
    // not after the hover-only (opacity 0, still laid out) timestamp.
    assert.ok(
      footer.body?.wordX != null && footer.model?.wordX != null,
      "assistant text + model chip rendered",
    );
    assert.ok(
      Math.abs(footer.model.wordX - footer.body.wordX) <= 2,
      `model label text x=${footer.model.wordX} must align within 2px of reply text x=${footer.body.wordX}`,
    );
    if (width === 1440 && theme === "light") {
      assert.ok(
        footer.sender?.text === "Pinkie" &&
          footer.sender.wordX != null &&
          footer.sender.x >= (footer.summary?.right ?? Infinity) &&
          footer.sender.right > footer.sender.x,
        "the visible sender label stays intact after the assistant metadata",
      );
    }
    console.log(
      `[${SHOT_NAME}] blocked ${[...hits.keys()].join(", ")}; checks ok ${JSON.stringify(got)}`,
    );
  },
});
