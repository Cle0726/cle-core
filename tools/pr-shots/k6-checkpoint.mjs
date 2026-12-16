// Run with: node --import tsx tools/pr-shots/k6-checkpoint.mjs --out shots
// K6: laolao-checkpoint.js migrated into cle-core — the latest answer of each
// turn carries 「回到这一轮之前」 in its footer actions; clicking it opens the
// confirm box (会还原 / 之后被别处改过 / 还原不了).
//
// Blocked legacy injection (coordinator rule 12-07 17:32, every K6 migration):
//   laolao-checkpoint.js, laolao-checkpoint.css
// are answered with an empty 200 so the shot shows only what the native code
// draws — with the legacy script present (`Pinkie.checkpoint`) the native
// layer stands down. captureShots runs `setup` after the first navigation, so
// the route is installed there and the page reloaded.
import assert from "node:assert/strict";
import { captureShots } from "./lib.mjs";
import { withCheckpointService } from "./checkpoint-service.fixture.mjs";

const BLOCKED = /\/laolao-checkpoint\.(?:js|css)(?:\?|$)/;
const sessionKey = "agent:main:main";
const message = (role, id, content, timestamp) => ({
  role,
  content,
  timestamp,
  __openclaw: { id },
});

const previewFixture = {
  name: "k6-checkpoint",
  route: "chat",
  widths: [1440, 820],
  scenario: {
    assistantName: "Pinkie",
    sessionKey,
    historyMessages: [
      message("user", "u1", "把登录页的按钮改成圆角", 1700000000000),
      message("assistant", "a1", "改好了：`login.css` 里按钮加了 8px 圆角。", 1700000001000),
      message("user", "u2", "再把注册页也一起改了", 1700000002000),
      message(
        "assistant",
        "b1",
        "注册页也改好了，顺手删掉了旧的 `signup-old.css`。",
        1700000003000,
      ),
    ],
    methodResponses: {
      "pinkie.checkpoint.list": {
        ok: true,
        running: false,
        turns: [
          { turn: 1, assistantEntryIds: ["a1"] },
          { turn: 2, assistantEntryIds: ["b1"] },
        ],
      },
      "pinkie.checkpoint.preview": {
        ok: true,
        turn: 2,
        restore: [
          { path: "src/pages/signup.css", action: "modify" },
          { path: "src/pages/signup-old.css", action: "recreate" },
        ],
        conflicts: [{ path: "src/pages/signup.tsx", action: "modify" }],
        unrecoverable: [{ path: "assets/hero.psd", reason: "too-large" }],
        auditIncomplete: [2],
        text: "再把注册页也一起改了",
      },
    },
  },
  async setup({ page, theme }) {
    const blocked = new Set();
    await page.route(BLOCKED, (route) => {
      blocked.add(new URL(route.request().url()).pathname);
      const css = route.request().url().includes(".css");
      return route.fulfill({
        status: 200,
        contentType: css ? "text/css" : "text/javascript",
        body: "",
      });
    });
    await page.reload();

    await page.getByText("再把注册页也一起改了", { exact: true }).first().waitFor({
      timeout: 30_000,
    });
    const buttons = page.locator(
      ".chat-group.assistant .chat-group-footer-actions .pinkie-ckpt__btn",
    );
    await buttons.nth(1).waitFor({ state: "attached", timeout: 30_000 });
    const count = await buttons.count();
    if (count !== 2) {
      throw new Error(`expected one button per turn (2), found ${count}`);
    }

    const latest = page.locator(".chat-group.assistant").last();
    await latest.hover();
    const button = latest.locator(".pinkie-ckpt__btn");
    await button.waitFor({ state: "visible", timeout: 10_000 });
    await button.click();

    const modal = page.locator(".pinkie-ckpt-modal");
    await modal.waitFor({ state: "visible", timeout: 30_000 });
    await page.waitForTimeout(300);
    const report = await page.evaluate(() => {
      const box = document.querySelector(".pinkie-ckpt-modal");
      return {
        title: box?.querySelector(".laolao-modal__title")?.textContent ?? null,
        groups: [...(box?.querySelectorAll(".pinkie-ckpt-group__title") ?? [])].map(
          (node) => node.textContent,
        ),
        background: box ? getComputedStyle(box).backgroundColor : null,
        backgroundImage: box ? getComputedStyle(box).backgroundImage : null,
        metre: document.documentElement.getAttribute("data-laolao-mode") === "metre",
        body: box?.querySelector(".laolao-modal__body")?.textContent ?? null,
        centerOffset: box
          ? Math.round(
              box.getBoundingClientRect().left +
                box.getBoundingClientRect().width / 2 -
                window.innerWidth / 2,
            )
          : null,
        noteColor: (() => {
          const note = box?.querySelector(".pinkie-ckpt-file__note");
          return note ? getComputedStyle(note).color : null;
        })(),
        checkboxScheme: (() => {
          const input = box?.querySelector('input[type="checkbox"]');
          return input ? getComputedStyle(input).colorScheme : null;
        })(),
        legacy: Boolean(window.Pinkie && window.Pinkie.checkpoint),
        night: document.documentElement.hasAttribute("data-pinkie-night"),
        hintColor: (() => {
          const hint = box?.querySelector(".pinkie-ckpt-note");
          return hint ? getComputedStyle(hint).color : null;
        })(),
      };
    });
    console.log(`k6-checkpoint: ${JSON.stringify(report)}`);
    if (report.title !== "回到第 2 轮之前") {
      throw new Error(`confirm title is ${report.title}`);
    }
    if (report.body !== null) {
      throw new Error(`explanation paragraph is back: ${report.body}`);
    }
    if (report.centerOffset === null || Math.abs(report.centerOffset) > 4) {
      throw new Error(`confirm box is off centre by ${report.centerOffset}px`);
    }
    // Pinkie night must paint our dark card: the shared skin's later
    // `html[data-theme-mode="dark"] .laolao-modal` used to keep a light gradient
    // here, leaving the night hint (#ff9bb8) at 1.12:1.
    if (theme === "dark" && report.night && report.background !== "rgb(42, 32, 39)") {
      throw new Error(`night confirm box is ${report.background}, not #2a2027`);
    }
    // Day card must be opaque: the shared skin's translucent gradient let the
    // grey mask through and the right-hand notes fell to 4.4-5.2:1.
    if (
      !report.night &&
      !report.metre &&
      !/^linear-gradient\(145deg, rgb\(255, 252, 253\)[^a]*rgb\(253, 240, 246\)/.test(
        report.backgroundImage ?? "",
      )
    ) {
      throw new Error(`day confirm box is not the opaque card: ${report.backgroundImage}`);
    }
    // Metre keeps its own skin: the day card must never paint the pink gradient there.
    if (report.metre && /rgb\(255, 252, 253\)/.test(report.backgroundImage ?? "")) {
      throw new Error(`Metre confirm box got the Pinkie day card: ${report.backgroundImage}`);
    }
    // Shots run in project mode, so also probe Metre on the same open box: flip
    // data-laolao-mode, read the computed card, then restore before capture.
    const metreImage = await page.evaluate(() => {
      const root = document.documentElement;
      const before = root.getAttribute("data-laolao-mode");
      root.setAttribute("data-laolao-mode", "metre");
      const box = document.querySelector(".pinkie-ckpt-modal");
      const image = box ? getComputedStyle(box).backgroundImage : null;
      if (before === null) {
        root.removeAttribute("data-laolao-mode");
      } else {
        root.setAttribute("data-laolao-mode", before);
      }
      return image;
    });
    console.log(`k6-checkpoint: metre probe backgroundImage=${metreImage}`);
    if (/rgb\(255, 252, 253\)/.test(metreImage ?? "")) {
      throw new Error(`Metre confirm box got the Pinkie day card: ${metreImage}`);
    }
    if (report.legacy) {
      throw new Error("legacy laolao-checkpoint.js is still installed");
    }

    if (blocked.size === 0) {
      // Not fatal for the shot, but the evidence would be ambiguous: say so.
      console.warn("k6-checkpoint: laolao-checkpoint.js was never requested");
    } else {
      console.log(`k6-checkpoint: blocked ${[...blocked].join(", ")}`);
    }
  },
};

// Preserve all four preview shots. Give each wire case a fresh page and mock
// socket: a lost restore response is not equivalent to a successful restore.
await captureShots(previewFixture);

const restoreMethod = "pinkie.checkpoint.restore";
const composerSelector = ".agent-chat__composer-combobox textarea";
const conflictPath = "src/pages/signup.tsx";
const oldDraft = previewFixture.scenario.historyMessages[2].content;
const timeout = 30_000;

async function nextRequest(page, gateway, method, previousCount) {
  // waitForRequest alone can return the initial startup/history request.
  await page.waitForFunction(
    ({ name, count }) =>
      window.openclawControlUiE2eGateway?.findRequests(name).length > count,
    { name: method, count: previousCount },
    { timeout },
  );
  return (await gateway.getRequests(method))[previousCount];
}

async function startRestore(page, gateway, key = sessionKey, selectedConflict = conflictPath) {
  assert.equal((await gateway.getRequests(restoreMethod)).length, 0);
  const modal = page.locator(".pinkie-ckpt-modal");
  await gateway.deferNext(restoreMethod);
  await modal.getByRole("checkbox", { name: `覆盖 ${selectedConflict}`, exact: true }).check();
  await modal.getByRole("button", { name: "回到这一轮之前", exact: true }).click();
  const req = await gateway.waitForRequest(restoreMethod);
  assert.ok(req.id);
  assert.deepEqual(req.params, { sessionKey: key, assistantEntryId: "b1", overwrite: [selectedConflict] });
  return req;
}

const restored = { ok: true, turn: 2, restored: 1 };
await withCheckpointService(previewFixture.scenario.historyMessages, async (fixture) => {
  const scenario = fixture ? {
    ...previewFixture.scenario, sessionKey: fixture.key,
    methodResponses: { ...previewFixture.scenario.methodResponses,
      "pinkie.checkpoint.list": fixture.list, "pinkie.checkpoint.preview": fixture.preview },
  } : previewFixture.scenario;
  await captureShots({
    ...previewFixture, scenario,
    name: "k6-checkpoint-restored",
    widths: [820],
    themes: ["light"],
    async setup(context) {
      const { page, gateway } = context;
      await previewFixture.setup(context);
      const oldUserTurn = page.locator(".chat-group.user").filter({ hasText: oldDraft });
      assert.equal(await oldUserTurn.count(), 1);
      const req = await startRestore(page, gateway, scenario.sessionKey, fixture?.conflictPath);
      const before = (await gateway.getRequests("chat.history")).length;
      const { remaining, reply } = fixture ? await fixture.restore(req.params) : {
        remaining: previewFixture.scenario.historyMessages.slice(0, 2), reply: restored,
      };
      await gateway.setHistoryMessages(remaining);
      await gateway.deferNext("chat.history");
      // resolveDeferred binds to the same socket and request ID. An envelope
      // with no meaningful checkpoint payload is not the success fixture.
      await gateway.resolveDeferred(restoreMethod, reply);
      const reload = await nextRequest(page, gateway, "chat.history", before);
      assert.equal(reload.params.sessionKey, scenario.sessionKey);
      // Normal rollback truncates messages and keeps the transcript's session ID,
      // the same one returned by this harness's initial chat.startup.
      await gateway.resolveDeferred("chat.history", {
        messages: remaining, sessionId: "control-ui-e2e-session", thinkingLevel: null,
      });
      await page.locator(".pinkie-ckpt-modal").waitFor({ state: "detached", timeout });
      await page.locator('.pinkie-ckpt[data-entry-id="a1"]').waitFor({ state: "attached", timeout });
      await page.locator('.pinkie-ckpt[data-entry-id="b1"]').waitFor({ state: "detached", timeout });
      await oldUserTurn.waitFor({ state: "detached", timeout });
      await page.waitForFunction(
        ({ selector, value }) => {
          return [...document.querySelectorAll(selector)].some(
            (input) => input.value === value && input.matches(":focus") && input.getClientRects().length,
          );
        },
        { selector: composerSelector, value: oldDraft },
        { timeout },
      );
      assert.deepEqual((await gateway.getRequests(restoreMethod)).map((r) => r.id), [req.id]);
    },
  });
});

await captureShots({
  ...previewFixture,
  name: "k6-checkpoint-disconnected",
  widths: [820],
  themes: ["light"],
  async setup(context) {
    const { page, gateway } = context;
    await previewFixture.setup(context);
    const req = await startRestore(page, gateway);
    const startups = (await gateway.getRequests("chat.startup")).length;
    const sockets = await gateway.getSocketCount();
    assert.ok(startups > 0);
    await gateway.deferNext("chat.startup");
    await gateway.closeLatest(1006, "fixture: connection lost before restore reply");
    const startup = await nextRequest(page, gateway, "chat.startup", startups);
    assert.ok((await gateway.getSocketCount()) > sockets);
    assert.equal(startup.params.sessionKey, sessionKey);
    const newText = "这是重连后的新记录";
    const fresh = [message("user", "new-u", newText, 1700000004000)];
    await gateway.setHistoryMessages(fresh);
    await gateway.resolveDeferred("chat.startup", {
      messages: fresh, sessionId: "checkpoint-after-reconnect", thinkingLevel: null,
    });
    await page.getByText(newText, { exact: true }).first().waitFor({ state: "visible", timeout });
    await page.locator(".pinkie-ckpt-modal").waitFor({ state: "detached", timeout });
    const composer = page.locator(`${composerSelector}:visible`);
    await composer.waitFor({ state: "visible", timeout });
    await composer.focus();
    await page.keyboard.press("Tab");
    const focusTarget = await page.evaluateHandle(() => {
      let el = document.activeElement;
      while (el?.shadowRoot?.activeElement) el = el.shadowRoot.activeElement;
      return el;
    });
    assert.ok(await focusTarget.evaluate((el, selector) =>
      Boolean(el && el !== document.body && !el.matches(selector)), composerSelector));
    // The harness delivers only to the request's *original* socket; a reply
    // arriving after that socket closed must not be invented on the new one.
    await gateway.resolveDeferred(restoreMethod, restored);
    await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
    assert.equal(await composer.inputValue(), "");
    assert.ok(await focusTarget.evaluate((el) => el.isConnected && el.matches(":focus")));
    await focusTarget.dispose();
    assert.deepEqual((await gateway.getRequests(restoreMethod)).map((r) => r.id), [req.id]);
    assert.equal(await page.getByText("已回到第 2 轮之前，还原了 1 个文件", { exact: true }).count(), 0);
  },
});
